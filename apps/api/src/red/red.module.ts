import { Module } from '@nestjs/common';
import { BlueModule } from '../blue/blue.module';
import { IllicoModule } from '../illico/illico.module';
import { LlmModule } from '../llm/llm.module';
import { RiskModule } from '../risk/risk.module';
import { RedController } from './red.controller';
import { RedService } from './red.service';

@Module({
  imports: [IllicoModule, BlueModule, LlmModule, RiskModule],
  controllers: [RedController],
  providers: [RedService],
  exports: [RedService],
})
export class RedModule {}
