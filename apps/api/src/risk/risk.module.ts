import { Module } from '@nestjs/common';
import { GraphModule } from '../graph/graph.module';
import { FeaturesService } from './features.service';
import { RiskService } from './risk.service';

@Module({
  imports: [GraphModule],
  providers: [FeaturesService, RiskService],
  exports: [FeaturesService, RiskService],
})
export class RiskModule {}
