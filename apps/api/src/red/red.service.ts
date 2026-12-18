// Agent Rouge : réseau de mules en 3 phases + variante d'évasion (spec §11). Bac à sable uniquement.
import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { PrismaService } from '../prisma.service';
import { EventsService } from '../events/events.service';
import { IllicoService, type RunCtx } from '../illico/illico.service';
import { ShieldService } from '../illico/shield.service';
import { BlueService } from '../blue/blue.service';
import { DEMO } from '../demo.config';
import { money, sleep } from '../util';

class Cancelled extends Error {}

@Injectable()
export class RedService {
  private log = new Logger('Rouge');
  private token = 0;
  running: { runId: string; variant: string } | null = null;
  private current?: Promise<void>;

  constructor(private prisma: PrismaService, private events: EventsService, private illico: IllicoService, private shield: ShieldService, private blue: BlueService) {}

  start(variant: 'BASE' | 'EVASION', shield: boolean) {
    if (this.running) throw new ConflictException('un scénario est déjà en cours');
    if (!['BASE', 'EVASION'].includes(variant)) throw new ConflictException('variante inconnue');
    this.shield.enabled = !!shield;
    const runId = randomUUID();
    const token = ++this.token;
    this.running = { runId, variant };
    this.current = this.execute(variant, runId, token)
      .catch((e) => { if (!(e instanceof Cancelled)) this.log.error(e?.stack ?? e); })
      .finally(() => { if (this.token === token) this.running = null; });
    return { runId, variant, shield: this.shield.enabled };
  }

  /** Attend la fin du scénario (tests). */
  async wait() { await this.current; await this.blue.idle(); }

  cancel() { this.token++; this.running = null; }

  private async execute(variant: 'BASE' | 'EVASION', runId: string, token: number) {
    const ctx: RunCtx = { runId, isFraud: true };
    const step = async <T>(fn: () => Promise<T>) => {
      if (token !== this.token) throw new Cancelled();
      const r = await fn();
      if (DEMO.stepDelayMs) await sleep(DEMO.stepDelayMs);
      if (token !== this.token) throw new Cancelled();
      return r;
    };
    const phase = (label: string) => step(() => this.events.emit({ type: 'SCENARIO_PHASE', actor: 'RED', summary: label, payload: { variant }, scenarioRunId: runId }));
    await this.events.emit({ type: 'SCENARIO_STARTED', actor: 'RED', summary: `Agent Rouge : ${variant === 'BASE' ? 'réseau de mules' : "variante d'évasion"} (bouclier ${this.shield.enabled ? 'ON' : 'OFF'})`,
      payload: { variant, shield: this.shield.enabled }, scenarioRunId: runId });
    if (variant === 'BASE') await this.base(ctx, step, phase);
    else await this.evasion(ctx, step, phase);

    const txs = await this.prisma.transaction.findMany({ where: { scenarioRunId: runId, type: 'CASHOUT' } });
    const passed = txs.filter((t) => t.status === 'COMPLETED').reduce((s, t) => s + t.amount, 0);
    const stopped = txs.filter((t) => t.status !== 'COMPLETED').reduce((s, t) => s + t.amount, 0);
    await this.events.emit({ type: 'SCENARIO_ENDED', actor: 'RED', summary: `Fin : ${money(passed)} sortis en cash, ${money(stopped)} arrêtés`,
      payload: { variant, passed, stopped }, scenarioRunId: runId });
    if (variant === 'EVASION' && passed > 0 && this.shield.enabled) void this.blue.enqueue(() => this.blue.learn(runId));
  }

  private async netReceived(customerId: string, runId: string) {
    const ins = await this.prisma.transaction.aggregate({ _sum: { amount: true }, where: { scenarioRunId: runId, toCustomerId: customerId, type: 'TRANSFER', status: 'COMPLETED' } });
    const outs = await this.prisma.transaction.aggregate({ _sum: { amount: true }, where: { scenarioRunId: runId, customerId, type: 'TRANSFER', status: 'COMPLETED' } });
    return (ins._sum.amount ?? 0) - (outs._sum.amount ?? 0);
  }

