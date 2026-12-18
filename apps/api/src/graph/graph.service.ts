import { Injectable } from '@nestjs/common';
import type { GraphEdge, GraphNode } from '@mokengeli/shared';
import { PrismaService } from '../prisma.service';
import { RiskService } from '../risk/risk.service';
import { DEMO } from '../demo.config';
import { parse } from '../util';

@Injectable()
export class GraphService {
  constructor(private prisma: PrismaService, private risk: RiskService) {}

  async clusterOf(customerId: string): Promise<string[]> {
    const snap = await this.risk.snapshot();
    return snap.clusterOf(customerId, new Date(), await this.risk.linkOnSyncCashout());
  }

  /** Victimes en amont : expéditeurs (non suspects) qui ont envoyé de l'argent au groupe. */
  async upstreamVictims(cluster: string[]): Promise<string[]> {
    const snap = await this.risk.snapshot();
    const now = new Date();
    const set = new Set(cluster);
    const senders = snap.txs.filter((t) => t.type === 'TRANSFER' && t.status === 'COMPLETED' && t.toCustomerId && set.has(t.toCustomerId) && !set.has(t.customerId))
      .map((t) => t.customerId);
    return [...new Set(senders)].filter((id) => !snap.suspect(id, now));
  }

  async oldAccountsIn(cluster: string[]): Promise<string[]> {
    const snap = await this.risk.snapshot();
    const now = new Date();
    return cluster.filter((id) => snap.ageH(id, now) >= DEMO.oldAccountHours);
  }

  async pendingCashoutsOf(cluster: string[]) {
    return this.prisma.transaction.findMany({ where: { type: 'CASHOUT', customerId: { in: cluster }, status: { in: ['PENDING', 'HELD'] } } });
  }

  async graph(): Promise<{ nodes: GraphNode[]; edges: GraphEdge[] }> {
    const snap = await this.risk.snapshot();
    const now = new Date();
    const openAlerts = await this.prisma.alert.findMany({ where: { status: 'OPEN' } });
    const flaggedIds = new Set<string>(openAlerts.flatMap((a) => parse<string[]>(a.clusterIds, [])));
    snap.customers.filter((c) => c.status === 'FROZEN').forEach((c) => flaggedIds.add(c.id));

    const accounts = snap.customers.filter((c) => snap.ageH(c.id, now) < DEMO.recentAccountHours || snap.suspect(c.id, now)
      || (c.status === 'FROZEN'));
    const order = (r: string) => (r === 'MULE' ? 0 : r === 'LENT' ? 1 : 2);
    accounts.sort((a, b) => order(a.role) - order(b.role) || a.name.localeCompare(b.name, 'fr', { numeric: true }));
    const accIds = new Set(accounts.map((c) => c.id));
    const nodes: GraphNode[] = [];
    const edges: GraphEdge[] = [];
    const kindOf = (role: string): GraphNode['kind'] => (role === 'MULE' ? 'MULE' : role === 'LENT' ? 'LENT' : role === 'VICTIM' ? 'VICTIM' : 'CUSTOMER');

    for (const c of accounts) nodes.push({ id: c.id, kind: kindOf(c.role), label: c.name, flagged: flaggedIds.has(c.id) });

    // transferts entrants / entre comptes du graphe, agrégés par paire
    const pair = new Map<string, number>();
    for (const t of snap.txs) {
      if (t.type !== 'TRANSFER' || t.status !== 'COMPLETED' || !t.toCustomerId || !accIds.has(t.toCustomerId)) continue;
      const k = `${t.customerId}>${t.toCustomerId}`;
      pair.set(k, (pair.get(k) ?? 0) + t.amount);
    }
    const added = new Set(accIds);
    for (const [k, amount] of pair) {
      const [from, to] = k.split('>');
      if (!added.has(from)) {
        const c = snap.customer(from)!;
        nodes.push({ id: c.id, kind: c.role === 'VICTIM' ? 'VICTIM' : 'CUSTOMER', label: c.name, flagged: false });
        added.add(from);
      }
      edges.push({ id: `t:${k}`, source: from, target: to, kind: 'TRANSFER', amount: Math.round(amount) });
    }

    // téléphones re-liés
    for (const l of snap.links.filter((l) => l.rebound && l.active && accIds.has(l.customerId))) {
      const id = `dev:${l.deviceId}`;
      if (!added.has(id)) { nodes.push({ id, kind: 'DEVICE', label: l.deviceId, flagged: flaggedIds.has(l.customerId) }); added.add(id); }
      edges.push({ id: `d:${l.id}`, source: id, target: l.customerId, kind: 'USES_DEVICE' });
    }

    // retraits chez les agents
    const cash = new Map<string, { amount: number; blocked: boolean }>();
    for (const t of snap.txs) {
      // seuls les retraits récents (48 h) : l'historique ancien des comptes prêtés encombrerait le graphe
      if (t.type !== 'CASHOUT' || !accIds.has(t.customerId) || !t.agentCode || now.getTime() - t.createdAt.getTime() > 48 * 3600_000) continue;
      const k = `${t.customerId}>${t.agentCode}`;
      const cur = cash.get(k) ?? { amount: 0, blocked: false };
      cur.amount += t.amount;
      if (t.status !== 'COMPLETED') cur.blocked = true;
      cash.set(k, cur);
    }
    for (const [k, v] of cash) {
      const [cid, code] = k.split('>');
      const id = `agent:${code}`;
      if (!added.has(id)) {
        const a = snap.agent(code)!;
        nodes.push({ id, kind: 'AGENT', label: `${a.code} ${a.name}`, flagged: a.status === 'SUSPENDED' || a.risk >= DEMO.agentRiskM6 });
        added.add(id);
      }
      edges.push({ id: `c:${k}`, source: cid, target: id, kind: 'CASHOUT', amount: Math.round(v.amount), blocked: v.blocked });
    }
    return { nodes, edges };
  }
}
