import { Body, Controller, Get, Post } from '@nestjs/common';
import { ATTACK_LABELS, DEFENSE_ATTACKS } from './defense-scenarios';
import { RedDefenseService } from './defense.service';

/** POST /red/defense/run { attack, shield, stepDelayMs? } — attaques qui visent les défenses Bleu/Vert. */
@Controller('red/defense')
export class RedDefenseController {
  constructor(private readonly defense: RedDefenseService) {}
  @Get() list() { return DEFENSE_ATTACKS.map((id) => ({ id, label: ATTACK_LABELS[id] })); }
  @Post('run') run(@Body() body: unknown) { return this.defense.run(body); }
}
