import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { IllicoService } from './illico.service';

@Controller('illico')
export class IllicoController {
  constructor(private illico: IllicoService) {}
  @Post('accounts') create(@Body() b: { name: string; phone: string; deviceId: string }) { return this.illico.createAccount(b); }
  @Post('device/rebind') rebind(@Body() b: { customerId: string; deviceId: string }) { return this.illico.rebind(b); }
  @Post('transfers') transfer(@Body() b: { fromCustomerId: string; toPhone: string; amount: number; callEndedMinutesAgo?: number | null }) { return this.illico.transfer(b); }
  @Get('beneficiaries/:phone') reputation(@Param('phone') phone: string) { return this.illico.reputation(phone); }
  @Post('agents/:code/cashout') cashout(@Param('code') code: string, @Body() b: { customerId: string; amount: number }) { return this.illico.cashout(code, b); }
  @Get('agents') agents() { return this.illico.agents(); }
}
