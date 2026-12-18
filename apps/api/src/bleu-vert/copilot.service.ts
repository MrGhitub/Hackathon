// Copilote ingénieur : répond à « Pourquoi ce compte est bloqué ? » à partir des données, jamais de mémoire.
// Avec le LLM : il interroge la base avec des outils en lecture seule. Sans LLM : réponses construites à partir du journal.
import { BadRequestException, Body, Controller, Injectable, Logger, Post } from '@nestjs/common';
import { ACTION_LABELS } from './contract';
import { PrismaService } from '../prisma/prisma.service';
import { LlmService, type LlmTool as ToolSpec } from '../llm/llm.service';
import { GraphService } from '../graph/graph.service';
import { runAgent } from './llm-agent';
import { ProfilesService } from './profiles.service';
import { BvMetricsService as MetricsService } from './bv-metrics.service';
import { money, parse } from './util';

const strip = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const d = (x: Date) => x.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
const obj = (properties: Record<string, any>, required: string[]) => ({ type: 'object', properties, required, additionalProperties: false });

const TOOLS: ToolSpec[] = [
  { name: 'find_customer', description: 'Cherche des comptes par nom ou numéro. Renvoie id, nom, statut.', input_schema: obj({ query: { type: 'string' } }, ['query']) },
  { name: 'explain_customer', description: "Tout sur un compte : statut, score et son détail, signaux, alertes, actions qui le concernent (qui, quand, quel niveau, quel playbook), décisions en attente.", input_schema: obj({ customerId: { type: 'string' } }, ['customerId']) },
  { name: 'explain_agent', description: "Agent de terrain : statut du float, score, retraits récents, actions qui le concernent.", input_schema: obj({ code: { type: 'string' } }, ['code']) },
  { name: 'list_alerts', description: 'Alertes (ouvertes d\'abord) avec gravité, comptes, décisions en attente.', input_schema: obj({}, []) },
  { name: 'get_cluster', description: 'Réseau de comptes liés à un client.', input_schema: obj({ customerId: { type: 'string' } }, ['customerId']) },
  { name: 'get_metrics', description: 'Chiffres globaux : argent sauvé, sorti, comptes gelés, agents suspendus.', input_schema: obj({}, []) },
];

const PROMPT = `Tu es le copilote des ingénieurs antifraude de MOKENGELI (SIMULATION, illicocash / Rawbank).
Réponds en français simple, en 2 à 6 phrases ou une courte liste, à partir des outils uniquement : n'invente rien.
Pour « pourquoi ce compte est bloqué », cite : qui a agi (IA ou ingénieur), quand, à quel niveau de gravité, quel playbook ou quelle règle, quels signaux,
et si l'action est annulable. Ne conclus jamais à la culpabilité d'une personne : un compte peut être prêté ou piraté.`;

@Injectable()
export class CopilotService {
  private log = new Logger('Copilote');
  constructor(private prisma: PrismaService, private llm: LlmService, private graph: GraphService, private profiles: ProfilesService, private metrics: MetricsService) {}

  async ask(question: string) {
    const q = String(question ?? '').trim().slice(0, 500);
    if (!q) throw new BadRequestException('question vide');
    if (this.llm.isEnabled()) {
      try {
        const answer = await runAgent(this.llm, PROMPT, q, TOOLS, (n, i) => this.run(n, i), 6);
        if (answer) return { answer, mode: 'IA' };
      } catch (e: any) { this.log.warn(`LLM indisponible (${e.message}) : réponse sans IA`); }
    }
    return { answer: await this.fallback(q), mode: 'SANS_IA' };
  }

  private async run(name: string, a: any): Promise<unknown> {
    switch (name) {
      case 'find_customer': return this.find(String(a.query ?? ''));
      case 'explain_customer': return this.customerFacts(String(a.customerId));
      case 'explain_agent': return this.agentFacts(String(a.code));
      case 'list_alerts': return this.alertFacts();
      case 'get_cluster': return this.clusterContext(String(a.customerId));
      case 'get_metrics': return this.metrics.get();
      default: throw new BadRequestException('outil inconnu');
    }
  }

  async find(query: string) {
    const q = strip(query);
    const all = await this.prisma.customer.findMany({ select: { id: true, name: true, phone: true, status: true } });
    return all.filter((c) => strip(c.name).includes(q) || c.phone.includes(query) || q.split(/\s+/).some((w) => w.length >= 3 && strip(c.name).split(/[\s.]+/).includes(w)));
  }

