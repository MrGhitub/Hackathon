import { BadRequestException, Body, Controller, Get, Param, Post } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { AlertsService } from './alerts.service';
import { ActionsService } from '../actions/actions.service';

@Controller('alerts')
export class AlertsController {
  constructor(private prisma: PrismaService, private alerts: AlertsService, private actions: ActionsService) {}

  @Get() list() { return this.alerts.list(); }

  /** Décision d'un ingénieur. Sans actionId, toutes les actions en attente de l'alerte sont décidées. */
  @Post(':id/approve') approve(@Param('id') id: string, @Body() b: { actionId?: string } = {}) { return this.decide(id, b?.actionId, true); }
  @Post(':id/reject') reject(@Param('id') id: string, @Body() b: { actionId?: string } = {}) { return this.decide(id, b?.actionId, false); }

  private async decide(alertId: string, actionId: string | undefined, approve: boolean) {
    await this.alerts.get(alertId);
    const pending = await this.prisma.pendingAction.findMany({ where: { alertId, status: 'PENDING', ...(actionId ? { id: actionId } : {}) } });
    if (!pending.length) throw new BadRequestException('aucune action en attente');
    for (const p of pending) await this.actions.decide(p.id, approve, 'HUMAN');
    return { ok: true, decided: pending.length };
  }

  /** Clôture manuelle par un ingénieur. */
  @Post(':id/resolve') async resolve(@Param('id') id: string) {
    await this.alerts.get(id);
    await this.prisma.alert.update({ where: { id }, data: { status: 'RESOLVED' } });
    return { ok: true };
  }
}
