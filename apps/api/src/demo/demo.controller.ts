import { Body, Controller, Get, Post } from '@nestjs/common';
import { DemoService } from './demo.service';

@Controller('demo')
export class DemoController {
  constructor(private readonly demo: DemoService) {}

  @Post('reset')
  reset() {
    return this.demo.reset();
  }

  @Get('config')
  getConfig() {
    return this.demo.getConfig();
  }

  @Post('shield')
  setShield(@Body() body: { enabled: boolean }) {
    return this.demo.setShield(!!body.enabled);
  }

  @Post('llm')
  setLlm(@Body() body: { enabled: boolean }) {
    return this.demo.setLlm(!!body.enabled);
  }
}
