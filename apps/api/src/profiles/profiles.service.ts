// Profils de comportement : habitude du compte (90 jours) comparée à ses dernières 24 h.
import { Controller, Get, Injectable, NotFoundException, Param } from '@nestjs/common';
import type { Features } from '@mokengeli/shared';
import { PrismaService } from '../prisma.service';
import { RiskService } from '../risk/risk.service';
import { NEVER, type Snapshot } from '../risk/snapshot';
import { HOUR } from '../util';
import { DEMO } from '../demo.config';

function signals(f: Features) {
  const s: string[] = [];
  if (f.amount_zscore >= 3) s.push(`Montant à ${f.amount_zscore} écarts-types de son habitude`);
  if (f.inflow_ratio_avg_24h >= 5) s.push(`Reçu ${Math.round(f.inflow_ratio_avg_24h)} × sa moyenne en 24 h`);
  if (f.new_counterparty_ratio_24h >= 0.8) s.push(`${Math.round(f.new_counterparty_ratio_24h * 100)} % de l'argent reçu vient d'inconnus`);
  if (f.passthrough_ratio_24h >= 0.9) s.push(`${Math.round(f.passthrough_ratio_24h * 100)} % de l'argent reçu ressort`);
  if (f.minutes_in_to_out < 60) s.push(`Retrait ${f.minutes_in_to_out} min après l'argent reçu`);
  if (f.rebind_age_hours < 48) s.push(`Re-lié à un nouveau téléphone il y a ${Math.round(f.rebind_age_hours)} h`);
  if (f.new_zone) s.push('Retrait dans une zone jamais utilisée');
  if (f.unusual_hour) s.push('Heure inhabituelle pour ce compte');
  if (f.burst_ratio_1h >= 5) s.push(`Rafale : ${f.burst_ratio_1h} × ses opérations d'une journée, en une heure`);
  if (f.device_shared_accounts > 1) s.push(`Téléphone utilisé par ${f.device_shared_accounts} comptes`);
  if (f.emulator_device) s.push('Téléphone émulé (émulateur)');
  if (f.cluster_size >= 4) s.push(`Fait partie d'un groupe lié de ${f.cluster_size} comptes`);
  return s;
}

/** Score de risque d'un compte, 0 à 100, avec son détail (lisible par un jury). */
export function accountScore(txScore: number, deviation: number, inFlaggedNetwork: boolean, lent: boolean, device = false) {
  const parts = [
    { key: 'rules', label: 'Règles antifraude (M3 à M9, règles apprises) sur son dernier retrait', points: Math.round(0.6 * txScore), detail: `${txScore}/100 × 60 %` },
    { key: 'behaviour', label: "Écart à son habitude (indice d'écart)", points: Math.round(0.4 * deviation), detail: `${deviation}/100 × 40 %` },
    { key: 'network', label: 'Fait partie d’un réseau signalé (alerte ouverte)', points: inFlaggedNetwork ? 15 : 0, detail: inFlaggedNetwork ? '+15' : 'non' },
    { key: 'device', label: 'Téléphone partagé avec d’autres comptes ou émulé', points: device ? 10 : 0, detail: device ? '+10' : 'non' },
    { key: 'guardian', label: 'Le titulaire a reconnu avoir prêté son compte (Gardien)', points: lent ? 10 : 0, detail: lent ? '+10' : 'non' },
  ];
  const score = Math.min(100, parts.reduce((a, b) => a + b.points, 0));
  const band = score >= 70 ? 'ÉLEVÉ' : score >= 40 ? 'MOYEN' : 'FAIBLE';
  return { score, band, parts };
}

@Injectable()
export class ProfilesService {
  constructor(private prisma: PrismaService, private risk: RiskService) {}

  private build(snap: Snapshot, cid: string, link: boolean) {
    const c = snap.customer(cid);
    if (!c) throw new NotFoundException('client inconnu');
    const now = new Date();
    const dayAgo = new Date(now.getTime() - 24 * HOUR);
    const last = snap.txs.filter((t) => t.type === 'CASHOUT' && t.customerId === cid && t.createdAt >= dayAgo).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
    const f = snap.features(last ?? { customerId: cid, amount: 0, agentCode: null }, last ? last.createdAt : now, { linkOnSyncCashout: link });
    if (!last) { f.amount_zscore = 0; f.new_zone = 0; f.unusual_hour = 0; f.passthrough_ratio_24h = 0; }
    return { c, f, last };
  }

  private async context() {
    const open = await this.prisma.alert.findMany({ where: { status: 'OPEN' } });
    const flagged = new Set(open.flatMap((a) => { try { const ids = JSON.parse(a.clusterIds); return ids.length > 1 ? ids : []; } catch { return []; } }));
    const lent = new Set((await this.prisma.notification.findMany({ where: { answer: 'LENT' } })).map((n) => n.targetId));
    return { flagged, lent };
  }

