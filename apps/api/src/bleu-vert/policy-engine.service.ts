// Moteur de politique Bleu/Vert, branché sur le flux d'événements du backend de l'équipe (sans modifier son code).
//  - BLUE_DECISION (l'agent Bleu de l'équipe a traité une alerte) → on calcule les mesures, on trouve les playbooks actifs qui s'appliquent,
//    on fixe la gravité (1/2/3) et on lance leurs actions avec le bon niveau d'autonomie ;
//  - ACTION_PENDING_APPROVAL (demande de l'agent Bleu de l'équipe) → on lui donne le niveau de l'alerte
//    (1 : exécutée tout de suite, annulable ; 2 : seule après le délai ; 3 : attend un ingénieur) ;
//  - ACTION_APPROVED via la route de l'équipe → on journalise pour permettre l'annulation.
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import type { Subscription } from 'rxjs';
import { EventsService } from '../events/events.service';
import { GraphService } from '../graph/graph.service';
import { PrismaService } from '../prisma/prisma.service';
import { ActionsService } from './actions.service';
import { BvAlertsService } from './bv-alerts.service';
import { DEMO } from './config';
import { ACTION_LABELS, type Features } from './contract';
import { PlaybooksService, type ActivePlaybook } from './playbooks.service';
import { SnapshotService } from './snapshot.service';

@Injectable()
export class PolicyEngine implements OnModuleInit, OnModuleDestroy {
  private log = new Logger('Politique');
  private sub?: Subscription;
  private queue: Promise<unknown> = Promise.resolve();
  enabled = true;

  constructor(private prisma: PrismaService, private events: EventsService, private alerts: BvAlertsService, private snap: SnapshotService,
    private actions: ActionsService, private playbooks: PlaybooksService, private graph: GraphService) {}

  onModuleInit() {
    this.sub = this.events.asObservable().subscribe((e) => {
      const p: any = e.payload ?? {};
      if (!this.enabled || p.source === 'BLEU_VERT') return;
      // BLUE_DECISION arrive quand l'agent Bleu de l'équipe a fini (LLM ou repli) : on passe après lui, sans course
      if (e.type === 'BLUE_DECISION' && p.alertId) this.enqueue(() => this.applyAlert(p.alertId));
      else if (e.type === 'ACTION_PENDING_APPROVAL' && p.actionId) this.enqueue(() => this.adopt(p.actionId));
      else if (e.type === 'ACTION_APPROVED' && !p.logged && p.alertId) this.enqueue(() => this.actions.logExternal(p.alertId, p.name, p.args ?? {}));
    });
  }
  onModuleDestroy() { this.sub?.unsubscribe(); }

  private enqueue(fn: () => Promise<unknown>) {
    this.queue = this.queue.then(fn).catch((err) => { if (err?.code !== 'P2025') this.log.warn(err?.message ?? String(err)); }); // P2025 : la base a été remise à zéro pendant le traitement
  }

  /** Attend la fin du travail en cours (tests, remise à zéro). */
  idle() { return this.queue; }

  async features(txId: string): Promise<Features | null> {
    const tx = await this.prisma.transaction.findUnique({ where: { id: txId } });
    if (!tx) return null;
    const snap = await this.snap.snapshot();
    const f = snap.features(tx, new Date(), { linkOnSyncCashout: await this.snap.linkOnSyncCashout() });
    // la taille du groupe vient du graphe de l'équipe (même union-find que son moteur de règles)
    f.cluster_size = (await this.graph.clusterOf(tx.customerId)).length;
    return f;
  }

  async applyAlert(alertId: string) {
    const a = await this.prisma.alert.findUnique({ where: { id: alertId } });
    if (!a || a.entityType !== 'TRANSACTION' || a.status !== 'OPEN') return [];
    return this.apply(alertId, a.entityId);
  }

