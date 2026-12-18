import { Body, Controller, Get, Post } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { ShieldService } from '../illico/shield.service';
import { LlmService } from '../llm/llm.service';
import { RedService } from '../red/red.service';
import { BlueService } from '../blue/blue.service';
import { MetricsService } from '../metrics/metrics.service';
import { EventsService } from '../events/events.service';
import { seed } from '../seed';
import { DEMO } from '../demo.config';

@Controller()
export class DemoController {
  constructor(private prisma: PrismaService, private shield: ShieldService, private llm: LlmService, private red: RedService,
    private blue: BlueService, private metrics: MetricsService, private events: EventsService) {}

  @Get('health') health() { return { ok: true, simulation: true, shield: this.shield.enabled, cooling: this.shield.cooling, llm: this.llm.info(), scenario: this.red.running }; }
  @Get('metrics') getMetrics() { return this.metrics.get(); }

  @Post('demo/reset')
  async reset() {
    this.red.cancel();
    await this.blue.idle();
    await seed(this.prisma);
    this.shield.enabled = false;
    this.shield.cooling = DEMO.coolingDefault;
    await this.events.emit({ type: 'SCENARIO_ENDED', actor: 'SYSTEM', summary: 'Démo remise à zéro', payload: { reset: true } });
    return { ok: true };
  }

  @Post('demo/shield') setShield(@Body() b: { enabled: boolean }) { this.shield.enabled = !!b.enabled; return { shield: this.shield.enabled }; }
  @Post('demo/cooling') setCooling(@Body() b: { enabled: boolean }) { this.shield.cooling = !!b.enabled; return { cooling: this.shield.cooling }; }
  @Post('demo/llm') setLlm(@Body() b: { enabled: boolean }) { return this.llm.setEnabled(!!b.enabled) === !!b.enabled ? this.llm.info() : { ...this.llm.info(), warning: 'LLM non configuré (clé absente)' }; }
}