  async customerFacts(id: string) {
    const p: any = await this.profiles.get(id);
    const logs = (await this.prisma.actionLog.findMany({ orderBy: { createdAt: 'asc' } }))
      .filter((l) => { const a = parse<any>(l.args, {}); return a.customerId === id || (a.customerIds ?? []).includes(id); });
    const alerts = (await this.prisma.alert.findMany({ orderBy: { createdAt: 'desc' } })).filter((a) => parse<string[]>(a.clusterIds, []).includes(id));
    const pending = (await this.prisma.pendingAction.findMany({ where: { status: 'PENDING' } })).filter((x) => { const a = parse<any>(x.args, {}); return a.customerId === id || (a.customerIds ?? []).includes(id); });
    const pbs = new Map((await this.prisma.playbook.findMany()).map((b) => [b.id, b.name]));
    const answers = await this.prisma.notification.findMany({ where: { targetId: id, NOT: { answer: null } } });
    return {
      name: p.name, status: p.status, score: p.score, band: p.band, scoreParts: p.scoreParts, signals: p.signals,
      actions: logs.map((l) => ({ at: l.createdAt, summary: l.summary, actor: l.actor === 'HUMAN' ? 'ingénieur' : 'IA Bleue', level: l.level, mode: l.mode,
        playbook: l.playbookId ? `${l.playbookId} « ${pbs.get(l.playbookId)} »` : null, rolledBack: l.status === 'ROLLED_BACK', reversible: !!l.undo && l.status === 'DONE' })),
      alerts: alerts.map((a) => ({ id: a.id, severity: a.severity, status: a.status, score: a.score, reasons: parse<any[]>(a.reasons, []).map((r) => `${r.ruleId} ${r.label}`) })),
      pending: pending.map((x) => ({ action: ACTION_LABELS[x.name] ?? x.name, level: x.level, autoAt: x.autoAt })),
      guardianAnswers: answers.map((n) => ({ kind: n.category, answer: n.answer })),
    };
  }

  async agentFacts(code: string) {
    const ctx = await this.agentContext(code.toUpperCase());
    const logs = (await this.prisma.actionLog.findMany({ where: { name: 'suspend_agent_float' } })).filter((l) => parse<any>(l.args, {}).code === code.toUpperCase());
    const pend = (await this.prisma.pendingAction.findMany({ where: { name: 'suspend_agent_float', status: 'PENDING' } })).filter((x) => parse<any>(x.args, {}).code === code.toUpperCase());
    return { ...ctx, actions: logs.map((l) => ({ at: l.createdAt, summary: l.summary, actor: l.actor, mode: l.mode, playbook: l.playbookId, rolledBack: l.status === 'ROLLED_BACK' })), pending: pend.length };
  }

