import { Module } from '@nestjs/common';
import { PrismaService } from './prisma.service';
import { EventsService } from './events/events.service';
import { EventsController } from './events/events.controller';
import { RiskService } from './risk/risk.service';
import { GraphService } from './graph/graph.service';
import { GraphController } from './graph/graph.controller';
import { AlertsService } from './alerts/alerts.service';
import { AlertsController } from './alerts/alerts.controller';
import { GuardianService } from './guardian/guardian.service';
import { GuardianController } from './guardian/guardian.controller';
import { RulesService } from './rules/rules.service';
import { RulesController } from './rules/rules.controller';
import { LlmService } from './llm/llm.service';
import { ToolsService } from './blue/tools.service';
import { BlueService } from './blue/blue.service';
import { ShieldService } from './illico/shield.service';
import { IllicoService } from './illico/illico.service';
import { IllicoController } from './illico/illico.controller';
import { RedService } from './red/red.service';
import { RedController } from './red/red.controller';
import { MetricsService } from './metrics/metrics.service';
import { DemoController } from './demo/demo.controller';
import { ActionsService } from './actions/actions.service';
import { ActionsController } from './actions/actions.controller';
import { PlaybooksService } from './policy/playbooks.service';
import { PolicyService } from './policy/policy.service';
import { PolicyController } from './policy/policy.controller';
import { PolicyEngine } from './blue/policy-engine.service';
import { ProfilesController, ProfilesService } from './profiles/profiles.service';
import { AuthController, AuthService } from './auth/auth';
import { ReportController, ReportService } from './reports/report.service';
import { CopilotController, CopilotService } from './copilot/copilot.service';

@Module({
  controllers: [EventsController, GraphController, AlertsController, GuardianController, RulesController, IllicoController, RedController, DemoController,
    ActionsController, PolicyController, ProfilesController, AuthController, ReportController, CopilotController],
  providers: [PrismaService, EventsService, RiskService, GraphService, AlertsService, GuardianService, RulesService, LlmService, ToolsService, BlueService,
    ShieldService, IllicoService, RedService, MetricsService, ActionsService, PlaybooksService, PolicyService, PolicyEngine, ProfilesService, AuthService, ReportService, CopilotService],
})
export class AppModule {}
