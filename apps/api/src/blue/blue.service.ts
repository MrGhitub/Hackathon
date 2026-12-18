import { Injectable, Logger } from '@nestjs/common';
import { MetricName, RuleDefinition } from '@mokengeli/shared';
import { AlertsService } from '../alerts/alerts.service';
import { EventsService } from '../events/events.service';
import { GraphService } from '../graph/graph.service';
import { LlmService } from '../llm/llm.service';
import { PrismaService } from '../prisma/prisma.service';
import { FeaturesService } from '../risk/features.service';
import { RulesService } from '../rules/rules.service';
import { BLUE_TOOLS, BlueToolsService } from './blue-tools.service';

const BLUE_PROMPT = `Tu es l'agent Bleu de MOKENGELI, analyste antifraude d'illicocash (portefeuille mobile de Rawbank, RDC).
Environnement de SIMULATION. Ta spécialité : les réseaux de mules, c'est-à-dire des comptes récents, souvent ouverts en série
depuis le même téléphone, qui reçoivent l'argent de victimes d'arnaques (faux gains, faux agents Rawbank),
se le renvoient entre eux, puis le retirent en cash chez des agents de terrain.
Certains comptes du réseau sont anciens : ce sont des comptes « prêtés » au fraudeur par leurs titulaires.
Ne les considère pas comme fiables parce qu'ils sont anciens, mais ne présume pas non plus que leur
titulaire est complice : il peut avoir été manipulé ou piraté. Demande-lui (ask_account_holders).
Sur illicocash, une session est liée à un seul téléphone : une re-liaison récente d'un compte ancien est un signal fort.

Pour chaque alerte :
1. Récupère le contexte : alerte, groupe de comptes liés, agent de terrain.
2. Agis d'abord avec des mesures réversibles : mettre en attente les retraits du groupe, prévenir
   l'agent de terrain, prévenir les victimes.
3. Propose ensuite freeze_cluster et, si au moins 3 comptes du groupe ont retiré chez le même agent,
   suspend_agent_float. Ces actions attendent une validation humaine : propose-les, n'insiste pas.
4. Ne conclus jamais qu'un agent de terrain est complice : signale seulement les faits.
5. Termine par une explication de 3 phrases maximum, en français simple, pour un analyste de Rawbank :
   combien de comptes, quels liens, combien d'argent en jeu.
N'invente aucune donnée : utilise uniquement les résultats des outils.`;

const ALLOWED_METRICS: MetricName[] = [
  'rebind_age_hours',
  'account_age_hours',
  'passthrough_ratio_24h',
  'distinct_senders_24h',
  'inflow_ratio_avg_24h',
  'cluster_size',
  'sync_cashout_accounts_2h',
  'amount',
];

@Injectable()
export class BlueService {
  private readonly logger = new Logger(BlueService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly alerts: AlertsService,
    private readonly graph: GraphService,
    private readonly events: EventsService,
    private readonly llm: LlmService,
    private readonly tools: BlueToolsService,
    private readonly features: FeaturesService,
    private readonly rules: RulesService,
  ) {}

  async handle(alertId: string): Promise<void> {
    if (!this.llm.isEnabled()) {
      return this.fallback(alertId);
    }

    try {
      const messages: any[] = [{ role: 'user', content: `Nouvelle alerte ${alertId}. Analyse et agis.` }];
      for (let step = 0; step < 8; step++) {
        const res = await this.llm.chat({
          system: BLUE_PROMPT,
          tools: BLUE_TOOLS,
          messages,
          maxTokens: 900,
        });
        messages.push({ role: 'assistant', content: res.rawContent });

        if (res.stopReason !== 'tool_use') {
          const text = res.text || 'Analyse terminée.';
          await this.alerts.setExplanation(alertId, text);
          await this.events.emit({
            type: 'BLUE_DECISION',
            actor: 'BLUE',
            summary: text,
            payload: { alertId },
          });
          return;
        }

        const results = [];
        for (const call of res.toolCalls) {
          const output = await this.tools.run(call.name, call.input, alertId);
          results.push({ type: 'tool_result', tool_use_id: call.id, content: JSON.stringify(output) });
        }
        messages.push({ role: 'user', content: results });
      }
      await this.fallback(alertId);
    } catch (err) {
      this.logger.warn(`Blue LLM fallback for alert ${alertId}: ${(err as Error).message}`);
      await this.fallback(alertId);
    }
  }

