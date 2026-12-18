// Lance les attaques Rouges qui visent les défenses Bleu/Vert, sur le vrai backend (aucun mock).
import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { EventsService } from '../../events/events.service';
import { RuntimeConfigService } from '../../events/runtime-config.service';
import { IllicoService } from '../../illico/illico.service';
import { PrismaService } from '../../prisma/prisma.service';
import { PolicyEngine } from '../../bleu-vert/policy-engine.service';
import { ProtectionService } from '../../bleu-vert/protection.service';
import { createBackendEventBus, createBackendIllicoApi } from '../backend-adapter';
import { RunCtx } from '../run-context';
import {
  ATTACK_LABELS, DEFENSE_ATTACKS, coolingBypass, deviceFarm, muleReputation, socialEngineering,
  type AttackReport, type DefenseAttack, type GuardedTransferPort,
} from './defense-scenarios';

export interface DefenseRunResult {
  runId: string; attack: DefenseAttack; label: string; shield: boolean; cooling: boolean;
  attempts: AttackReport['attempts']; passedCount: number; passedAmount: number; stoppedCount: number; stoppedAmount: number;
  detections: string[];
}

@Injectable()
export class RedDefenseService {
  private running = false;
  private seq = 0;

  constructor(private prisma: PrismaService, private illico: IllicoService, private events: EventsService, private config: RuntimeConfigService,
    private protection: ProtectionService, private engine: PolicyEngine) {}

  async run(body: any): Promise<DefenseRunResult> {
    const attack = body?.attack as DefenseAttack;
    if (!DEFENSE_ATTACKS.includes(attack)) throw new BadRequestException(`attaque invalide (${DEFENSE_ATTACKS.join(' | ')})`);
    const shield = body?.shield ?? true;
    if (typeof shield !== 'boolean') throw new BadRequestException('shield doit être un booléen');
    const stepDelayMs = Number.isFinite(body?.stepDelayMs) && body.stepDelayMs >= 0 ? Number(body.stepDelayMs) : 600;
    if (this.running) throw new ConflictException('Une attaque est déjà en cours');
    this.running = true;
    const previousCooling = this.protection.cooling;
    // le plafond 24 h fait partie du bouclier pendant l'attaque qui le vise
    if (attack === 'COOLING_BYPASS') this.protection.cooling = shield;
    try {
      this.seq = (await this.prisma.event.count({ where: { type: 'SCENARIO_STARTED' } })) + 1;
      const runId = `run-${Date.now()}-d${this.seq}`;
      this.config.setShield(shield);
      this.config.markScenarioStart();
      const base = createBackendIllicoApi(this.illico, this.prisma);
      // l'adaptateur de l'équipe n'émet pas d'événement pour un dépôt : on l'ajoute ici pour que le téléphone le montre en direct
      const api = { ...base, cashin: async (input: { customerId: string; amount: number }, ctx: any) => {
        const r = await base.cashin(input, ctx);
        const c = await this.prisma.customer.findUnique({ where: { id: input.customerId }, select: { name: true } });
        await this.events.emit({ type: 'CASHIN_DONE' as any, actor: 'SYSTEM', summary: `Dépôt de ${input.amount} $ sur le compte de ${c?.name ?? input.customerId}`,
          payload: { txId: r.txId, customerId: input.customerId, amount: input.amount }, scenarioRunId: runId });
        return r;
      } } as typeof base;
      const run = new RunCtx({ runId, shield, stepDelayMs, eventBus: createBackendEventBus(this.events), runSeq: this.seq });
      const port: GuardedTransferPort = {
        transfer: (dto, ctx) => this.protection.transfer(dto, ctx) as any,
        answerScamCheck: (id, answer) => this.protection.resolveScamCheck(id, answer) as any,
      };
      const report: AttackReport = { attempts: [], detections: [] };
      await run.start(attack as any);
      if (attack === 'DEVICE_FARM') await deviceFarm(api, run, report);
      else if (attack === 'SOCIAL_ENGINEERING') await socialEngineering(api, port, run, report);
      else if (attack === 'COOLING_BYPASS') await coolingBypass(api, port, run, report);
      else await muleReputation(api, port, run, report);
      await this.protection.idle();
      await this.engine.idle();

      // ce que les défenses ont vu pendant l'attaque
      const evs = await this.prisma.event.findMany({ where: { scenarioRunId: runId, type: { in: ['DEVICE_FLAGGED', 'SCAM_CHECK_SENT', 'TRANSFER_CAPPED', 'TX_HELD'] } }, orderBy: { createdAt: 'asc' } });
      const devAlerts = attack === 'DEVICE_FARM' ? await this.prisma.event.findMany({ where: { type: 'ALERT_RAISED', payload: { contains: '"entityType":"DEVICE"' }, createdAt: { gte: new Date(Date.now() - 10 * 60_000) } } }) : [];
      report.detections = [...new Set([...evs.map((e) => e.summary), ...devAlerts.map((e) => e.summary)])].slice(0, 12);

      const passed = report.attempts.filter((a) => a.outcome === 'PASSED');
      const stopped = report.attempts.filter((a) => a.outcome === 'STOPPED');
      const result: DefenseRunResult = {
        runId, attack, label: ATTACK_LABELS[attack], shield, cooling: this.protection.cooling, attempts: report.attempts,
        passedCount: passed.length, passedAmount: passed.reduce((s, a) => s + a.amount, 0),
        stoppedCount: stopped.length, stoppedAmount: stopped.reduce((s, a) => s + a.amount, 0), detections: report.detections,
      };
      await run.end(attack as any, { passedAmount: result.passedAmount, stoppedAmount: result.stoppedAmount, detections: result.detections.length });
      return result;
    } finally {
      this.protection.cooling = previousCooling;
      this.running = false;
    }
  }
}
