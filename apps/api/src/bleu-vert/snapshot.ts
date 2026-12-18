// Vue en mémoire de la base (petite) pour calculer métriques et groupes de comptes.
// Tout est calculé « à la date at », ce qui sert aussi au backtest sur l'historique.
import type { Customer, DeviceLink, FieldAgent, Transaction } from '@prisma/client';
import type { Features } from './contract';
import { DEMO } from './config';
import { HOUR } from './util';

export const NEVER = 1e9;

export interface TxLike { id?: string; customerId: string; agentCode?: string | null; amount: number }

export class Snapshot {
  private byId = new Map<string, Customer>();
  private agentsByCode = new Map<string, FieldAgent>();
  private transfers: Transaction[];
  private cashouts: Transaction[];

  constructor(public customers: Customer[], public links: DeviceLink[], public txs: Transaction[], public agents: FieldAgent[]) {
    customers.forEach((c) => this.byId.set(c.id, c));
    agents.forEach((a) => this.agentsByCode.set(a.code, a));
    this.transfers = txs.filter((t) => t.type === 'TRANSFER' && t.status === 'COMPLETED' && t.toCustomerId);
    this.cashouts = txs.filter((t) => t.type === 'CASHOUT');
  }

  customer(id: string) { return this.byId.get(id); }
  agent(code: string) { return this.agentsByCode.get(code); }

  ageH(cid: string, at: Date) {
    const c = this.byId.get(cid);
    return c ? (at.getTime() - c.createdAt.getTime()) / HOUR : NEVER;
  }

  rebindAgeH(cid: string, at: Date) {
    // le schéma de l'équipe n'a pas de drapeau « re-liaison » : une liaison vue plus d'1 h après l'ouverture du compte en est une
    const c = this.byId.get(cid);
    const opened = c ? c.createdAt.getTime() : 0;
    const rebinds = this.links.filter((l) => l.customerId === cid && l.firstSeen <= at && l.firstSeen.getTime() > opened + HOUR);
    if (!rebinds.length) return NEVER;
    const last = Math.max(...rebinds.map((l) => l.firstSeen.getTime()));
    return (at.getTime() - last) / HOUR;
  }

  private inWindow(t: Transaction, at: Date, hours: number) {
    const x = t.createdAt.getTime();
    return x <= at.getTime() && x > at.getTime() - hours * HOUR;
  }

  inflows24(cid: string, at: Date) { return this.transfers.filter((t) => t.toCustomerId === cid && this.inWindow(t, at, 24)); }

  inflowRatio(cid: string, at: Date) {
    const c = this.byId.get(cid);
    const sum = this.inflows24(cid, at).reduce((s, t) => s + t.amount, 0);
    return c && c.avgInflow > 0 ? sum / c.avgInflow : 0;
  }

  /** Signaux visibles d'un compte « à risque » : récent, re-lié récemment, ou ancien qui change brutalement. */
  suspect(cid: string, at: Date) {
    const age = this.ageH(cid, at);
    if (age < DEMO.recentAccountHours) return true;
    if (this.rebindAgeH(cid, at) < DEMO.recentRebindHours) return true;
    return age >= DEMO.oldAccountHours && this.inflowRatio(cid, at) >= DEMO.abruptInflowRatio;
  }

  /** Tout l'argent reçu en 24 h vient d'expéditeurs qui n'avaient jamais envoyé à ce compte avant. */
  newSendersOnly(cid: string, at: Date) {
    const ins = this.inflows24(cid, at);
    if (!ins.length) return false;
    const start = at.getTime() - 24 * HOUR;
    return ins.every((t) => !this.transfers.some((o) => o.customerId === t.customerId && o.toCustomerId === cid && o.createdAt.getTime() <= start));
  }

  private syncQualifies(cid: string, at: Date) { return this.suspect(cid, at) && this.newSendersOnly(cid, at); }

  /** sync_cashout_accounts_2h : comptes suspects alimentés par des inconnus, qui retirent dans la même zone en moins de 2 h. */
  syncCashoutAccounts(agentCode: string | null | undefined, at: Date, symmetric = false) {
    const zone = agentCode ? this.agentsByCode.get(agentCode)?.zone : undefined;
    if (!zone) return 0;
    const lo = at.getTime() - DEMO.syncWindowHours * HOUR;
    const hi = symmetric ? at.getTime() + DEMO.syncWindowHours * HOUR : at.getTime();
    const ids = new Set<string>();
    for (const t of this.cashouts) {
      const x = t.createdAt.getTime();
      if (x < lo || x > hi) continue;
      if (this.agentsByCode.get(t.agentCode ?? '')?.zone !== zone) continue;
      if (this.syncQualifies(t.customerId, t.createdAt)) ids.add(t.customerId);
    }
    return ids.size;
  }

