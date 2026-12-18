import { Injectable } from '@nestjs/common';
import { RuntimeConfigService } from '../events/runtime-config.service';
import { LlmService } from '../llm/llm.service';
import { MetricsService } from '../metrics/metrics.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProtectionService } from './protection.service';

/** Chiffres de la console : ceux de l'équipe (GET /metrics), plus les transferts arrêtés par le Gardien et l'état des réglages. */
@Injectable()
export class BvMetricsService {
  constructor(private prisma: PrismaService, private team: MetricsService, private config: RuntimeConfigService, private llm: LlmService,
    private protection: ProtectionService) {}

  async get() {
    const m = await this.team.getMetrics();
    // argent des scénarios uniquement (les incidents historiques hist-* sont exclus)
    const fraud = await this.prisma.transaction.findMany({ where: { isFraud: true, scenarioRunId: { not: null } } });
    const cashSaved = fraud.filter((t) => t.type === 'CASHOUT' && t.status !== 'COMPLETED').reduce((s, t) => s + t.amount, 0);
    const cashPassed = fraud.filter((t) => t.type === 'CASHOUT' && t.status === 'COMPLETED').reduce((s, t) => s + t.amount, 0);
    // Gardien : transferts frauduleux arrêtés avant de partir (arnaque après un appel, plafond 24 h)
    const transfersSaved = fraud.filter((t) => t.type === 'TRANSFER' && t.status === 'BLOCKED').reduce((s, t) => s + t.amount, 0);
    const frozen = await this.prisma.customer.count({ where: { status: 'FROZEN', NOT: { id: { startsWith: 'hist-' } } } });
    const url = process.env.DATABASE_URL ?? '';
    return {
      database: { label: process.env.DB_LABEL || 'TEST', engine: url.startsWith('file:') ? 'SQLite' : url.split(':')[0] || 'SQLite' },
      savedUsd: cashSaved + transfersSaved, passedUsd: cashPassed, cashSavedUsd: cashSaved, transfersSavedUsd: transfersSaved,
      frozenAccounts: frozen, suspendedAgents: m.suspendedAgents, detectionMs: m.detectionDelayMs, shield: this.config.shieldEnabled, cooling: this.protection.cooling,
      openAlerts: m.openAlerts, pendingActions: m.pendingActions, falsePositives: m.falsePositives,
      llm: { provider: (process.env.LLM_PROVIDER ?? 'anthropic').toLowerCase(), model: process.env.LLM_MODEL || '—', enabled: this.llm.isEnabled(),
        configured: !!process.env.LLM_API_KEY && process.env.LLM_API_KEY !== 'xxx' },
      team: m,
    };
  }
}
