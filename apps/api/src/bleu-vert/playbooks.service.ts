import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { describeConditions, matches, matchesAll, type Backtest, type Condition, type Features, type PlaybookAction, type PlaybookDef } from './contract';
import { PrismaService } from '../prisma/prisma.service';
import { EventsService } from '../events/events.service';
import { SnapshotService } from './snapshot.service';
import { emit, parse } from './util';

export interface ActivePlaybook { id: string; name: string; severity: number; conditions: Condition[]; actions: PlaybookAction[] }

@Injectable()
export class PlaybooksService {
  constructor(private prisma: PrismaService, private events: EventsService, private snap: SnapshotService) {}

  async list() {
    const [rows, policies] = await Promise.all([this.prisma.playbook.findMany({ orderBy: { id: 'asc' } }), this.prisma.policy.findMany()]);
    const pol = new Map(policies.map((p) => [p.id, p.name]));
    return rows.map((p) => {
      const conditions = parse<Condition[]>(p.conditions, []);
      return { ...p, conditions, actions: parse<string[]>(p.actions, []), readable: describeConditions(conditions), backtest: parse(p.backtest, null), policyName: p.policyId ? pol.get(p.policyId) : null };
    });
  }

  async active(): Promise<ActivePlaybook[]> {
    const rows = await this.prisma.playbook.findMany({ where: { status: 'ACTIVE' }, orderBy: { id: 'asc' } });
    return rows.map((p) => ({ id: p.id, name: p.name, severity: p.severity, conditions: parse(p.conditions, []), actions: parse(p.actions, []) }));
  }

  /** Playbooks actifs dont toutes les conditions sont vraies, du plus autonome (1) au plus encadré (3). */
  async match(f: Features) {
    return (await this.active()).filter((p) => matchesAll(p.conditions, f)).sort((a, b) => a.severity - b.severity || a.id.localeCompare(b.id));
  }

  async nextId() {
    const ids = (await this.prisma.playbook.findMany({ select: { id: true } })).map((p) => Number(p.id.replace(/\D/g, '')) || 0);
    return `PB-${String(Math.max(0, ...ids) + 1).padStart(2, '0')}`;
  }

  /** Enregistre un playbook traduit d'une politique : statut PROPOSED, un ingénieur l'active. */
  async create(policyId: string, def: PlaybookDef) {
    const id = await this.nextId();
    const bt = await this.backtest(def.conditions);
    const pb = await this.prisma.playbook.create({ data: {
      id, policyId, name: def.name, description: def.description, conditions: JSON.stringify(def.conditions), severity: def.severity,
      actions: JSON.stringify(def.actions), status: 'PROPOSED', excerpt: def.excerpt ?? null, backtest: JSON.stringify(bt),
    } });
    await emit(this.events, { type: 'PLAYBOOK_PROPOSED', actor: 'BLUE', summary: `Playbook ${id} proposé : « ${def.name} » (niveau ${def.severity})`, payload: { playbookId: id, policyId } });
    return pb;
  }

  /** Test sur l'historique : combien de retraits frauduleux et normaux le playbook aurait touchés. */
  async backtest(conds: Condition[]): Promise<Backtest> {
    if (!conds.length) throw new BadRequestException('aucune condition');
    const def = { ...conds[0], when: conds.slice(1) };
    const snap = await this.snap.snapshot();
    const cashouts = snap.txs.filter((t) => t.type === 'CASHOUT');
    const fraud = cashouts.filter((t) => t.isFraud);
    const normal = cashouts.filter((t) => !t.isFraud);
    const hit = (t: (typeof cashouts)[number]) => matches(def, snap.features(t, t.createdAt, { linkOnSyncCashout: false, symmetricSync: true }));
    const fp = normal.filter(hit).length;
    return { fraudCaught: fraud.filter(hit).length, fraudTotal: fraud.length, falsePositiveRate: normal.length ? fp / normal.length : 0, normalTotal: normal.length };
  }

  async setStatus(id: string, status: 'ACTIVE' | 'DISABLED') {
    const p = await this.prisma.playbook.findUnique({ where: { id } });
    if (!p) throw new NotFoundException('playbook inconnu');
    if (p.status === status) return { ok: true };
    // l'historique a pu changer depuis l'import : le test est refait à l'activation
    const bt = status === 'ACTIVE' ? JSON.stringify(await this.backtest(parse(p.conditions, []))) : p.backtest;
    await this.prisma.playbook.update({ where: { id }, data: { status, backtest: bt } });
    await emit(this.events, { type: status === 'ACTIVE' ? 'PLAYBOOK_ACTIVATED' : 'PLAYBOOK_DISABLED', actor: 'HUMAN',
      summary: `Playbook ${id} ${status === 'ACTIVE' ? 'activé' : 'désactivé'} par un ingénieur : « ${p.name} »`, payload: { playbookId: id } });
    return { ok: true };
  }

  async setSeverity(id: string, severity: number) {
    if (![1, 2, 3].includes(severity)) throw new BadRequestException('niveau 1, 2 ou 3');
    await this.prisma.playbook.update({ where: { id }, data: { severity } });
    return { ok: true };
  }
}
