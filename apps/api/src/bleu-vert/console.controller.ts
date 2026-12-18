// Routes de la console Bleu/Vert et du téléphone de démo, toutes sous /bv pour ne jamais masquer une route de l'équipe.
import { BadRequestException, Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { RuntimeConfigService } from '../events/runtime-config.service';
import { GuardianService } from '../guardian/guardian.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedService } from '../red/red.service';
import { RulesService } from '../rules/rules.service';
import { ActionsService } from './actions.service';
import { BvAlertsService } from './bv-alerts.service';
import { BvMetricsService } from './bv-metrics.service';
import { CHOICES_BY_CATEGORY, DEMO } from './config';
import { describeRule } from './contract';
import { PolicyEngine } from './policy-engine.service';
import { ProtectionService } from './protection.service';
import { seedAll } from './seed-bleu-vert';
import { emit } from './util';
import { EventsService } from '../events/events.service';

@Controller('bv')
export class ConsoleController {
  constructor(private prisma: PrismaService, private config: RuntimeConfigService, private alerts: BvAlertsService, private actions: ActionsService,
    private metrics: BvMetricsService, private protection: ProtectionService, private engine: PolicyEngine, private guardian: GuardianService,
    private rules: RulesService, private red: RedService, private events: EventsService) {}

  @Get('health') health() {
    return { ok: true, simulation: true, backend: 'equipe (main) + module bleu-vert', shield: this.config.shieldEnabled, cooling: this.protection.cooling,
      llm: this.config.llmEnabled, level2DelaySec: DEMO.level2DelaySec };
  }

  @Get('metrics') getMetrics() { return this.metrics.get(); }

  /** Remise à zéro : données de l'équipe (seedDatabase) + politique, playbooks et historique Bleu/Vert. */
  @Post('reset') async reset(@Body() b: { history?: boolean } = {}) {
    await this.engine.idle();
    await this.protection.idle();
    await seedAll(this.prisma, { history: b?.history });
    this.config.reset();
    this.red.resetCounter();
    this.protection.cooling = DEMO.coolingDefault;
    await emit(this.events, { type: 'SCENARIO_ENDED', actor: 'SYSTEM', summary: 'Démo remise à zéro', payload: { reset: true } });
    return { ok: true };
  }

  @Post('cooling') cooling(@Body() b: { enabled: boolean }) { this.protection.cooling = !!b?.enabled; return { cooling: this.protection.cooling }; }

  // ---------------------------------------------------------------- alertes et décisions
  @Get('alerts') listAlerts() { return this.alerts.list(); }

  /** Décision d'un ingénieur. Sans actionId, toutes les actions en attente de l'alerte sont décidées. */
  @Post('alerts/:id/approve') approve(@Param('id') id: string, @Body() b: { actionId?: string } = {}) { return this.decide(id, b?.actionId, true); }
  @Post('alerts/:id/reject') reject(@Param('id') id: string, @Body() b: { actionId?: string } = {}) { return this.decide(id, b?.actionId, false); }

  private async decide(alertId: string, actionId: string | undefined, approve: boolean) {
    await this.alerts.get(alertId);
    const pending = await this.prisma.pendingAction.findMany({ where: { alertId, status: 'PENDING', ...(actionId ? { id: actionId } : {}) } });
    if (!pending.length) throw new BadRequestException('aucune action en attente');
    for (const p of pending) await this.actions.decide(p.id, approve, 'HUMAN');
    return { ok: true, decided: pending.length };
  }

  @Post('alerts/:id/resolve') async resolve(@Param('id') id: string) {
    await this.alerts.get(id);
    await this.prisma.alert.update({ where: { id }, data: { status: 'RESOLVED' } });
    return { ok: true };
  }

  // ---------------------------------------------------------------- journal et annulation
  @Get('actions') listActions(@Query('alertId') alertId?: string) { return this.actions.list(alertId); }
  @Post('actions/:id/rollback') rollback(@Param('id') id: string, @Body() b: { note?: string } = {}) { return this.actions.rollback(id, b?.note); }

  // ---------------------------------------------------------------- règles (celles de l'équipe, avec une phrase lisible)
  @Get('rules') async listRules() {
    const rows: any[] = await this.rules.list();
    return rows.map((r) => ({ ...r, readable: r.definition?.metric ? describeRule({ when: [], ...r.definition }) : r.label }));
  }

  // ---------------------------------------------------------------- téléphone : messages du Gardien
  @Get('notifications') async notifications(@Query('targetId') targetId?: string) {
    const rows = await this.prisma.notification.findMany({ where: targetId ? { targetId } : {}, orderBy: { createdAt: 'asc' } });
    return rows.map((n) => ({ ...n, kind: n.category, choices: CHOICES_BY_CATEGORY[n.category] ?? [] }));
  }

  @Post('guardian/customer/respond') async customerRespond(@Body() b: { notificationId: string; answer: string; testimony?: string }) {
    if (b.answer === 'CANCEL_SCAM' || b.answer === 'CONFIRM') return this.protection.resolveScamCheck(b.notificationId, b.answer);
    return this.guardian.respondCustomer(b.notificationId, b.answer as any, b.testimony);
  }

  @Post('guardian/field-agent/respond') fieldAgentRespond(@Body() b: { notificationId: string; answer: string }) {
    return this.guardian.respondFieldAgent(b.notificationId, b.answer as any);
  }

  // ---------------------------------------------------------------- téléphone : transfert protégé et réputation
  @Post('transfers') transfer(@Body() b: { fromCustomerId: string; toPhone: string; amount: number; callEndedMinutesAgo?: number | null }) {
    return this.protection.transfer(b);
  }

  @Get('beneficiaries/:phone') reputation(@Param('phone') phone: string) { return this.protection.reputation(phone); }
}
