// Rapport d'incident pour la conformité : rédigé automatiquement à partir des données (chronologie, preuves, actions).
// Le LLM, s'il est disponible, écrit seulement le résumé ; tout le reste vient de la base.
import { Controller, Get, Header, Injectable, Param, Res, StreamableFile } from '@nestjs/common';
import { markdownToPdf } from './report-pdf';
import { ACTION_LABELS } from './contract';
import { PrismaService } from '../prisma/prisma.service';
import { EventsService } from '../events/events.service';
import { BvAlertsService } from './bv-alerts.service';
import { runAgent } from './llm-agent';
import { LlmService } from '../llm/llm.service';
import { SnapshotService } from './snapshot.service';
import { emit, money, parse } from './util';

const d = (x: Date) => x.toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const MODE: Record<string, string> = { AUTO: 'automatique', AFTER_DELAY: 'automatique après délai (niveau 2)', APPROVED: 'validée par un ingénieur' };

@Injectable()
export class ReportService {
  constructor(private prisma: PrismaService, private events: EventsService, private alerts: BvAlertsService, private llm: LlmService, private snap: SnapshotService) {}

  async build(alertId: string) {
    const a = await this.alerts.get(alertId);
    const ids = parse<string[]>(a.clusterIds, []);
    const [customers, txs, logs, pending, pbs, notes] = await Promise.all([
      this.prisma.customer.findMany({ where: { id: { in: ids } } }),
      this.prisma.transaction.findMany({ where: { OR: [{ customerId: { in: ids } }, { toCustomerId: { in: ids } }], createdAt: { gt: new Date(a.createdAt.getTime() - 72 * 3600_000) } }, orderBy: { createdAt: 'asc' } }),
      this.prisma.actionLog.findMany({ where: { alertId }, orderBy: { createdAt: 'asc' } }),
      this.prisma.pendingAction.findMany({ where: { alertId }, orderBy: { createdAt: 'asc' } }),
      this.prisma.playbook.findMany({ where: { id: { in: parse<string[]>(a.playbooks, []) } } }),
      this.prisma.notification.findMany({ where: { targetId: { in: ids } }, orderBy: { createdAt: 'asc' } }),
    ]);
    const all = await this.prisma.customer.findMany({ select: { id: true, name: true } });
    const name = new Map(all.map((c) => [c.id, c.name]));
    const snap = await this.snap.snapshot();
    const inflow = txs.filter((t) => t.type === 'TRANSFER' && t.status === 'COMPLETED' && t.toCustomerId && ids.includes(t.toCustomerId) && !ids.includes(t.customerId));
    const cash = txs.filter((t) => t.type === 'CASHOUT' && ids.includes(t.customerId));
    const stopped = cash.filter((t) => t.status !== 'COMPLETED').reduce((s, t) => s + t.amount, 0);
    const passed = cash.filter((t) => t.status === 'COMPLETED' && t.createdAt >= new Date(a.createdAt.getTime() - 3600_000)).reduce((s, t) => s + t.amount, 0);
    const victims = [...new Set(inflow.map((t) => t.customerId))];
    const reasons = parse<{ ruleId: string; label: string; weight: number }[]>(a.reasons, []);

    // chronologie : événements liés aux comptes, transactions et à l'alerte
    const txIds = new Set(txs.map((t) => t.id));
    const evs = (await this.prisma.event.findMany({ where: { createdAt: { gte: new Date(a.createdAt.getTime() - 6 * 3600_000) } }, orderBy: { createdAt: 'asc' } }))
      .filter((e) => { const p = parse<any>(e.payload, {}); return p.alertId === alertId || txIds.has(p.txId) || ids.includes(p.customerId) || (p.customerIds ?? []).some((x: string) => ids.includes(x)); })
      .filter((e) => !['RISK_EVALUATED'].includes(e.type)).slice(0, 80);

    const facts = `${ids.length} compte(s), ${victims.length} victime(s), ${money(inflow.reduce((s, t) => s + t.amount, 0))} reçus de l'extérieur, ${money(stopped)} arrêtés, ${money(passed)} sortis. ` +
      `Gravité ${a.severity}${a.escalated ? ', escaladée aux ingénieurs' : ''}. Playbooks : ${pbs.map((p) => p.id).join(', ') || 'aucun'}.`;
    let summary = a.explanation ?? facts;
    let mode = 'GABARIT';
    if (this.llm.isEnabled()) {
      try {
        const t = await runAgent(this.llm, 'Tu rédiges le résumé d\'un rapport d\'incident antifraude pour le service conformité de Rawbank (SIMULATION). ' +
          '5 phrases maximum, français sobre et factuel, aucune accusation : uniquement les faits fournis.', `Explication de l'agent : ${a.explanation}\nFaits : ${facts}`, [], async () => ({}), 1);
        if (t) { summary = t; mode = 'IA'; }
      } catch { /* gabarit */ }
    }

    const L: string[] = [];
    L.push(`# Rapport d'incident MOKENGELI — ${a.entityType === 'DEVICE' ? 'appareil suspect' : a.entityType === 'AGENT' ? `agent ${a.entityId}` : a.entityType === 'GUARDIAN' ? 'protection du client (Gardien)' : ids.length > 1 ? `réseau de ${ids.length} comptes` : 'opération inhabituelle'}`);
    L.push('', '> **SIMULATION** — données fictives, prototype hackathon Rawbank–UPC. Document généré automatiquement ; à relire avant tout usage.', '');
    L.push(`| | |`, `|---|---|`, `| Référence | ${a.id} |`, `| Ouverte le | ${d(a.createdAt)} |`, `| Statut | ${a.status === 'OPEN' ? 'ouverte' : 'traitée'} |`,
      `| Gravité | niveau ${a.severity}${a.escalated ? ' (relayée aux ingénieurs)' : ''} |`, `| Score du déclencheur | ${a.score}/100 |`, `| Rédigé le | ${d(new Date())} (résumé : ${mode === 'IA' ? 'IA' : 'gabarit'}) |`, '');
    L.push('## 1. Résumé', '', summary, '');
    L.push('## 2. Montants', '', `- Reçu des victimes : **${money(inflow.reduce((s, t) => s + t.amount, 0))}** (${victims.length} victime(s))`,
      `- Retraits arrêtés : **${money(stopped)}**`, `- Retraits sortis en cash après l'alerte : **${money(passed)}**`,
      `- Transferts arrêtés par le Gardien (bloqués, plafonnés ou annulés) : **${money(txs.filter((t) => t.type === 'TRANSFER' && ['BLOCKED', 'CANCELLED', 'CAPPED', 'REJECTED'].includes(t.status)).reduce((s, t) => s + t.amount, 0))}**`, '');
    L.push('## 3. Comptes concernés', '', '| Compte | Âge | Statut | Téléphone(s) | Signaux |', '|---|---|---|---|---|');
    for (const c of customers) {
      const age = Math.round(snap.ageH(c.id, new Date()) / 24);
      const devs = snap.devicesOf(c.id).join(', ');
      const sig = [snap.rebindAgeH(c.id, new Date()) < 48 ? 're-lié < 48 h' : '', snap.deviceSharedAccounts(c.id) > 1 ? 'téléphone partagé' : '', snap.emulator(c.id) ? 'émulateur' : '',
        snap.inflowRatio(c.id, new Date()) >= 5 ? `reçu ${Math.round(snap.inflowRatio(c.id, new Date()))} × sa moyenne` : ''].filter(Boolean).join(', ');
      L.push(`| ${c.name} | ${age} j | ${c.status === 'FROZEN' ? 'gelé' : 'actif'} | ${devs} | ${sig || '—'} |`);
    }
    L.push('', '## 4. Preuves', '', '**Règles et contrôles déclenchés**', '');
    for (const r of reasons) L.push(`- ${r.ruleId} : ${r.label}${r.weight ? ` (+${r.weight})` : ''}`);
    if (pbs.length) { L.push('', '**Playbooks de la politique de sécurité appliqués**', ''); for (const p of pbs) L.push(`- ${p.id} « ${p.name} » — niveau ${p.severity}`); }
    L.push('', '**Flux d\'argent**', '');
    if (!txs.length) L.push('Aucune opération liée.'); else L.push('| Heure | Opération | Montant | Statut |', '|---|---|---|---|');
    for (const t of txs) L.push(`| ${d(t.createdAt)} | ${t.type === 'CASHOUT' ? `retrait de ${name.get(t.customerId)} chez ${t.agentCode}` : `${name.get(t.customerId)} → ${name.get(t.toCustomerId ?? '') ?? t.toPhone}`} | ${money(t.amount)} | ${t.status} |`);
    L.push('', '## 5. Actions', '');
    if (!logs.length) L.push('Aucune action exécutée à ce stade.'); else L.push('| Heure | Action | Par | Niveau | Mode | État |', '|---|---|---|---|---|---|');
    for (const l of logs) L.push(`| ${d(l.createdAt)} | ${l.summary} | ${l.actor === 'HUMAN' ? 'ingénieur' : 'IA Bleue'} | ${l.level} | ${MODE[l.mode] ?? l.mode} | ${l.status === 'ROLLED_BACK' ? `annulée${l.rollbackNote ? ` (${l.rollbackNote})` : ''}` : 'faite'} |`);
    if (pending.length) {
      L.push('', '**Décisions humaines**', '');
      for (const p of pending) L.push(`- ${ACTION_LABELS[p.name] ?? p.name} (niveau ${p.level}) : ${p.status === 'PENDING' ? 'en attente' : p.status === 'REJECTED' ? 'refusée' : p.decidedBy === 'AUTO' ? 'exécutée seule à l\'échéance' : 'validée'}`);
    }
    if (notes.length) {
      L.push('', '**Messages du Gardien et réponses**', '');
      for (const n of notes) L.push(`- ${d(n.createdAt)} — ${name.get(n.targetId) ?? n.targetId} (${n.channel}) : « ${n.message.slice(0, 160)}${n.message.length > 160 ? '…' : ''} »${n.answer ? ` → réponse : ${n.answer}` : ''}`);
    }
    L.push('', '## 6. Chronologie', '');
    for (const e of evs) L.push(`- ${d(e.createdAt)} — **${e.actor}** — ${e.summary}`);
    L.push('', '## 7. Points à vérifier par la conformité', '',
      '- Confirmer l\'identité des titulaires des comptes anciens avant toute sanction (comptes prêtés ou piratés).',
      '- Ne pas conclure à la complicité d\'un agent de terrain sur la seule base de ces données.',
      '- Conserver ce rapport avec les journaux d\'actions (annulations comprises).', '');
    const markdown = L.join('\n');
    await emit(this.events, { type: 'INCIDENT_REPORT', actor: 'BLUE', summary: `Rapport d'incident rédigé pour l'alerte ${alertId.slice(-6)}`, payload: { alertId } });
    return { alertId, markdown, mode, filename: `rapport-incident-${a.createdAt.toISOString().slice(0, 10)}-${alertId.slice(-6)}.md` };
  }
}

@Controller('bv/alerts')
export class ReportController {
  constructor(private reports: ReportService) {}
  @Get(':id/report') report(@Param('id') id: string) { return this.reports.build(id); }
  @Get(':id/report.pdf') @Header('Content-Type', 'application/pdf')
  async pdf(@Param('id') id: string, @Res({ passthrough: true }) res: { setHeader(k: string, v: string): void }) {
    const r = await this.reports.build(id);
    const buf = await markdownToPdf(r.markdown, r.filename);
    res.setHeader('Content-Disposition', `attachment; filename="${r.filename.replace(/\.md$/, '.pdf')}"`);
    return new StreamableFile(buf);
  }
}
