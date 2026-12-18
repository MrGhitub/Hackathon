import { Body, Controller, Get, Post } from '@nestjs/common';
import { CustomerAnswer, FieldAgentAnswer } from '@mokengeli/shared';
import { GuardianService } from './guardian.service';

@Controller('guardian')
export class GuardianController {
  constructor(private readonly guardian: GuardianService) {}

  @Get('notifications')
  listNotifications() {
    return this.guardian.listNotifications();
  }

  @Post('field-agent/respond')
  respondFieldAgent(@Body() body: { notificationId: string; answer: FieldAgentAnswer }) {
    return this.guardian.respondFieldAgent(body.notificationId, body.answer);
  }

  @Post('customer/respond')
  respondCustomer(@Body() body: { notificationId: string; answer: CustomerAnswer; testimony?: string }) {
    return this.guardian.respondCustomer(body.notificationId, body.answer, body.testimony);
  }
}
