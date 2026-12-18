import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ActionsService } from './actions.service';

@Controller('actions')
export class ActionsController {
  constructor(private actions: ActionsService) {}

  /** Journal de toutes les actions exécutées (IA et ingénieurs). */
  @Get() list(@Query('alertId') alertId?: string) { return this.actions.list(alertId); }

  /** Annuler une action de l'IA (gel, suspension, mise en attente, alerte agent, règle activée). */
  @Post(':id/rollback') rollback(@Param('id') id: string, @Body() b: { note?: string } = {}) { return this.actions.rollback(id, b?.note); }
}
