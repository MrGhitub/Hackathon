import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { IllicoService } from './illico.service';

@Controller('illico')
export class IllicoController {
  constructor(private readonly illico: IllicoService) {}

  @Get('accounts')
  listAccounts() {
    return this.illico.listCustomers();
  }

  @Get('agents')
  listAgents() {
    return this.illico.listAgents();
  }

  @Post('accounts')
  createAccount(
    @Body() body: { name: string; phone: string; deviceId: string; backdateHours?: number; role?: string },
  ) {
    return this.illico.createAccount(body);
  }

  @Post('device/rebind')
  rebindDevice(
    @Body() body: { customerId: string; deviceId: string; backdateHours?: number; markRole?: string },
  ) {
    return this.illico.rebindDevice(body);
  }

  @Post('transfers')
  transfer(@Body() body: { fromCustomerId?: string; from?: string; toPhone: string; amount: number }) {
    return this.illico.transfer(body);
  }

  @Post('agents/:code/cashout')
  cashout(@Param('code') code: string, @Body() body: { customerId: string; amount: number }) {
    return this.illico.cashout(code, body);
  }
}
