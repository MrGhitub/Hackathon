import { Module } from '@nestjs/common';
import { AlertsModule } from './alerts/alerts.module';
import { BleuVertModule } from './bleu-vert/bleu-vert.module';
import { BlueModule } from './blue/blue.module';
import { DemoModule } from './demo/demo.module';
import { EventsModule } from './events/events.module';
import { GraphModule } from './graph/graph.module';
import { GuardianModule } from './guardian/guardian.module';
import { IllicoModule } from './illico/illico.module';
import { LlmModule } from './llm/llm.module';
import { MetricsModule } from './metrics/metrics.module';
import { PrismaModule } from './prisma/prisma.module';
import { RedModule } from './red/red.module';
import { RedDefenseModule } from './red/defense/defense.module';
import { RiskModule } from './risk/risk.module';
import { RulesModule } from './rules/rules.module';

@Module({
  imports: [
    PrismaModule,
    EventsModule,
    LlmModule,
    GraphModule,
    RiskModule,
    RulesModule,
    AlertsModule,
    GuardianModule,
    BlueModule,
    IllicoModule,
    RedModule,
    MetricsModule,
    DemoModule,
    // ajout Bleu/Vert : niveaux de gravité, protections du Gardien, console (routes /bv/*)
    BleuVertModule,
    // ajout : attaques Rouges qui visent les défenses Bleu/Vert (POST /red/defense/run)
    RedDefenseModule,
  ],
})
export class AppModule {}
