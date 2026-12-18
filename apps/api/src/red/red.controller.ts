import { Body, Controller, Post } from '@nestjs/common';
import { RedService } from './red.service';

@Controller('red')
export class RedController {
  constructor(private red: RedService) {}
  @Post('run') run(@Body() b: { variant: 'BASE' | 'EVASION'; shield: boolean }) { return this.red.start(b.variant ?? 'BASE', b.shield ?? false); }
}
