import { Body, Controller, Post } from '@nestjs/common';
import { ScenarioVariant } from '@mokengeli/shared';
import { RedService } from './red.service';

@Controller('red')
export class RedController {
  constructor(private readonly red: RedService) {}

  @Post('run')
  run(@Body() body: { variant: ScenarioVariant; shield: boolean; stepDelayMs?: number }) {
    return this.red.runScenario({
      variant: body.variant ?? 'BASE',
      shield: !!body.shield,
      stepDelayMs: body.stepDelayMs,
    });
  }
}
