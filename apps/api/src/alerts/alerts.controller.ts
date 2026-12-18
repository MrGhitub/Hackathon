import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { AlertsService } from './alerts.service';

@Controller('alerts')
export class AlertsController {
  constructor(private readonly alerts: AlertsService) {}

  @Get()
  list() {
    return this.alerts.list();
  }

  @Post(':id/approve')
  approve(@Param('id') id: string, @Body() body?: { actionId?: string }) {
    return this.alerts.approve(id, body?.actionId);
  }

  @Post(':id/reject')
  reject(@Param('id') id: string, @Body() body?: { actionId?: string }) {
    return this.alerts.reject(id, body?.actionId);
  }
}
