import { BadRequestException, Body, Controller, Post } from '@nestjs/common';
import { parseRunRedDto } from './red.controller.dto';
import type { RedRunResult } from './red.service';
import { RedService } from './red.service';

@Controller('red')
export class RedController {
  constructor(private readonly red: RedService) {}

  @Post('run')
  async run(@Body() body: unknown): Promise<RedRunResult> {
    try {
      const dto = parseRunRedDto(body);
      return await this.red.run(dto);
    } catch (err) {
      if (err instanceof BadRequestException) throw err;
      if (err instanceof Error && !/déjà en cours/.test(err.message)) {
        throw new BadRequestException(err.message);
      }
      throw err;
    }
  }
}
