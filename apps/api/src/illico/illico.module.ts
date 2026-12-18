import { Module } from '@nestjs/common';
import { AlertsModule } from '../alerts/alerts.module';
import { BlueModule } from '../blue/blue.module';
import { GraphModule } from '../graph/graph.module';
import { GuardianModule } from '../guardian/guardian.module';
import { LlmModule } from '../llm/llm.module';
import { RiskModule } from '../risk/risk.module';
import { IllicoController } from './illico.controller';
import { IllicoService } from './illico.service';

@Module({
  imports: [RiskModule, GraphModule, GuardianModule, AlertsModule, BlueModule, LlmModule],
  controllers: [IllicoController],
  providers: [IllicoService],
  exports: [IllicoService],
})
export class IllicoModule {}
