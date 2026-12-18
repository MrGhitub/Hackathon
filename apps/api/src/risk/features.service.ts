import { Injectable } from '@nestjs/common';
import { MetricName } from '@mokengeli/shared';
import { GraphService } from '../graph/graph.service';
import { PrismaService } from '../prisma/prisma.service';

const HOUR_MS = 3600 * 1000;

export type FeatureMap = Record<MetricName, number>;

@Injectable()
export class FeaturesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly graph: GraphService,
  ) {}

  async compute(input: { kind: 'CASHOUT'; txId: string }): Promise<FeatureMap> {
    const tx = await this.prisma.transaction.findUniqueOrThrow({ where: { id: input.txId } });
    const customer = await this.prisma.customer.findUniqueOrThrow({
      where: { id: tx.customerId },
      include: { devices: { orderBy: { firstSeen: 'asc' } } },
    });

    const refTime = tx.createdAt;
    const refMs = refTime.getTime();
    const dayAgo = new Date(refMs - 24 * HOUR_MS);

    const accountAgeHours = Math.max(0, (refMs - customer.createdAt.getTime()) / HOUR_MS);

    let rebindAgeHours = 999999;
    if (customer.devices.length > 1) {
      const activeDevice = customer.devices.find((d) => d.active) ?? customer.devices[customer.devices.length - 1];
      rebindAgeHours = Math.max(0, (refMs - activeDevice.firstSeen.getTime()) / HOUR_MS);
    }

    const allTransfersToCustomer = await this.prisma.transaction.findMany({
      where: {
        type: 'TRANSFER',
        toCustomerId: customer.id,
        status: { not: 'BLOCKED' },
        createdAt: { lte: refTime },
      },
    });

    const recentInflows = allTransfersToCustomer.filter((t) => t.createdAt >= dayAgo);
    const inflows24h = recentInflows.reduce((s, t) => s + t.amount, 0);
    const distinctSenders24h = new Set(recentInflows.map((t) => t.customerId)).size;

    const outgoingTxs = await this.prisma.transaction.findMany({
      where: {
        customerId: customer.id,
        status: { not: 'BLOCKED' },
        createdAt: { gte: dayAgo, lte: refTime },
      },
    });

    let outflows24h = outgoingTxs.reduce((s, t) => s + t.amount, 0);
    if (!outgoingTxs.some((t) => t.id === tx.id)) {
      outflows24h += tx.amount;
    }

    const passthroughRatio24h = inflows24h > 0 ? outflows24h / inflows24h : 0;
    const inflowRatioAvg24h = customer.avgInflow > 0 ? inflows24h / customer.avgInflow : 0;

    const { customerCluster } = await this.graph.computeClusters(refTime);
    const clusterSize = customerCluster.get(customer.id)?.length ?? 1;

    const syncCashoutAccounts2h = await this.computeSyncCashoutAccounts2h(
      tx,
      accountAgeHours,
      rebindAgeHours,
      inflowRatioAvg24h,
      allTransfersToCustomer,
    );

    return {
      account_age_hours: accountAgeHours,
      rebind_age_hours: rebindAgeHours,
      passthrough_ratio_24h: passthroughRatio24h,
      distinct_senders_24h: distinctSenders24h,
      inflow_ratio_avg_24h: inflowRatioAvg24h,
      cluster_size: clusterSize,
      sync_cashout_accounts_2h: syncCashoutAccounts2h,
      amount: tx.amount,
    };
  }

  private async computeSyncCashoutAccounts2h(
    tx: { id: string; customerId: string; agentCode: string | null; createdAt: Date },
    accountAgeHours: number,
    rebindAgeHours: number,
    inflowRatioAvg24h: number,
    transfersToSelf: { customerId: string; toCustomerId: string | null; createdAt: Date }[],
  ): Promise<number> {
    if (!tx.agentCode) return 0;

    const selfQualifies =
      (accountAgeHours < 168 || (accountAgeHours >= 720 && (rebindAgeHours < 48 || inflowRatioAvg24h >= 5))) &&
      this.graph.hasUnseenSenderInWindow(tx.customerId, tx.createdAt, transfersToSelf);

    if (!selfQualifies) return 0;

    const agent = await this.prisma.fieldAgent.findUnique({ where: { code: tx.agentCode } });
    if (!agent) return 0;

    const sameZoneAgents = await this.prisma.fieldAgent.findMany({
      where: { zone: agent.zone },
      select: { code: true },
    });
    const zoneCodes = sameZoneAgents.map((a) => a.code);

    const refMs = tx.createdAt.getTime();
    const cashouts = await this.prisma.transaction.findMany({
      where: {
        type: 'CASHOUT',
        agentCode: { in: zoneCodes },
        status: { not: 'BLOCKED' },
        createdAt: {
          gte: new Date(refMs - 2 * HOUR_MS),
          lte: new Date(refMs + 2 * HOUR_MS),
        },
      },
    });

    const customerIds = [...new Set(cashouts.map((c) => c.customerId))];
    const [customers, transfers] = await Promise.all([
      this.prisma.customer.findMany({
        where: { id: { in: customerIds } },
        include: { devices: { orderBy: { firstSeen: 'asc' } } },
      }),
      this.prisma.transaction.findMany({
        where: {
          type: 'TRANSFER',
          toCustomerId: { in: customerIds },
          status: { not: 'BLOCKED' },
        },
      }),
    ]);

    const customerMap = new Map(customers.map((c) => [c.id, c]));
    const matchingAccounts = new Set<string>([tx.customerId]);

    for (const co of cashouts) {
      if (co.customerId === tx.customerId) continue;
      const c = customerMap.get(co.customerId);
      if (!c) continue;

      const coMs = co.createdAt.getTime();
      const age = (coMs - c.createdAt.getTime()) / HOUR_MS;
      let rebindAge = 999999;
      if (c.devices.length > 1) {
        const activeDev = c.devices.find((d) => d.active) ?? c.devices[c.devices.length - 1];
        rebindAge = (coMs - activeDev.firstSeen.getTime()) / HOUR_MS;
      }

      const dayAgoMs = coMs - 24 * HOUR_MS;
      const cTransfers = transfers.filter((t) => t.toCustomerId === c.id);
      const inflow24 = cTransfers
        .filter((t) => t.createdAt.getTime() >= dayAgoMs && t.createdAt.getTime() <= coMs)
        .reduce((s, t) => s + t.amount, 0);
      const inflowRatio = c.avgInflow > 0 ? inflow24 / c.avgInflow : 0;

      const qualifies = age < 168 || (age >= 720 && (rebindAge < 48 || inflowRatio >= 5));
      if (!qualifies) continue;

      if (this.graph.hasUnseenSenderInWindow(c.id, co.createdAt, cTransfers)) {
        matchingAccounts.add(c.id);
      }
    }

    return matchingAccounts.size;
  }
}
