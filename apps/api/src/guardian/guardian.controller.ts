import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { GuardianService } from './guardian.service';

@Controller('guardian')
export class GuardianController {
  constructor(private g: GuardianService) {}

  @Get('notifications')
  list(@Query('target') target?: string, @Query('targetId') targetId?: string) { return this.g.list(target, targetId); }

  @Post('field-agent/respond')
  fieldAgent(@Body() b: { notificationId: string; answer: 'REFUSED' | 'PAID_ANYWAY' }) { return this.g.fieldAgentRespond(b.notificationId, b.answer); }

  @Post('customer/respond')
  customer(@Body() b: { notificationId: string; answer: 'SCAMMED' | 'LEGIT' | 'LENT' | 'NOT_RECOGNIZED' | 'CANCEL_SCAM' | 'CONFIRM' }) { return this.g.customerRespond(b.notificationId, b.answer); }
}
