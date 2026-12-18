import { Injectable } from '@nestjs/common';
import { GraphEdge, GraphNode } from '@mokengeli/shared';
import { PrismaService } from '../prisma/prisma.service';

const HOUR_MS = 3600 * 1000;

@Injectable()
export class GraphService {
  constructor(private readonly prisma: PrismaService) {}

  buildClusters(accounts: { id: string }[], links: [string, string][]): Map<string, string[]> {
    const parent = new Map(accounts.map((a) => [a.id, a.id]));
    const find = (x: string): string => {
      if (!parent.has(x)) parent.set(x, x);
      if (parent.get(x) === x) return x;
      const root = find(parent.get(x)!);
      parent.set(x, root);
      return root;
    };

    for (const [a, b] of links) {
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) parent.set(ra, rb);
    }

    const groups = new Map<string, string[]>();
    for (const a of accounts) {
      const r = find(a.id);
      groups.set(r, [...(groups.get(r) ?? []), a.id]);
    }
    return groups;
  }

  async isSyncCashoutLinkingEnabled(): Promise<boolean> {
    const learnedRules = await this.prisma.rule.findMany({
      where: { active: true, source: 'LEARNED' },
    });
    return learnedRules.some((r) => r.definition.includes('sync_cashout_accounts_2h'));
  }

  async computeClusters(referenceTime = new Date()): Promise<{
    clusters: Map<string, string[]>;
    customerCluster: Map<string, string[]>;
    syncCashoutPeers: Map<string, Set<string>>;
  }> {
    const refMs = referenceTime.getTime();
    const dayAgo = new Date(refMs - 24 * HOUR_MS);
    const linkOnSyncCashout = await this.isSyncCashoutLinkingEnabled();

    const customers = await this.prisma.customer.findMany({
      include: { devices: { orderBy: { firstSeen: 'asc' } } },
    });

    const transfers = await this.prisma.transaction.findMany({
      where: {
        type: 'TRANSFER',
        status: { not: 'BLOCKED' },
        createdAt: { lte: referenceTime },
      },
      orderBy: { createdAt: 'asc' },
    });

    const customerMap = new Map(customers.map((c) => [c.id, c]));
    const isRecent = (id: string): boolean => {
      const c = customerMap.get(id);
      if (!c) return false;
      return (refMs - c.createdAt.getTime()) / HOUR_MS < 168;
    };

    const isRecentlyRebound = (id: string): boolean => {
      const c = customerMap.get(id);
      if (!c) return false;
      const ageHours = (refMs - c.createdAt.getTime()) / HOUR_MS;
      if (ageHours < 720 || c.devices.length < 2) return false;
      const active = c.devices.find((d) => d.active);
      if (!active) return false;
      return (refMs - active.firstSeen.getTime()) / HOUR_MS < 48;
    };

    const inflow24h = new Map<string, number>();
    const receivedFromRecent = new Set<string>();
    for (const tx of transfers) {
      if (!tx.toCustomerId) continue;
      if (tx.createdAt >= dayAgo) {
        inflow24h.set(tx.toCustomerId, (inflow24h.get(tx.toCustomerId) ?? 0) + tx.amount);
      }
      if (isRecent(tx.customerId)) {
        receivedFromRecent.add(tx.toCustomerId);
      }
    }

    const isAnomalousOld = (id: string): boolean => {
      const c = customerMap.get(id);
      if (!c) return false;
      const inflow = inflow24h.get(id) ?? 0;
      const ratio = c.avgInflow > 0 ? inflow / c.avgInflow : 0;
      return isRecentlyRebound(id) || ratio >= 5 || receivedFromRecent.has(id);
    };

    const links: [string, string][] = [];
    for (const tx of transfers) {
      if (!tx.toCustomerId) continue;
      const from = tx.customerId;
      const to = tx.toCustomerId;

      if (isRecent(from)) {
        links.push([from, to]);
      } else if (isAnomalousOld(from) && (isRecent(to) || isAnomalousOld(to))) {
        links.push([from, to]);
      }
    }

    const syncCashoutPeers = new Map<string, Set<string>>();
    if (linkOnSyncCashout) {
      const cashouts = await this.prisma.transaction.findMany({
        where: {
          type: 'CASHOUT',
          status: { not: 'BLOCKED' },
          createdAt: {
            gte: new Date(refMs - 2 * HOUR_MS),
            lte: new Date(refMs + 2 * HOUR_MS),
          },
        },
      });

      const agents = await this.prisma.fieldAgent.findMany();
      const agentZone = new Map(agents.map((a) => [a.code, a.zone]));

      // Check which customers have never-seen-before senders within 24h before their cashout
      const byZone: Map<string, { customerId: string; createdAt: Date }[]> = new Map();
      for (const co of cashouts) {
        if (!co.agentCode) continue;
        const zone = agentZone.get(co.agentCode);
        if (!zone) continue;
        const c = customerMap.get(co.customerId);
        if (!c) continue;

        const coMs = co.createdAt.getTime();
        const ageAtCo = (coMs - c.createdAt.getTime()) / HOUR_MS;
        const qualifyingProfile = ageAtCo < 168 || isRecentlyRebound(co.customerId) || isAnomalousOld(co.customerId);
        if (!qualifyingProfile) continue;

        const hasUnseenSender = this.hasUnseenSenderInWindow(co.customerId, co.createdAt, transfers);
        if (!hasUnseenSender) continue;

        const arr = byZone.get(zone) ?? [];
        arr.push({ customerId: co.customerId, createdAt: co.createdAt });
        byZone.set(zone, arr);
      }

      for (const entries of byZone.values()) {
        for (let i = 0; i < entries.length; i++) {
          for (let j = i + 1; j < entries.length; j++) {
            if (entries[i].customerId === entries[j].customerId) continue;
            if (Math.abs(entries[i].createdAt.getTime() - entries[j].createdAt.getTime()) <= 2 * HOUR_MS) {
              links.push([entries[i].customerId, entries[j].customerId]);
              if (!syncCashoutPeers.has(entries[i].customerId)) syncCashoutPeers.set(entries[i].customerId, new Set());
              if (!syncCashoutPeers.has(entries[j].customerId)) syncCashoutPeers.set(entries[j].customerId, new Set());
              syncCashoutPeers.get(entries[i].customerId)!.add(entries[j].customerId);
              syncCashoutPeers.get(entries[j].customerId)!.add(entries[i].customerId);
            }
          }
        }
      }
    }

    const clusters = this.buildClusters(customers, links);
    const customerCluster = new Map<string, string[]>();
    for (const members of clusters.values()) {
      for (const memberId of members) {
        customerCluster.set(memberId, members);
      }
    }

    return { clusters, customerCluster, syncCashoutPeers };
  }

  hasUnseenSenderInWindow(
    customerId: string,
    cashoutTime: Date,
    transfers: { customerId: string; toCustomerId: string | null; createdAt: Date }[],
  ): boolean {
    const windowStart = cashoutTime.getTime() - 24 * HOUR_MS;
    const recentSenders = new Set<string>();
    const olderSenders = new Set<string>();

    for (const tx of transfers) {
      if (tx.toCustomerId !== customerId) continue;
      const tMs = tx.createdAt.getTime();
      if (tMs > cashoutTime.getTime()) continue;
      if (tMs >= windowStart) {
        recentSenders.add(tx.customerId);
      } else {
        olderSenders.add(tx.customerId);
      }
    }

    for (const s of recentSenders) {
      if (!olderSenders.has(s)) return true;
    }
    return false;
  }

  async clusterOf(customerId: string): Promise<string[]> {
    const { customerCluster } = await this.computeClusters();
    return customerCluster.get(customerId) ?? [customerId];
  }

  async upstreamVictims(clusterIds: string[]): Promise<string[]> {
    const clusterSet = new Set(clusterIds);
    const transfers = await this.prisma.transaction.findMany({
      where: {
        type: 'TRANSFER',
        toCustomerId: { in: clusterIds },
      },
    });
    const victims = new Set<string>();
    for (const tx of transfers) {
      if (!clusterSet.has(tx.customerId)) {
        victims.add(tx.customerId);
      }
    }
    return [...victims];
  }

  async oldAccountsIn(clusterIds: string[]): Promise<string[]> {
    const cutoff = new Date(Date.now() - 720 * HOUR_MS);
    const oldAccounts = await this.prisma.customer.findMany({
      where: {
        id: { in: clusterIds },
        createdAt: { lte: cutoff },
      },
      select: { id: true },
    });
    return oldAccounts.map((a) => a.id);
  }

  async getGraph(): Promise<{ nodes: GraphNode[]; edges: GraphEdge[] }> {
    const now = new Date();
    const recentCutoff = new Date(now.getTime() - 168 * HOUR_MS);

    const [customers, transactions, alerts, agents] = await Promise.all([
      this.prisma.customer.findMany({ include: { devices: { orderBy: { firstSeen: 'asc' } } } }),
      this.prisma.transaction.findMany({ orderBy: { createdAt: 'asc' } }),
      this.prisma.alert.findMany(),
      this.prisma.fieldAgent.findMany(),
    ]);

    const { customerCluster } = await this.computeClusters(now);

    const flaggedCustomers = new Set<string>();
    const flaggedAgents = new Set<string>();
    for (const alert of alerts) {
      try {
        const ids = JSON.parse(alert.clusterIds) as string[];
        for (const id of ids) flaggedCustomers.add(id);
      } catch {
        // ignore invalid json
      }
      if (alert.entityType === 'AGENT') flaggedAgents.add(alert.entityId);
    }
    for (const c of customers) {
      if (c.status === 'FROZEN') flaggedCustomers.add(c.id);
    }
    for (const a of agents) {
      if (a.status === 'SUSPENDED' || a.risk >= 40) flaggedAgents.add(a.code);
    }
    for (const tx of transactions) {
      if (tx.status === 'HELD' || tx.status === 'BLOCKED') {
        flaggedCustomers.add(tx.customerId);
        if (tx.agentCode) flaggedAgents.add(tx.agentCode);
      }
    }

    const includedCustomerIds = new Set<string>();
    const customerMap = new Map(customers.map((c) => [c.id, c]));

    for (const c of customers) {
      const cluster = customerCluster.get(c.id) ?? [c.id];
      const isRebound = c.devices.length > 1;
      const isRecentAccount = c.createdAt >= recentCutoff;
      if (isRecentAccount || cluster.length >= 2 || isRebound || flaggedCustomers.has(c.id) || c.role === 'LENT') {
        includedCustomerIds.add(c.id);
        for (const m of cluster) includedCustomerIds.add(m);
      }
    }

    // Add upstream victims who sent to included accounts
    const victimIds = new Set<string>();
    for (const tx of transactions) {
      if (tx.type === 'TRANSFER' && tx.toCustomerId && includedCustomerIds.has(tx.toCustomerId)) {
        if (!includedCustomerIds.has(tx.customerId)) {
          victimIds.add(tx.customerId);
        }
      }
    }
    for (const v of victimIds) includedCustomerIds.add(v);

    const nodes: GraphNode[] = [];
    const edges: GraphEdge[] = [];
    const addedNodes = new Set<string>();
    const addedAgents = new Set<string>();
    const agentMap = new Map(agents.map((a) => [a.code, a]));

    for (const id of includedCustomerIds) {
      const c = customerMap.get(id);
      if (!c) continue;
      let kind: GraphNode['kind'] = 'CUSTOMER';
      if (victimIds.has(id) || c.role === 'VICTIM') {
        kind = 'VICTIM';
      } else if (c.createdAt >= recentCutoff || c.role === 'MULE') {
        kind = 'MULE';
      } else if (c.role === 'LENT' || c.devices.length > 1 || (customerCluster.get(id)?.length ?? 1) >= 2) {
        kind = 'LENT';
      }

      nodes.push({
        id: c.id,
        kind,
        label: c.name,
        flagged: flaggedCustomers.has(c.id),
        status: c.status,
        phone: c.phone,
        balance: c.balance,
      });
      addedNodes.add(c.id);

      // Show device nodes for mules, lent, and rebound accounts
      if (kind === 'MULE' || kind === 'LENT' || c.devices.length > 1) {
        for (const d of c.devices) {
          const devNodeId = `device:${d.deviceId}`;
          if (!addedNodes.has(devNodeId)) {
            nodes.push({
              id: devNodeId,
              kind: 'DEVICE',
              label: d.deviceId,
              flagged: flaggedCustomers.has(c.id) && d.active,
            });
            addedNodes.add(devNodeId);
          }
          edges.push({
            id: `edge-dev-${d.id}`,
            source: devNodeId,
            target: c.id,
            kind: 'USES_DEVICE',
            status: d.active ? 'ACTIVE' : 'INACTIVE',
          });
        }
      }
    }

    for (const tx of transactions) {
      if (tx.type === 'TRANSFER' && tx.toCustomerId) {
        if (includedCustomerIds.has(tx.customerId) && includedCustomerIds.has(tx.toCustomerId)) {
          edges.push({
            id: `edge-tx-${tx.id}`,
            source: tx.customerId,
            target: tx.toCustomerId,
            kind: 'TRANSFER',
            amount: tx.amount,
            status: tx.status,
          });
        }
      } else if (tx.type === 'CASHOUT' && tx.agentCode && includedCustomerIds.has(tx.customerId)) {
        const agent = agentMap.get(tx.agentCode);
        if (agent && !addedAgents.has(agent.code)) {
          nodes.push({
            id: agent.code,
            kind: 'AGENT',
            label: `${agent.code} ${agent.name.replace('Agent ', '')}`,
            flagged: flaggedAgents.has(agent.code),
            status: agent.status,
          });
          addedAgents.add(agent.code);
        }
        edges.push({
          id: `edge-co-${tx.id}`,
          source: tx.customerId,
          target: tx.agentCode,
          kind: 'CASHOUT',
          amount: tx.amount,
          status: tx.status,
        });
      }
    }

    return { nodes, edges };
  }
}
