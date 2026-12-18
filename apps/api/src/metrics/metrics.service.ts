import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { ShieldService } from '../illico/shield.service';
import { LlmService } from '../llm/llm.service';

@Injectable()
export class MetricsService {
  constructor(private prisma: PrismaService, private shield: ShieldService, private llm: LlmService) {}

  async get() {
    const fraud = await this.prisma.transaction.findMany({ where: { isFraud: true, type: 'CASHOUT', scenarioRunId: { not: null } } });
    const saved = fraud.filter((t) => t.status !== 'COMPLETED').reduce((s, t) => s + t.amount, 0);
    const passed = fraud.filter((t) => t.status === 'COMPLETED').reduce((s, t) => s + t.amount, 0);
    const frozen = await this.prisma.customer.count({ where: { status: 'FROZEN', NOT: { id: { startsWith: 'hist-' } } } }); // hors incidents historiques
    const suspended = await this.prisma.fieldAgent.count({ where: { status: 'SUSPENDED' } });
    // délai de détection : 1er retrait frauduleux du scénario → 1re alerte sur une transaction
    let detectionMs: number | null = null;
    const alertEv = await this.prisma.event.findFirst({ where: { type: 'ALERT_RAISED', payload: { contains: '"entityType":"TRANSACTION"' } }, orderBy: { createdAt: 'desc' } });
    if (alertEv) {
      const run = await this.prisma.event.findFirst({ where: { type: 'SCENARIO_STARTED', createdAt: { lte: alertEv.createdAt } }, orderBy: { createdAt: 'desc' } });
      const first = run && (await this.prisma.event.findFirst({ where: { type: 'CASHOUT_REQUESTED', scenarioRunId: run.scenarioRunId }, orderBy: { createdAt: 'asc' } }));
      const firstAlert = first && (await this.prisma.event.findFirst({ where: { type: 'ALERT_RAISED', createdAt: { gte: first.createdAt }, payload: { contains: '"entityType":"TRANSACTION"' } }, orderBy: { createdAt: 'asc' } }));
      if (first && firstAlert) detectionMs = firstAlert.createdAt.getTime() - first.createdAt.getTime();
    }
    const url = process.env.DATABASE_URL ?? '';
    const database = { label: process.env.DB_LABEL || 'TEST', engine: url.startsWith('file:') ? 'SQLite' : url.split(':')[0] };
    return { database, savedUsd: saved, passedUsd: passed, frozenAccounts: frozen, suspendedAgents: suspended, detectionMs, shield: this.shield.enabled, cooling: this.shield.cooling, llm: this.llm.info() };
  }
}
