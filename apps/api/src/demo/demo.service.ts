import { Injectable } from '@nestjs/common';
import { seedDatabase } from '../../prisma/seed-data';
import { RuntimeConfigService } from '../events/runtime-config.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedService } from '../red/red.service';

@Injectable()
export class DemoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: RuntimeConfigService,
    private readonly red: RedService,
  ) {}

  async reset() {
    await seedDatabase(this.prisma);
    this.config.reset();
    this.red.resetCounter();
    return {
      status: 'RESET',
      shieldEnabled: this.config.shieldEnabled,
      llmEnabled: this.config.llmEnabled,
    };
  }

  setShield(enabled: boolean) {
    return { shieldEnabled: this.config.setShield(enabled) };
  }

  setLlm(enabled: boolean) {
    return { llmEnabled: this.config.setLlm(enabled) };
  }

  getConfig() {
    return {
      shieldEnabled: this.config.shieldEnabled,
      llmEnabled: this.config.llmEnabled,
    };
  }
}
