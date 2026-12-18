import { Injectable } from '@nestjs/common';
import { BacktestResult, RuleDefinition } from '@mokengeli/shared';
import { EventsService } from '../events/events.service';
import { PrismaService } from '../prisma/prisma.service';
import { RiskService } from '../risk/risk.service';

@Injectable()
export class RulesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventsService,
    private readonly risk: RiskService,
  ) {}

  async list() {
    const rules = await this.prisma.rule.findMany({ orderBy: { id: 'asc' } });
    return rules.map((r) => ({
      ...r,
      definition: JSON.parse(r.definition),
      backtest: r.backtest ? JSON.parse(r.backtest) : null,
    }));
  }

  async propose(params: {
    id?: string;
    label: string;
    definition: RuleDefinition;
    weight: number;
    rationale: string;
  }) {
    const backtest: BacktestResult = await this.risk.backtestRule(params.definition);
    const existingLearned = await this.prisma.rule.findMany({ where: { source: 'LEARNED' } });
    const ruleId = params.id ?? `L${existingLearned.length + 1}`;

    const rule = await this.prisma.rule.upsert({
      where: { id: ruleId },
      update: {
        label: params.label,
        definition: JSON.stringify(params.definition),
        weight: params.weight,
        source: 'LEARNED',
        active: false,
        backtest: JSON.stringify(backtest),
      },
      create: {
        id: ruleId,
        label: params.label,
        definition: JSON.stringify(params.definition),
        weight: params.weight,
        source: 'LEARNED',
        active: false,
        backtest: JSON.stringify(backtest),
      },
    });

    await this.events.emit({
      type: 'RULE_PROPOSED',
      actor: 'BLUE',
      summary: `Règle ${rule.id} proposée : ${rule.label} (${backtest.fraudCaught}/${backtest.totalFraud} fraudes, ${Math.round(backtest.falsePositiveRate * 100)} % FP)`,
      payload: {
        ruleId: rule.id,
        label: rule.label,
        definition: params.definition,
        weight: rule.weight,
        rationale: params.rationale,
        backtest,
      },
    });

    return {
      ...rule,
      definition: params.definition,
      backtest,
    };
  }

  async activate(ruleId: string) {
    const rule = await this.prisma.rule.update({
      where: { id: ruleId },
      data: { active: true },
    });

    // Also approve any pending action referencing this rule
    const pendingActions = await this.prisma.pendingAction.findMany({
      where: { name: 'activate_rule', status: 'PENDING' },
    });
    for (const pa of pendingActions) {
      const args = JSON.parse(pa.args);
      if (args.ruleId === ruleId) {
        await this.prisma.pendingAction.update({
          where: { id: pa.id },
          data: { status: 'APPROVED' },
        });
      }
    }

    await this.events.emit({
      type: 'RULE_ACTIVATED',
      actor: 'HUMAN',
      summary: `Règle ${rule.id} activée : ${rule.label}`,
      payload: {
        ruleId: rule.id,
        label: rule.label,
        weight: rule.weight,
        definition: JSON.parse(rule.definition),
      },
    });

    return {
      ...rule,
      definition: JSON.parse(rule.definition),
      backtest: rule.backtest ? JSON.parse(rule.backtest) : null,
    };
  }
}