  async clusterContext(customerId: string) {
    const ids = await this.graph.clusterOf(customerId);
    const rows = await this.prisma.customer.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, status: true, balance: true } });
    return { customerIds: ids, accounts: rows, upstreamVictimIds: await this.graph.upstreamVictims(ids), oldAccountIds: await this.graph.oldAccountsIn(ids) };
  }

  async agentContext(code: string) {
    const a = await this.prisma.fieldAgent.findUnique({ where: { code } });
    if (!a) throw new BadRequestException('agent inconnu');
    const txs = await this.prisma.transaction.findMany({ where: { agentCode: code, type: 'CASHOUT', createdAt: { gte: new Date(Date.now() - 2 * 3600_000) } }, orderBy: { createdAt: 'desc' } });
    const names = new Map((await this.prisma.customer.findMany({ where: { id: { in: txs.map((t) => t.customerId) } } })).map((c) => [c.id, c.name]));
    return { code, name: a.name, zone: a.zone, status: a.status, risk: a.risk, float: a.float,
      recentCashouts: txs.map((t) => ({ customer: names.get(t.customerId) ?? t.customerId, amount: t.amount, status: t.status, at: t.createdAt })) };
  }

  async alertFacts() {
    const list = await this.prisma.alert.findMany({ orderBy: [{ status: 'asc' }, { createdAt: 'desc' }], take: 15 });
    const pend = await this.prisma.pendingAction.findMany({ where: { status: 'PENDING' } });
    return list.map((a) => ({ id: a.id, type: a.entityType, severity: a.severity, escalated: a.escalated, status: a.status, accounts: parse<string[]>(a.clusterIds, []).length,
      explanation: a.explanation, pending: pend.filter((p) => p.alertId === a.id).map((p) => `${ACTION_LABELS[p.name] ?? p.name} (N${p.level})`) }));
  }

  /** Sans LLM : on repère un compte ou un agent dans la question et on raconte le journal. */
  private async fallback(q: string): Promise<string> {
    const agent = q.match(/AG-?\s?(\d{3})/i);
    if (agent) {
      const code = `AG-${agent[1]}`;
      const f: any = await this.agentFacts(code).catch(() => null);
      if (!f) return `Je ne trouve pas l'agent ${code}.`;
      const act = f.actions.filter((x: any) => !x.rolledBack).at(-1);
      return [`${code} (${f.name}, zone ${f.zone}) : float ${f.status === 'SUSPENDED' ? 'SUSPENDU' : 'actif'}, score agent ${f.risk}/100.`,
        act ? `Suspendu à ${d(new Date(act.at))} par ${act.actor === 'HUMAN' ? 'un ingénieur' : "l'IA"} (${act.mode === 'APPROVED' ? 'validation humaine' : act.mode === 'AFTER_DELAY' ? 'niveau 2, après délai' : 'automatique'}${act.playbook ? `, playbook ${act.playbook}` : ''}).` : '',
        f.pending ? 'Une suspension du float attend la décision d\'un ingénieur.' : '',
        f.recentCashouts.length ? `${f.recentCashouts.length} retrait(s) dans les 2 dernières heures : ${f.recentCashouts.map((t: any) => `${t.customer} ${money(t.amount)} (${t.status})`).join(', ')}.` : ''].filter(Boolean).join(' ');
    }
    const words = strip(q).split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
    const all = await this.prisma.customer.findMany({ select: { id: true, name: true } });
    const hit = all.find((c) => strip(c.name).split(/[\s.]+/).some((part) => part.length >= 3 && words.includes(part)));
    if (hit) {
      const f = await this.customerFacts(hit.id);
      const lines: string[] = [];
      lines.push(`**${f.name}** : compte ${f.status === 'FROZEN' ? '**gelé**' : 'actif'}, score de risque ${f.score}/100 (${f.band.toLowerCase()}).`);
      const freezes = f.actions.filter((a) => /gel/i.test(a.summary));
      const live = freezes.filter((a) => !a.rolledBack).at(-1);
      if (live) lines.push(`Gelé à ${d(new Date(live.at))} par ${live.actor}, niveau ${live.level} (${live.mode === 'AUTO' ? 'automatique' : live.mode === 'AFTER_DELAY' ? 'automatique après le délai du niveau 2, sans décision d\'un ingénieur' : 'validé par un ingénieur'})${live.playbook ? `, en application du playbook ${live.playbook}` : ''}. ${live.reversible ? 'Annulable depuis la vue Alertes ou le Journal.' : ''}`);
      else if (freezes.some((a) => a.rolledBack)) lines.push('Un gel a été annulé par un ingénieur.');
      const holds = f.actions.filter((a) => /attente/.test(a.summary) && !a.rolledBack);
      if (holds.length) lines.push(`${holds.length} retrait(s) mis en attente par l'IA.`);
      if (f.signals.length) lines.push(`Signaux : ${f.signals.slice(0, 5).join(' ; ')}.`);
      const al = f.alerts[0];
      if (al) lines.push(`Alerte de niveau ${al.severity} (${al.status === 'OPEN' ? 'ouverte' : 'traitée'}) : ${al.reasons.slice(0, 4).join(' ; ')}.`);
      if (f.pending.length) lines.push(`En attente : ${f.pending.map((p) => `${p.action} (niveau ${p.level})`).join(', ')}.`);
      if (f.guardianAnswers.length) lines.push(`Réponses au Gardien : ${f.guardianAnswers.map((g) => g.answer).join(', ')}.`);
      if (!live && !holds.length && f.status !== 'FROZEN') lines.push("Ce compte n'est pas bloqué.");
      lines.push('Rappel : un compte gelé peut avoir été prêté ou piraté ; vérifiez avec le titulaire avant toute sanction.');
      return lines.join('\n');
    }
    const m: any = await this.metrics.get();
    const al = await this.alertFacts();
    const open = al.filter((a) => a.status === 'OPEN');
    return [`${open.length} alerte(s) ouverte(s)${open.length ? ` dont ${open.filter((a) => a.severity === 3).length} de niveau 3` : ''}. ${m.frozenAccounts} compte(s) gelé(s), ${m.suspendedAgents} agent(s) suspendu(s), ${money(m.savedUsd)} sauvés, ${money(m.passedUsd)} sortis.`,
      ...open.slice(0, 3).map((a) => `• N${a.severity} : ${a.explanation ?? a.type}${a.pending.length ? ` — en attente : ${a.pending.join(', ')}` : ''}`),
      'Pour un compte précis, demandez par exemple « Pourquoi le compte de Sarah est bloqué ? » ou « Pourquoi AG-007 est suspendu ? ».'].join('\n');
  }
}

@Controller('bv/copilot')
export class CopilotController {
  constructor(private copilot: CopilotService) {}
  @Post() ask(@Body() b: { question: string }) { return this.copilot.ask(b?.question); }
}