  /** Applique la politique à la transaction d'une alerte. Renvoie les playbooks déclenchés. */
  async apply(alertId: string, txId: string): Promise<ActivePlaybook[]> {
    const tx = await this.prisma.transaction.findUnique({ where: { id: txId } });
    const f = await this.features(txId);
    if (!tx || !f) return [];
    const cluster = await this.graph.clusterOf(tx.customerId);
    // comptes du groupe qui ont retiré chez cet agent (PB-02)
    if (tx.agentCode) {
      const at = await this.prisma.transaction.findMany({ where: { type: 'CASHOUT', agentCode: tx.agentCode, customerId: { in: cluster } }, select: { customerId: true } });
      f.cluster_cashouts_at_agent = Math.max(1, new Set(at.map((t) => t.customerId)).size);
    }
    const matched = await this.playbooks.match(f);
    if (!matched.length) return [];
    const victims = await this.graph.upstreamVictims(cluster);
    const oldIds = await this.graph.oldAccountsIn(cluster);
    for (const pb of matched) {
      for (const name of pb.actions) {
        let args: Record<string, any> | null = null;
        switch (name) {
          case 'hold_transactions': {
            const open = await this.prisma.transaction.findMany({ where: { type: 'CASHOUT', customerId: { in: cluster }, status: { in: ['PENDING', 'HELD'] } } });
            args = { txIds: [...new Set([tx.id, ...open.map((t) => t.id)])], reason: pb.name };
            break;
          }
          case 'warn_field_agent': args = tx.agentCode ? { txId: tx.id, code: tx.agentCode, message: '' } : null; break;
          case 'notify_victims': args = victims.length ? { customerIds: victims, message: '' } : null; break;
          case 'ask_account_holders': {
            const ids = cluster.length > 1 ? oldIds : [tx.customerId];
            args = ids.length ? { customerIds: ids } : null;
            break;
          }
          case 'freeze_account': args = { customerId: tx.customerId, reason: pb.name }; break;
          case 'freeze_cluster': args = cluster.length > 1 ? { customerIds: cluster, reason: `${pb.name} : ${cluster.length} comptes liés` } : null; break;
          case 'suspend_agent_float': args = tx.agentCode ? { code: tx.agentCode, reason: pb.name } : null; break;
        }
        if (!args) continue;
        await this.actions.perform(alertId, name, args, { level: pb.severity, playbookId: pb.id, rationale: `${pb.id} « ${pb.name} » (niveau ${pb.severity})` });
      }
      if (pb.severity >= 3) await this.actions.escalate(alertId, `${pb.id} « ${pb.name} » : niveau 3, décision humaine requise`);
    }
    await this.alerts.bumpSeverity(alertId, Math.max(...matched.map((p) => p.severity)), matched.map((p) => p.id));
    // les demandes déjà créées par l'agent Bleu de l'équipe pour cette alerte prennent le niveau de la politique
    const pending = await this.prisma.pendingAction.findMany({ where: { alertId, status: 'PENDING' } });
    for (const p of pending) await this.adopt(p.id);
    return matched;
  }

  /** Donne un niveau à une demande créée par l'agent Bleu de l'équipe, selon la gravité de son alerte. */
  async adopt(actionId: string) {
    const p = await this.prisma.pendingAction.findUnique({ where: { id: actionId } });
    if (!p || p.status !== 'PENDING' || p.autoAt || p.decidedBy) return;
    const alert = await this.prisma.alert.findUnique({ where: { id: p.alertId } });
    if (!alert) return;
    const pbs: string[] = JSON.parse(alert.playbooks || '[]');
    if (!pbs.length) return; // aucun playbook : la demande reste au niveau 3 (un ingénieur décide), comme dans le backend de l'équipe
    const level = Math.min(3, Math.max(1, alert.severity));
    if (level >= 3) {
      if (p.level !== 3) await this.prisma.pendingAction.update({ where: { id: p.id }, data: { level: 3 } });
      return;
    }
    if (level === 2) {
      await this.prisma.pendingAction.update({ where: { id: p.id }, data: { level: 2, autoAt: new Date(Date.now() + DEMO.level2DelaySec * 1000) } });
      return;
    }
    await this.prisma.pendingAction.update({ where: { id: p.id }, data: { level: 1 } });
    await this.actions.decide(p.id, true, 'AUTO', 'AUTO');
    this.log.log(`Niveau 1 : ${ACTION_LABELS[p.name] ?? p.name} exécutée seule`);
  }
}
