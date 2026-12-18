import { BadRequestException, Body, Controller, Post } from '@nestjs/common';
import { parseRunRedDto } from './red.controller.dto';
import { RedService } from './red.service';

@Controller('red')
export class RedController {
  constructor(private red: RedService) {}
  /** { variant: 'BASE' | 'EVASION', shield } (ou { scenario: 'A' | 'B' | 'A_VARIANT' | 'MONEY_LAUNDERING' }) : validation de l'équipe. */
  @Post('run') run(@Body() body: unknown) {
    let dto;
    try { dto = parseRunRedDto(body); } catch (e: any) { throw new BadRequestException(e.message); }
    return this.red.start(dto);
  }
}
