import { Module } from '@nestjs/common';
import { AlertsModule } from '../alerts/alerts.module';
import { GraphModule } from '../graph/graph.module';
import { GuardianModule } from '../guardian/guardian.module';
import { LlmModule } from '../llm/llm.module';
import { RiskModule } from '../risk/risk.module';
import { RulesModule } from '../rules/rules.module';
import { BlueToolsService } from './blue-tools.service';
import { BlueService } from './blue.service';

@Module({
  imports: [AlertsModule, GraphModule, GuardianModule, LlmModule, RiskModule, RulesModule],
  providers: [BlueToolsService, BlueService],
  exports: [BlueService],
})
export class BlueModule {}
