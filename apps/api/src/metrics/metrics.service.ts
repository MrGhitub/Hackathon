import { Injectable } from '@nestjs/common';
import { RuntimeConfigService } from '../events/runtime-config.service';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class MetricsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: RuntimeConfigService,
  ) {}

  async getMetrics() {
    const [fraudCashouts, normalStopped, frozenAccounts, suspendedAgents, openAlerts, pendingActions] =
      await Promise.all([
        this.prisma.transaction.findMany({
          where: { type: 'CASHOUT', isFraud: true },
          select: { amount: true, status: true },
        }),
        this.prisma.transaction.count({
          where: { type: 'CASHOUT', isFraud: false, status: { in: ['HELD', 'BLOCKED'] } },
        }),
        this.prisma.customer.count({ where: { status: 'FROZEN' } }),
        this.prisma.fieldAgent.count({ where: { status: 'SUSPENDED' } }),
        this.prisma.alert.count({ where: { status: 'OPEN' } }),
        this.prisma.pendingAction.count({ where: { status: 'PENDING' } }),
      ]);

    const savedAmount = fraudCashouts
      .filter((t) => t.status === 'HELD' || t.status === 'BLOCKED')
      .reduce((s, t) => s + t.amount, 0);

    const lostAmount = fraudCashouts
      .filter((t) => t.status === 'COMPLETED')
      .reduce((s, t) => s + t.amount, 0);

    const delayMs = this.config.lastDetectionDelayMs;

    return {
      savedAmount,
      lostAmount,
      detectionDelayMs: delayMs,
      detectionDelaySec: delayMs !== null ? Number((delayMs / 1000).toFixed(2)) : null,
      frozenAccounts,
      suspendedAgents,
      openAlerts,
      pendingActions,
      falsePositives: normalStopped,
      shieldEnabled: this.config.shieldEnabled,
      llmEnabled: this.config.llmEnabled,
    };
  }
}
