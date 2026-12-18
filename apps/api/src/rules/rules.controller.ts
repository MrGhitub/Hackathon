import { Controller, Get, Param, Post } from '@nestjs/common';
import { RulesService } from './rules.service';

@Controller('rules')
export class RulesController {
  constructor(private readonly rules: RulesService) {}

  @Get()
  list() {
    return this.rules.list();
  }

  @Post(':id/activate')
  activate(@Param('id') id: string) {
    return this.rules.activate(id);
  }
}
