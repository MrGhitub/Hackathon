import { Injectable } from '@nestjs/common';
import { matches, type Features, type RiskResult, type RuleDef } from '@mokengeli/shared';
import { PrismaService } from '../prisma.service';
import { DEMO } from '../demo.config';
import { Snapshot, type TxLike } from './snapshot';

@Injectable()
export class RiskService {
  constructor(private prisma: PrismaService) {}

  async snapshot(): Promise<Snapshot> {
    const [customers, links, txs, agents] = await Promise.all([
      this.prisma.customer.findMany(), this.prisma.deviceLink.findMany(), this.prisma.transaction.findMany(), this.prisma.fieldAgent.findMany(),
    ]);
    return new Snapshot(customers, links, txs, agents);
  }

  /** Le graphe « apprend » quand la règle apprise sur les retraits synchronisés est active. */
  async linkOnSyncCashout(): Promise<boolean> {
    const n = await this.prisma.rule.count({ where: { active: true, source: 'LEARNED', definition: { contains: 'sync_cashout_accounts_2h' } } });
    return n > 0;
  }

  async activeTxRules() {
    const rules = await this.prisma.rule.findMany({ where: { active: true, NOT: { id: 'M6' } }, orderBy: { id: 'asc' } });
    return rules.map((r) => ({ ...r, def: JSON.parse(r.definition) as RuleDef }));
  }

  score(f: Features, rules: { id: string; label: string; weight: number; def: RuleDef }[]): RiskResult {
    const reasons = rules.filter((r) => matches(r.def, f)).map((r) => ({ ruleId: r.id, label: r.label, weight: r.weight }));
    const score = Math.min(100, reasons.reduce((s, r) => s + r.weight, 0));
    const { hold, verify } = DEMO.thresholds;
    return { score, reasons, decision: score >= hold ? 'HOLD' : score >= verify ? 'VERIFY' : 'ALLOW' };
  }

  /** Évaluation déterministe d'un retrait (< 50 ms sur la base de démo). */
  async evaluate(tx: TxLike): Promise<RiskResult & { features: Features }> {
    const snap = await this.snapshot();
    const link = await this.linkOnSyncCashout();
    const f = snap.features(tx, new Date(), { linkOnSyncCashout: link });
    return { ...this.score(f, await this.activeTxRules()), features: f };
  }
}
