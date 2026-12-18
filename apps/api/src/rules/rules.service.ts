import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { describeRule, matches, validateRuleDef, type Backtest, type RuleDef } from '@mokengeli/shared';
import { PrismaService } from '../prisma.service';
import { EventsService } from '../events/events.service';
import { RiskService } from '../risk/risk.service';
import { parse } from '../util';

@Injectable()
export class RulesService {
  constructor(private prisma: PrismaService, private events: EventsService, private risk: RiskService) {}

  async list() {
    const rules = await this.prisma.rule.findMany({ orderBy: [{ source: 'asc' }, { id: 'asc' }] });
    return rules.map((r) => { const def = parse<RuleDef>(r.definition, null as any); return { ...r, definition: def, readable: def ? describeRule(def) : '', backtest: parse(r.backtest, null) }; });
  }

  /** Fraudes de référence : les retraits frauduleux du dernier passage de la variante, sinon toute la fraude connue. */
  private async referenceFraudRun(): Promise<string | undefined> {
    const ev = await this.prisma.event.findFirst({ where: { type: 'SCENARIO_STARTED', payload: { contains: '"EVASION"' } }, orderBy: { createdAt: 'desc' } });
    return ev?.scenarioRunId ?? undefined;
  }

  /** Backtest : la règle doit attraper la fraude passée et toucher < 5 % des opérations des clients normaux. */
  async backtest(def: RuleDef): Promise<Backtest> {
    const snap = await this.risk.snapshot();
    const runId = await this.referenceFraudRun();
    const cashouts = snap.txs.filter((t) => t.type === 'CASHOUT');
    const fraud = cashouts.filter((t) => t.isFraud && (!runId || t.scenarioRunId === runId));
    const normal = cashouts.filter((t) => !t.isFraud);
    const hit = (t: (typeof cashouts)[number]) => matches(def, snap.features(t, t.createdAt, { linkOnSyncCashout: false, symmetricSync: true }));
    const fraudCaught = fraud.filter(hit).length;
    const fp = normal.filter(hit).length;
    return { fraudCaught, fraudTotal: fraud.length, falsePositiveRate: normal.length ? fp / normal.length : 0, normalTotal: normal.length };
  }

  async propose(input: { definition: any; weight: number; label: string; rationale: string }) {
    const def = validateRuleDef(input.definition);
    if (!def) throw new BadRequestException(`définition invalide : métriques autorisées uniquement`);
    const weight = Math.max(5, Math.min(80, Math.round(Number(input.weight) || 0)));
    const same = (await this.prisma.rule.findMany({ where: { source: 'LEARNED' } })).find((r) => r.definition === JSON.stringify(def));
    const bt = await this.backtest(def);
    if (same) {
      await this.prisma.rule.update({ where: { id: same.id }, data: { backtest: JSON.stringify(bt) } });
      return { rule: { ...same, backtest: bt }, created: false };
    }
    const n = await this.prisma.rule.count({ where: { source: 'LEARNED' } });
    const rule = await this.prisma.rule.create({
      data: { id: `L${n + 1}`, label: String(input.label).slice(0, 140), definition: JSON.stringify(def), weight, source: 'LEARNED', active: false, backtest: JSON.stringify(bt) },
    });
    await this.events.emit({ type: 'RULE_PROPOSED', actor: 'BLUE',
      summary: `Règle ${rule.id} proposée : attrape ${bt.fraudCaught}/${bt.fraudTotal} fraudes, ${(bt.falsePositiveRate * 100).toFixed(1)} % de faux positifs`,
      payload: { ruleId: rule.id, label: rule.label, definition: def, weight, backtest: bt, rationale: input.rationale } });
    return { rule: { ...rule, backtest: bt }, created: true };
  }

  async activate(id: string) {
    const r = await this.prisma.rule.findUnique({ where: { id } });
    if (!r) throw new NotFoundException('règle inconnue');
    if (!r.active) {
      await this.prisma.rule.update({ where: { id }, data: { active: true } });
      await this.events.emit({ type: 'RULE_ACTIVATED', actor: 'HUMAN', summary: `Règle ${id} activée par un humain : « ${r.label} »`, payload: { ruleId: id } });
    }
    // la carte de validation correspondante est close
    const pend = await this.prisma.pendingAction.findMany({ where: { name: 'activate_rule', status: 'PENDING' } });
    for (const p of pend.filter((p) => parse<any>(p.args, {}).ruleId === id)) {
      await this.prisma.pendingAction.update({ where: { id: p.id }, data: { status: 'APPROVED' } });
      await this.prisma.alert.update({ where: { id: p.alertId }, data: { status: 'RESOLVED' } });
    }
    return { ok: true };
  }
}
