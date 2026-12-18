import { Injectable } from '@nestjs/common';
import {
  BacktestResult,
  MetricName,
  RiskResult,
  RuleCondition,
  RuleDefinition,
  RuleOperator,
} from '@mokengeli/shared';
import { PrismaService } from '../prisma/prisma.service';
import { FeatureMap, FeaturesService } from './features.service';

@Injectable()
export class RiskService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly features: FeaturesService,
  ) {}

  async evaluate(input: { kind: 'CASHOUT'; txId: string }): Promise<RiskResult> {
    const f = await this.features.compute(input);
    const rules = await this.prisma.rule.findMany({
      where: { active: true, NOT: { id: 'M6' } },
    });

    const reasons = rules
      .filter((r) => {
        try {
          const def = JSON.parse(r.definition) as RuleDefinition;
          return this.matches(def, f);
        } catch {
          return false;
        }
      })
      .map((r) => ({ ruleId: r.id, label: r.label, weight: r.weight }));

    const score = Math.min(100, reasons.reduce((s, r) => s + r.weight, 0));
    const decision: RiskResult['decision'] = score >= 70 ? 'HOLD' : score >= 40 ? 'VERIFY' : 'ALLOW';
    return { score, reasons, decision };
  }

  matches(def: RuleDefinition, f: FeatureMap): boolean {
    if (Array.isArray(def.when)) {
      for (const cond of def.when) {
        const parsed = typeof cond === 'string' ? this.parseConditionString(cond) : cond;
        if (!parsed || !this.evalCondition(parsed, f)) return false;
      }
    }
    return this.evalCondition({ metric: def.metric, op: def.op, value: def.value }, f);
  }

  private parseConditionString(expr: string): RuleCondition | null {
    const match = expr.trim().match(/^([a-z0-9_]+)\s*(>=|<=|==|!=|>|<)\s*(-?\d+(?:\.\d+)?)$/i);
    if (!match) return null;
    return {
      metric: match[1] as MetricName,
      op: match[2] as RuleOperator,
      value: Number(match[3]),
    };
  }

  private evalCondition(cond: RuleCondition, f: FeatureMap): boolean {
    const val = f[cond.metric];
    if (val === undefined || Number.isNaN(val)) return false;
    switch (cond.op) {
      case '>=':
        return val >= cond.value;
      case '>':
        return val > cond.value;
      case '<=':
        return val <= cond.value;
      case '<':
        return val < cond.value;
      case '==':
        return val === cond.value;
      case '!=':
        return val !== cond.value;
      default:
        return false;
    }
  }

  async backtestRule(definition: RuleDefinition): Promise<BacktestResult> {
    const missedFraudCashouts = await this.prisma.transaction.findMany({
      where: { type: 'CASHOUT', isFraud: true, status: 'COMPLETED' },
      orderBy: { createdAt: 'asc' },
    });

    const targetFraud =
      missedFraudCashouts.length > 0
        ? missedFraudCashouts
        : await this.prisma.transaction.findMany({ where: { type: 'CASHOUT', isFraud: true } });

    const normalCashouts = await this.prisma.transaction.findMany({
      where: { type: 'CASHOUT', isFraud: false },
    });

    let fraudCaught = 0;
    for (const tx of targetFraud) {
      const f = await this.features.compute({ kind: 'CASHOUT', txId: tx.id });
      if (this.matches(definition, f)) fraudCaught++;
    }

    let falsePositives = 0;
    for (const tx of normalCashouts) {
      const f = await this.features.compute({ kind: 'CASHOUT', txId: tx.id });
      if (this.matches(definition, f)) falsePositives++;
    }

    const totalFraud = targetFraud.length;
    const totalNormal = normalCashouts.length;
    const falsePositiveRate = totalNormal > 0 ? falsePositives / totalNormal : 0;

    return {
      fraudCaught,
      totalFraud,
      falsePositives,
      totalNormal,
      falsePositiveRate,
      passed: (totalFraud === 0 || fraudCaught > 0) && falsePositiveRate < 0.05,
    };
  }
}