  /**
   * Groupes de comptes liés (union-find, spec §8.3).
   * Correction v2 : deux comptes sont liés par un transfert si LES DEUX sont « suspects »
   * (récent, re-lié < 48 h, ou ancien au reçu anormal). Avec la règle d'origine (« les deux < 7 jours »),
   * Jonathan et Sarah n'étaient jamais reliés et M7 ne se déclenchait pas.
   */
  clusters(at: Date, linkOnSyncCashout: boolean): Map<string, string[]> {
    const parent = new Map(this.customers.map((c) => [c.id, c.id]));
    const find = (x: string): string => {
      const p = parent.get(x)!;
      if (p === x) return x;
      const r = find(p);
      parent.set(x, r);
      return r;
    };
    const union = (a: string, b: string) => { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(ra, rb); };
    const memo = new Map<string, boolean>();
    const sus = (id: string) => { if (!memo.has(id)) memo.set(id, this.suspect(id, at)); return memo.get(id)!; };

    for (const t of this.transfers) {
      if (t.createdAt > at || !t.toCustomerId) continue;
      if (parent.has(t.customerId) && parent.has(t.toCustomerId) && sus(t.customerId) && sus(t.toCustomerId)) union(t.customerId, t.toCustomerId);
    }
    if (linkOnSyncCashout) {
      const q = this.cashouts.filter((t) => t.createdAt <= at && this.syncQualifies(t.customerId, t.createdAt));
      for (let i = 0; i < q.length; i++)
        for (let j = i + 1; j < q.length; j++) {
          const a = q[i], b = q[j];
          if (a.customerId === b.customerId) continue;
          const za = this.agentsByCode.get(a.agentCode ?? '')?.zone, zb = this.agentsByCode.get(b.agentCode ?? '')?.zone;
          if (za && za === zb && Math.abs(a.createdAt.getTime() - b.createdAt.getTime()) <= DEMO.syncWindowHours * HOUR) union(a.customerId, b.customerId);
        }
    }
    const groups = new Map<string, string[]>();
    for (const c of this.customers) {
      const r = find(c.id);
      groups.set(r, [...(groups.get(r) ?? []), c.id]);
    }
    return groups;
  }

  clusterOf(cid: string, at: Date, linkOnSyncCashout: boolean): string[] {
    for (const g of this.clusters(at, linkOnSyncCashout).values()) if (g.includes(cid)) return g;
    return [cid];
  }

  features(tx: TxLike, at: Date, opts: { linkOnSyncCashout: boolean; symmetricSync?: boolean }): Features {
    const cid = tx.customerId;
    const ins = this.inflows24(cid, at);
    const inSum = ins.reduce((s, t) => s + t.amount, 0);
    const outTransfers = this.transfers.filter((t) => t.customerId === cid && this.inWindow(t, at, 24)).reduce((s, t) => s + t.amount, 0);
    const outCash = this.cashouts.filter((t) => t.customerId === cid && t.status === 'COMPLETED' && t.id !== tx.id && this.inWindow(t, at, 24))
      .reduce((s, t) => s + t.amount, 0);
    // le retrait évalué compte dans l'argent qui ressort (précision v2)
    const out = outTransfers + outCash + tx.amount;
    const cluster = this.clusterOf(cid, at, opts.linkOnSyncCashout);
    return {
      rebind_age_hours: this.rebindAgeH(cid, at),
      account_age_hours: this.ageH(cid, at),
      passthrough_ratio_24h: inSum > 0 ? Math.min(1, out / inSum) : 0,
      distinct_senders_24h: new Set(ins.map((t) => t.customerId)).size,
      inflow_ratio_avg_24h: this.inflowRatio(cid, at),
      cluster_size: cluster.length,
      sync_cashout_accounts_2h: this.syncCashoutAccounts(tx.agentCode, at, opts.symmetricSync),
      amount: tx.amount,
      amount_zscore: this.amountZ(cid, tx.amount, at, tx.id),
      new_counterparty_ratio_24h: this.newCounterpartyRatio(cid, at),
      minutes_in_to_out: this.minutesInToOut(cid, at),
      new_zone: this.newZone(cid, tx.agentCode, at, tx.id),
      unusual_hour: this.unusualHour(cid, at, tx.id),
      burst_ratio_1h: this.burstRatio(cid, at),
      cluster_cashouts_at_agent: Math.max(1, this.clusterCashoutsAtAgent(cluster, tx.agentCode, at)),
      device_shared_accounts: this.deviceSharedAccounts(cid),
      emulator_device: this.emulator(cid),
    };
  }

