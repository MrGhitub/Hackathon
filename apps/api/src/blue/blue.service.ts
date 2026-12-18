import { Injectable, Logger } from '@nestjs/common';
import { METRICS, type Features } from '@mokengeli/shared';
import { PrismaService } from '../prisma.service';
import { EventsService } from '../events/events.service';
import { AlertsService } from '../alerts/alerts.service';
import { LlmService } from '../llm/llm.service';
import { RiskService } from '../risk/risk.service';
import { BLUE_TOOLS, ToolsService } from './tools.service';
import { PolicyEngine } from './policy-engine.service';
import { ActionsService } from '../actions/actions.service';
import { BLUE_PROMPT, LEARN_PROMPT } from './prompt';
import { TEMPLATES } from '../guardian/templates';
import { DEMO, FALLBACK_LEARNED_RULE } from '../demo.config';
import { money, parse } from '../util';

@Injectable()
export class BlueService {
  private log = new Logger('Bleu');
  private chain: Promise<unknown> = Promise.resolve();
  /** Les traitements de l'agent Bleu passent un par un (évite les doublons de demandes de validation). */
  enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.catch((e) => this.log.error(e?.message ?? e));
    return run;
  }
  /** Attend la fin des traitements en cours (tests, reset). */
  idle() { return this.chain.then(() => undefined); }
  constructor(private prisma: PrismaService, private events: EventsService, private alerts: AlertsService, private llm: LlmService,
    private tools: ToolsService, private risk: RiskService, private engine: PolicyEngine, private actions: ActionsService) {}

  /**
   * Point d'entrée sur une nouvelle alerte.
   * 1. La politique (playbooks actifs) est appliquée de façon déterministe, avec ou sans LLM.
   * 2. Si le LLM est disponible, il enquête avec ses outils et rédige l'explication ; sinon, gabarit.
   */
  async handle(alertId: string) {
    const applied = await this.applyPolicy(alertId);
    if (!this.llm.enabled) return this.finish(alertId, await this.templateExplanation(alertId, applied), 'FALLBACK');
    try {
      const policyNote = applied.length
        ? `Politique déjà appliquée : ${applied.map((p) => `${p.id} « ${p.name} » (niveau ${p.severity})`).join(', ')}.`
        : 'Aucun playbook de la politique ne couvre ce cas : propose seulement, un ingénieur décidera.';
      const text = await this.llm.runAgent(BLUE_PROMPT, `Nouvelle alerte ${alertId}. ${policyNote} Enquête et explique.`, BLUE_TOOLS,
        (name, input) => this.tools.run(name, input, { alertId }));
      await this.finish(alertId, text || (await this.templateExplanation(alertId, applied)), 'LLM');
    } catch (e: any) {
      this.log.warn(`LLM indisponible (${e.message}) : explication par gabarit`);
      await this.finish(alertId, await this.templateExplanation(alertId, applied), 'FALLBACK');
    }
  }

  /** Conservé pour compatibilité : le fallback = politique + gabarit, sans LLM. */
  async fallback(alertId: string) {
    const applied = await this.applyPolicy(alertId);
    await this.finish(alertId, await this.templateExplanation(alertId, applied), 'FALLBACK');
  }

  private async applyPolicy(alertId: string) {
    const alert = await this.alerts.get(alertId);
    const tx = await this.prisma.transaction.findUnique({ where: { id: alert.entityId } });
    if (!tx) return [];
    const cl: any = await this.tools.clusterContext(tx.customerId);
    await this.alerts.addToCluster(alertId, cl.customerIds);
    // la mise en attente décidée par le moteur de règles est journalisée (donc annulable)
    await this.actions.execute('hold_transactions', { txIds: [tx.id], reason: `score ${alert.score}` }, { alertId, level: 1, mode: 'AUTO', actor: 'BLUE' });
    return this.engine.apply(alertId, tx.id);
  }

  private async finish(alertId: string, explanation: string, mode: 'LLM' | 'FALLBACK') {
    await this.alerts.setExplanation(alertId, explanation);
    await this.events.emit({ type: 'BLUE_DECISION', actor: 'BLUE', summary: explanation, payload: { alertId, mode } });
  }

  private async templateExplanation(alertId: string, applied: { id: string; name: string; severity: number }[] = []) {
    const alert = await this.alerts.get(alertId);
    const tx = await this.prisma.transaction.findUnique({ where: { id: alert.entityId } });
    if (!tx) return 'Alerte sans transaction.';
    const cl: any = await this.tools.clusterContext(tx.customerId);
    const pol = applied.length ? ` Politique appliquée : ${applied.map((p) => `${p.id} (niveau ${p.severity})`).join(', ')}.` : '';
    if (cl.clusterSize <= 1) {
      const c = await this.prisma.customer.findUnique({ where: { id: tx.customerId } });
      return `Opération inhabituelle de ${c?.name ?? 'ce client'} : retrait de ${money(tx.amount)} chez ${tx.agentCode ?? 'un agent'}, loin de ses habitudes.${pol}`;
    }
    const recent = cl.accounts.filter((a: any) => a.ageDays < 7).length;
    return TEMPLATES.explanation(cl.clusterSize, recent, cl.clusterSize - recent, cl.upstreamVictimIds.length, cl.moneyAtStake, tx.agentCode ?? 'un agent') + pol;
  }

  /** Nouveau retrait d'un compte déjà couvert par une alerte ouverte : politique appliquée, sans relancer le LLM. */
  async onClusterCashout(alertId: string, txId: string) {
    const tx = await this.prisma.transaction.findUnique({ where: { id: txId } });
    if (!tx) return;
    const alert = await this.alerts.get(alertId);
    const cl: any = await this.tools.clusterContext(tx.customerId);
    await this.alerts.addToCluster(alertId, cl.customerIds);
    await this.actions.execute('hold_transactions', { txIds: [txId], reason: 'Compte du réseau déjà signalé' }, { alertId, level: 1, mode: 'AUTO', actor: 'BLUE' });
    await this.engine.apply(alertId, txId);
    // la demande de gel couvre désormais tout le groupe
    const cluster = [...new Set([...parse<string[]>(alert.clusterIds, []), ...cl.customerIds])];
    const freeze = await this.prisma.pendingAction.findFirst({ where: { alertId, name: 'freeze_cluster', status: 'PENDING' } });
    if (freeze) await this.prisma.pendingAction.update({ where: { id: freeze.id }, data: { args: JSON.stringify({ ...parse<any>(freeze.args, {}), customerIds: cluster }) } });
    if (!(await this.alerts.get(alertId)).explanation) await this.alerts.setExplanation(alertId, await this.templateExplanation(alertId));
  }

  /** Boucle d'apprentissage (spec §12) : après une variante passée, proposer une règle testée sur l'historique. */
  async learn(runId: string) {
    const passed = await this.prisma.transaction.findMany({ where: { scenarioRunId: runId, isFraud: true, type: 'CASHOUT', status: 'COMPLETED' } });
    if (!passed.length) return;
    const total = passed.reduce((s, t) => s + t.amount, 0);
    const alert = await this.alerts.raise('CLUSTER', runId, { score: 0, reasons: [{ ruleId: 'APPRENTISSAGE', label: 'Fraude passée malgré les règles actives', weight: 0 }] },
      [...new Set(passed.map((t) => t.customerId))], `Incident : ${money(total)} sont passés (${passed.length} retraits)`, 3);
    const snap = await this.risk.snapshot();
    const feats: Features[] = passed.map((t) => snap.features(t, t.createdAt, { linkOnSyncCashout: false, symmetricSync: true }));
    const ctx = { alertId: alert.id };
    let explanation = '';
    if (this.llm.enabled) {
      try {
        const brief = JSON.stringify({ retraitsPasses: passed.map((t, i) => ({ agent: t.agentCode, montant: t.amount, metriques: feats[i] })), metriquesDisponibles: METRICS });
        explanation = await this.llm.runAgent(LEARN_PROMPT, `Incident ${runId} : ${money(total)} sont passés. Données : ${brief}`,
          BLUE_TOOLS.filter((t) => t.name === 'propose_rule'), (name, input) => this.tools.run(name, input, ctx), 4);
      } catch (e: any) { this.log.warn(`LLM indisponible pour l'apprentissage (${e.message})`); }
    }
    const proposed = await this.prisma.pendingAction.findFirst({ where: { alertId: alert.id, name: 'activate_rule' } });
    if (!proposed) {
      await this.tools.run('propose_rule', { definition: FALLBACK_LEARNED_RULE.def, weight: FALLBACK_LEARNED_RULE.weight, label: FALLBACK_LEARNED_RULE.label, rationale: FALLBACK_LEARNED_RULE.rationale }, ctx);
      explanation = FALLBACK_LEARNED_RULE.rationale;
    }
    const text = explanation || FALLBACK_LEARNED_RULE.rationale;
    await this.alerts.setExplanation(alert.id, `${money(total)} sont passés. ${text}`);
    await this.events.emit({ type: 'BLUE_DECISION', actor: 'BLUE', summary: text, payload: { alertId: alert.id, mode: this.llm.enabled ? 'LLM' : 'FALLBACK' } });
  }
}