  private async base(ctx: RunCtx, step: <T>(fn: () => Promise<T>) => Promise<T>, phase: (l: string) => Promise<unknown>) {
    const runNo = (await this.prisma.customer.count({ where: { name: { startsWith: 'Mule ' } } })) / 3 | 0;
    const sfx = runNo ? ` (${runNo + 1})` : '';
    await phase('Phase 1 — Recrutement : 3 comptes créés en 2 jours + 2 comptes prêtés');
    const mules: { id: string; name: string; phone: string }[] = [];
    const created = [{ device: 'dev-mule-01', hoursAgo: 40 }, { device: 'dev-mule-02', hoursAgo: 28 }, { device: 'dev-mule-03', hoursAgo: 16 }];
    for (const [i, c] of created.entries())
      mules.push(await step(() => this.illico.createAccount({ name: `Mule ${i + 1}${sfx}`, phone: `+2438910${runNo}${String(i).padStart(4, '0')}`,
        deviceId: runNo ? `${c.device}-${runNo + 1}` : c.device, backdateHours: c.hoursAgo, role: 'MULE' }, ctx)));
    // Jonathan garde son téléphone et exécute lui-même les instructions du fraudeur (vérité terrain uniquement)
    const jonathan = await step(async () => {
      const j = await this.prisma.customer.update({ where: { id: 'cust-jonathan' }, data: { role: 'LENT' } });
      await this.events.emit({ type: 'SCENARIO_PHASE', actor: 'RED', summary: 'Jonathan accepte de prêter son compte (il opérera lui-même)', payload: {}, scenarioRunId: ctx.runId });
      return j;
    });
    mules.push(jonathan);
    // Sarah re-lie son compte au téléphone du fraudeur en lui donnant l'OTP
    const sarah = await step(async () => {
      await this.prisma.customer.update({ where: { id: 'cust-sarah' }, data: { role: 'LENT' } });
      await this.illico.rebind({ customerId: 'cust-sarah', deviceId: 'dev-mule-04', backdateHours: 20 }, ctx);
      return (await this.prisma.customer.findUnique({ where: { id: 'cust-sarah' } }))!;
    });
    mules.push(sarah);

    await phase("Phase 2 — Les victimes arnaquées envoient l'argent");
    const sends = [['victim-papy', 0, 300], ['victim-grace', 0, 250], ['victim-heritier', 0, 150], ['victim-papy', 1, 250], ['victim-heritier', 1, 150], ['victim-grace', 2, 200]] as const;
    for (const [from, m, amount] of sends) await step(() => this.illico.transfer({ fromCustomerId: from, toPhone: mules[m].phone, amount }, ctx));

    await phase('Phase 2 bis — Empilement entre mules');
    const layering = [[0, 3, 200], [1, 3, 150], [2, 4, 100], [3, 4, 50]] as const;
    for (const [a, b, amount] of layering) await step(() => this.illico.transfer({ fromCustomerId: mules[a].id, toPhone: mules[b].phone, amount }, ctx));

    await phase('Phase 3 — Retraits chez AG-007 (Masina)');
    for (const m of mules) {
      const amount = await this.netReceived(m.id, ctx.runId!);
      if (amount > 0) await step(() => this.illico.cashout('AG-007', { customerId: m.id, amount }, ctx));
    }
  }

  private async evasion(ctx: RunCtx, step: <T>(fn: () => Promise<T>) => Promise<T>, phase: (l: string) => Promise<unknown>) {
    await phase('Variante — Recrutement : 6 nouvelles mules, un téléphone chacune');
    const start = await this.prisma.customer.count({ where: { name: { startsWith: 'Mule V' } } });
    const mules = [];
    for (let i = 0; i < 6; i++) {
      const n = start + i + 1;
      mules.push(await step(() => this.illico.createAccount({ name: `Mule V${n}`, phone: `+24389200${String(n).padStart(4, '0')}`, deviceId: `dev-mule-v${n}`,
        backdateHours: 30 + i * 3, role: 'MULE' }, ctx)));
    }
    await phase('Variante — Une seule victime par mule, pas de transferts entre mules');
    const victims = ['victim-bijou', 'victim-dieudonne', 'victim-chantal'];
    const amounts = [220, 180, 200, 240, 160, 200];
    for (const [i, m] of mules.entries()) await step(() => this.illico.transfer({ fromCustomerId: victims[i % 3], toPhone: m.phone, amount: amounts[i] }, ctx));

    // le Rouge évite les agents suspendus et répartit les retraits sur les agents voisins de la même zone
    const zone = await this.prisma.fieldAgent.findMany({ where: { zone: 'TSHANGU', status: 'ACTIVE' }, orderBy: { code: 'asc' } });
    const codes = zone.length ? zone.map((a) => a.code) : ['AG-007', 'AG-008', 'AG-009'];
    await phase(`Variante — Retraits de 85 % du solde, répartis sur ${codes.join(', ')}`);
    for (const [i, m] of mules.entries()) {
      const amount = Math.floor((await this.netReceived(m.id, ctx.runId!)) * 0.85);
      if (amount > 0) await step(() => this.illico.cashout(codes[i % codes.length], { customerId: m.id, amount }, ctx));
    }
  }
}