  // ---- Mesures de comportement : écart du compte à sa propre habitude ----

  /** Opérations sortantes passées du client (transferts envoyés + retraits payés), 90 jours avant `at`. */
  pastOutgoing(cid: string, at: Date, excludeId?: string) {
    const lo = at.getTime() - 90 * 24 * HOUR;
    return this.txs.filter((t) => t.customerId === cid && t.id !== excludeId && t.status === 'COMPLETED'
      && t.createdAt.getTime() < at.getTime() && t.createdAt.getTime() >= lo);
  }

  /** Écart du montant à l'habitude, en écarts-types (0 si moins de 3 opérations connues). */
  amountZ(cid: string, amount: number, at: Date, excludeId?: string) {
    const xs = this.pastOutgoing(cid, at, excludeId).map((t) => t.amount);
    if (xs.length < 3) return 0;
    const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
    const sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / xs.length);
    const z = (amount - mean) / Math.max(sd, mean * 0.25, 1);
    return Math.max(0, Math.round(z * 10) / 10);
  }

  /** Part de l'argent reçu en 24 h venant d'expéditeurs jamais vus avant. */
  newCounterpartyRatio(cid: string, at: Date) {
    const ins = this.inflows24(cid, at);
    const total = ins.reduce((s, t) => s + t.amount, 0);
    if (!total) return 0;
    const start = at.getTime() - 24 * HOUR;
    const known = (sender: string) => this.transfers.some((o) => o.customerId === sender && o.toCustomerId === cid && o.createdAt.getTime() <= start);
    return Math.round((ins.filter((t) => !known(t.customerId)).reduce((s, t) => s + t.amount, 0) / total) * 100) / 100;
  }

  /** Minutes entre le dernier argent reçu (24 h) et l'opération. */
  minutesInToOut(cid: string, at: Date) {
    const ins = this.inflows24(cid, at);
    if (!ins.length) return NEVER;
    const last = Math.max(...ins.map((t) => t.createdAt.getTime()));
    return Math.round((at.getTime() - last) / 60_000);
  }

  /** 1 si le compte n'a jamais retiré dans la zone de cet agent. */
  newZone(cid: string, agentCode: string | null | undefined, at: Date, excludeId?: string) {
    const zone = agentCode ? this.agentsByCode.get(agentCode)?.zone : undefined;
    if (!zone) return 0;
    const used = this.cashouts.some((t) => t.customerId === cid && t.id !== excludeId && t.createdAt < at && t.status === 'COMPLETED'
      && this.agentsByCode.get(t.agentCode ?? '')?.zone === zone);
    return used ? 0 : 1;
  }

  /** 1 si l'heure est à plus de 3 h de toutes les heures habituelles du compte (au moins 3 opérations connues). */
  unusualHour(cid: string, at: Date, excludeId?: string) {
    const hours = this.pastOutgoing(cid, at, excludeId).map((t) => t.createdAt.getHours());
    if (hours.length < 3) return 0;
    const h = at.getHours();
    const dist = (a: number, b: number) => Math.min(Math.abs(a - b), 24 - Math.abs(a - b));
    return hours.every((x) => dist(x, h) > 3) ? 1 : 0;
  }

  /** Opérations de la dernière heure (envoyées + reçues) rapportées à une journée habituelle (30 jours, au moins 1 opération par jour). */
  burstRatio(cid: string, at: Date) {
    const t0 = at.getTime();
    const mine = this.txs.filter((t) => (t.customerId === cid || t.toCustomerId === cid) && t.createdAt.getTime() <= t0);
    const lastHour = mine.filter((t) => t.createdAt.getTime() > t0 - HOUR).length;
    const month = mine.filter((t) => t.createdAt.getTime() > t0 - 30 * 24 * HOUR && t.createdAt.getTime() <= t0 - HOUR).length;
    const perDay = Math.max(month / 30, 1); // « 6 » = six fois plus d'opérations en une heure qu'en une journée normale
    return Math.round((lastHour / perDay) * 10) / 10;
  }

  /** Comptes du groupe qui ont retiré chez cet agent (le retrait évalué compris). */
  clusterCashoutsAtAgent(cluster: string[], agentCode: string | null | undefined, at: Date) {
    if (!agentCode) return 0;
    const set = new Set(cluster);
    return new Set(this.cashouts.filter((t) => t.agentCode === agentCode && set.has(t.customerId) && t.createdAt <= at).map((t) => t.customerId)).size;
  }

  /** Indice d'écart à l'habitude, 0 à 100 (heuristique lisible, pour l'écran Profils). */
  deviationIndex(f: Features) {
    const parts = [
      Math.min(f.amount_zscore, 4) / 4 * 20,
      f.new_counterparty_ratio_24h * 15,
      f.new_zone * 10,
      f.unusual_hour * 10,
      Math.min(f.inflow_ratio_avg_24h, 5) / 5 * 15,
      f.rebind_age_hours < DEMO.recentRebindHours ? 15 : 0,
      f.passthrough_ratio_24h >= 0.9 ? 10 : 0,
      Math.min(f.burst_ratio_1h, 5) / 5 * 5,
    ];
    return Math.min(100, Math.round(parts.reduce((a, b) => a + b, 0)));
  }

  // ---- Empreinte d'appareil ----
  devicesOf(cid: string) { return [...new Set(this.links.filter((l) => l.customerId === cid && l.active).map((l) => l.deviceId))]; }

  /** Comptes (lui compris) qui ont déjà utilisé un des téléphones actifs du compte. */
  deviceSharedAccounts(cid: string) {
    const devs = new Set(this.devicesOf(cid));
    if (!devs.size) return 1;
    return new Set(this.links.filter((l) => devs.has(l.deviceId)).map((l) => l.customerId)).size;
  }

  emulator(cid: string) { return this.devicesOf(cid).some((d) => DEMO.emulatorPattern.test(d)) ? 1 : 0; }

  // ---- Réputation d'un bénéficiaire (0 = sain, 100 = mule probable) ----
  recipientReputation(cid: string, at: Date) {
    const ins = this.inflows24(cid, at);
    const start = at.getTime() - 24 * HOUR;
    const newSenders = new Set(ins.filter((t) => !this.transfers.some((o) => o.customerId === t.customerId && o.toCustomerId === cid && o.createdAt.getTime() <= start))
      .map((t) => t.customerId)).size;
    const inSum = ins.reduce((s, t) => s + t.amount, 0);
    const out = this.transfers.filter((t) => t.customerId === cid && t.createdAt.getTime() > start).reduce((s, t) => s + t.amount, 0)
      + this.cashouts.filter((t) => t.customerId === cid && t.createdAt.getTime() > start).reduce((s, t) => s + t.amount, 0);
    const c = this.customer(cid);
    const parts = [
      { label: `${newSenders} nouvel(s) expéditeur(s) en 24 h`, points: Math.min(45, newSenders * 15) },
      { label: 'compte de moins de 7 jours', points: this.ageH(cid, at) < DEMO.recentAccountHours ? 20 : 0 },
      { label: "l'argent reçu ressort aussitôt", points: inSum > 0 && out / inSum >= 0.9 ? 20 : 0 },
      { label: 'téléphone partagé ou émulé', points: this.deviceSharedAccounts(cid) > 1 || this.emulator(cid) ? 15 : 0 },
      { label: 'compte gelé', points: c?.status === 'FROZEN' ? 40 : 0 },
    ];
    const score = Math.min(100, parts.reduce((a, b) => a + b.points, 0));
    return { score, newSenders, reasons: parts.filter((p) => p.points > 0) };
  }

  /** M6 : comptes de moins de 7 jours qui retirent chez l'agent en 60 min */
  agentRecentAccounts(code: string, at: Date) {
    const lo = at.getTime() - DEMO.agentRecentWindowMin * 60_000;
    const ids = new Set(this.cashouts.filter((t) => t.agentCode === code && t.createdAt.getTime() >= lo && t.createdAt <= at
      && this.ageH(t.customerId, at) < DEMO.recentAccountHours).map((t) => t.customerId));
    return ids.size;
  }
}