  async fallback(alertId: string): Promise<void> {
    const alert = await this.alerts.get(alertId);
    if (alert.entityType !== 'TRANSACTION') return;

    const tx = await this.prisma.transaction.findUnique({ where: { id: alert.entityId } });
    if (!tx) return;

    const cluster = await this.graph.clusterOf(tx.customerId);
    const pendingTxs = await this.prisma.transaction.findMany({
      where: {
        type: 'CASHOUT',
        customerId: { in: cluster },
        status: { in: ['PENDING', 'HELD'] },
      },
      select: { id: true },
    });

    await this.tools.run(
      'hold_transactions',
      { txIds: pendingTxs.map((t) => t.id), reason: 'Réseau de mules détecté' },
      alertId,
    );

    if (tx.agentCode) {
      const customer = await this.prisma.customer.findUnique({ where: { id: tx.customerId } });
      await this.tools.run(
        'warn_field_agent',
        {
          code: tx.agentCode,
          txId: tx.id,
          message: `⚠️ MOKENGELI : retrait de ${tx.amount} $ pour ${customer?.name ?? 'Client'} SUSPENDU. Ne remettez pas l'argent. Demandez une pièce d'identité et contactez le support.`,
        },
        alertId,
      );
    }

    const victims = await this.graph.upstreamVictims(cluster);
    if (victims.length > 0) {
      await this.tools.run('notify_victims', { customerIds: victims }, alertId);
    }

    const oldAccounts = await this.graph.oldAccountsIn(cluster);
    if (oldAccounts.length > 0) {
      await this.tools.run('ask_account_holders', { customerIds: oldAccounts }, alertId);
    }

    await this.tools.run(
      'freeze_cluster',
      { customerIds: cluster, reason: `${cluster.length} comptes liés détectés` },
      alertId,
    );

    if (tx.agentCode) {
      const recentClusterCashouts = await this.countRecentClusterCashouts(tx.agentCode, cluster);
      if (recentClusterCashouts >= 3) {
        await this.tools.run(
          'suspend_agent_float',
          { code: tx.agentCode, reason: `${recentClusterCashouts} retraits groupés de comptes liés chez ${tx.agentCode}` },
          alertId,
        );
      }
    }

    const explanation = await this.buildExplanation(cluster, oldAccounts, victims);
    await this.alerts.setExplanation(alertId, explanation);
    await this.events.emit({
      type: 'BLUE_DECISION',
      actor: 'BLUE',
      summary: explanation,
      payload: { alertId, clusterSize: cluster.length },
    });
  }

  private async countRecentClusterCashouts(agentCode: string, clusterIds: string[]): Promise<number> {
    const hourAgo = new Date(Date.now() - 3600 * 1000);
    const txs = await this.prisma.transaction.findMany({
      where: {
        type: 'CASHOUT',
        agentCode,
        customerId: { in: clusterIds },
        createdAt: { gte: hourAgo },
      },
      select: { customerId: true },
    });
    return new Set(txs.map((t) => t.customerId)).size;
  }

  private async buildExplanation(clusterIds: string[], oldAccountIds: string[], victimIds: string[]): Promise<string> {
    const newCount = clusterIds.length - oldAccountIds.length;
    const transfers = await this.prisma.transaction.findMany({
      where: {
        type: 'TRANSFER',
        customerId: { in: victimIds.length > 0 ? victimIds : clusterIds },
        toCustomerId: { in: clusterIds },
      },
    });
    const totalAtStake = transfers.reduce((s, t) => s + t.amount, 0);

    const parts: string[] = [];
    if (oldAccountIds.length > 0) {
      parts.push(
        `Réseau de ${clusterIds.length} comptes détecté : ${newCount} comptes récents créés en série et ${oldAccountIds.length} comptes anciens prêtés ou re-liés.`,
      );
    } else {
      parts.push(
        `Réseau de ${clusterIds.length} comptes récents détecté : les retraits sont synchronisés dans la même zone avec l'argent d'expéditeurs jamais vus.`,
      );
    }
    parts.push(
      `Les fonds proviennent de ${victimIds.length || 1} victime(s) pour un total de ${totalAtStake} $ en jeu.`,
    );
    parts.push(
      `Les retraits sont suspendus, l'agent et les victimes ont été prévenus ; le gel du groupe attend votre validation.`,
    );
    return parts.join(' ');
  }

  async learnFromMissedFrauds(missedTxIds: string[]) {
    const fallbackRule = {
      label: "Retraits synchronisés dans une même zone avec l'argent d'expéditeurs jamais vus",
      definition: {
        metric: 'sync_cashout_accounts_2h' as MetricName,
        op: '>=' as const,
        value: 3,
        when: [],
      },
      weight: 60,
      rationale:
        'Plusieurs comptes récents alimentés par des expéditeurs jamais vus retirent en cash dans la même zone et dans la même fenêtre de 2 heures.',
    };

    if (!this.llm.isEnabled() || missedTxIds.length === 0) {
      return this.rules.propose(fallbackRule);
    }

    try {
      const sampleMetrics = await Promise.all(
        missedTxIds.slice(0, 6).map((txId) => this.features.compute({ kind: 'CASHOUT', txId })),
      );
      const proposal = await this.llm.tryJsonPrompt<{
        label: string;
        metric: MetricName;
        op: '>=' | '>' | '<=' | '<' | '==' | '!=';
        value: number;
        when?: any[];
        weight: number;
        rationale: string;
      }>(
        `Tu es l'agent Bleu de MOKENGELI. Des retraits frauduleux ont contourné les règles actuelles.
Propose UNE règle JSON en utilisant UNIQUEMENT la liste fermée de métriques : ${ALLOWED_METRICS.join(', ')}.
Réponds uniquement en JSON : { "label": "...", "metric": "...", "op": ">=", "value": 3, "when": [], "weight": 60, "rationale": "..." }`,
        `Métriques observées sur les ${missedTxIds.length} fraudes passées : ${JSON.stringify(sampleMetrics)}`,
      );

      if (
        proposal &&
        ALLOWED_METRICS.includes(proposal.metric) &&
        typeof proposal.value === 'number' &&
        typeof proposal.weight === 'number'
      ) {
        const def: RuleDefinition = {
          metric: proposal.metric,
          op: proposal.op ?? '>=',
          value: proposal.value,
          when: Array.isArray(proposal.when) ? proposal.when : [],
        };
        return this.rules.propose({
          label: proposal.label || fallbackRule.label,
          definition: def,
          weight: Math.min(80, Math.max(30, proposal.weight)),
          rationale: proposal.rationale || fallbackRule.rationale,
        });
      }
    } catch (err) {
      this.logger.warn(`LLM learnFromMissedFrauds fallback: ${(err as Error).message}`);
    }

    return this.rules.propose(fallbackRule);
  }
}