  private scoreOf(snap: Snapshot, cid: string, f: Features, last: { riskScore: number } | undefined, ctx: { flagged: Set<string>; lent: Set<string> }) {
    return accountScore(last?.riskScore ?? 0, snap.deviationIndex(f), ctx.flagged.has(cid), ctx.lent.has(cid), f.device_shared_accounts > 1 || !!f.emulator_device);
  }

  async list() {
    const snap = await this.risk.snapshot();
    const link = await this.risk.linkOnSyncCashout();
    const ctx = await this.context();
    return snap.customers.map((c) => {
      const { f, last } = this.build(snap, c.id, link);
      const sc = this.scoreOf(snap, c.id, f, last, ctx);
      return { id: c.id, name: c.name, phone: c.phone, balance: c.balance, status: c.status, ageDays: Math.round(snap.ageH(c.id, new Date()) / 24), deviation: snap.deviationIndex(f),
        score: sc.score, band: sc.band,
        signals: signals(f), lastCashout: last ? { amount: last.amount, agentCode: last.agentCode, status: last.status } : null };
    }).sort((a, b) => b.score - a.score || b.deviation - a.deviation || a.name.localeCompare(b.name));
  }

  async get(cid: string) {
    const snap = await this.risk.snapshot();
    const { c, f, last } = this.build(snap, cid, await this.risk.linkOnSyncCashout());
    const scoring = this.scoreOf(snap, cid, f, last, await this.context());
    const now = new Date();
    const dayAgo = new Date(now.getTime() - 24 * HOUR);
    const past = snap.pastOutgoing(cid, dayAgo);
    const amounts = past.map((t) => t.amount);
    const mean = amounts.length ? amounts.reduce((a, b) => a + b, 0) / amounts.length : 0;
    const zones = [...new Set(past.filter((t) => t.type === 'CASHOUT').map((t) => snap.agent(t.agentCode ?? '')?.zone).filter(Boolean))];
    const hours = past.map((t) => t.createdAt.getHours()).sort((a, b) => a - b);
    const knownSenders = new Set(snap.txs.filter((t) => t.type === 'TRANSFER' && t.toCustomerId === cid && t.createdAt < dayAgo).map((t) => t.customerId)).size;
    const ins = snap.inflows24(cid, now);
    const today = snap.txs.filter((t) => (t.customerId === cid || t.toCustomerId === cid) && t.createdAt >= dayAgo).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .map((t) => ({ id: t.id, type: t.type, direction: t.customerId === cid ? 'OUT' : 'IN', amount: t.amount, status: t.status, at: t.createdAt,
        agentCode: t.agentCode, zone: t.agentCode ? snap.agent(t.agentCode)?.zone : null,
        counterparty: t.type === 'TRANSFER' ? snap.customer(t.customerId === cid ? t.toCustomerId ?? '' : t.customerId)?.name : null }));
    // 30 jours : montant sorti par jour
    const daily = Array.from({ length: 30 }, (_, i) => {
      const end = now.getTime() - (29 - i) * 24 * HOUR, start = end - 24 * HOUR;
      return Math.round(snap.txs.filter((t) => t.customerId === cid && (t.type === 'CASHOUT' || t.type === 'TRANSFER') && t.createdAt.getTime() > start && t.createdAt.getTime() <= end)
        .reduce((s, t) => s + t.amount, 0));
    });
    return {
      id: c.id, name: c.name, phone: c.phone, balance: c.balance, status: c.status, ageDays: Math.round(snap.ageH(cid, now) / 24),
      habit: { operations90d: past.length, avgAmount: Math.round(mean), usualDailyInflow: c.avgInflow, usualZones: zones,
        usualHours: hours.length ? `${hours[0]} h – ${hours[hours.length - 1]} h` : '—', knownSenders },
      last24h: { received: ins.reduce((s, t) => s + t.amount, 0), senders: new Set(ins.map((t) => t.customerId)).size, operations: today },
      rebindHoursAgo: f.rebind_age_hours < NEVER / 2 ? Math.round(f.rebind_age_hours) : null,
      lastCashout: last ? { amount: last.amount, agentCode: last.agentCode, status: last.status } : null,
      features: f, deviation: snap.deviationIndex(f), signals: signals(f), daily,
      score: scoring.score, band: scoring.band, reputation: snap.recipientReputation(cid, now),
      devices: snap.devicesOf(cid).map((d) => ({ deviceId: d, accounts: snap.links.filter((l) => l.deviceId === d).map((l) => snap.customer(l.customerId)?.name ?? l.customerId),
        emulator: DEMO.emulatorPattern.test(d) })), scoreParts: scoring.parts, lastTxReasons: last ? JSON.parse(last.reasons || '[]') : [],
    };
  }
}

@Controller('profiles')
export class ProfilesController {
  constructor(private profiles: ProfilesService) {}
  @Get() list() { return this.profiles.list(); }
  @Get(':id') get(@Param('id') id: string) { return this.profiles.get(id); }
}
