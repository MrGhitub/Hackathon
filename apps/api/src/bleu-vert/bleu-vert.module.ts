// Module Bleu/Vert : tout ce que l'équipe Bleu + Vert (Gardien) ajoute au backend de main, sans modifier ses services.
// Il écoute le flux d'événements de l'équipe (EventsService) et ajoute ses propres routes sous /bv.
import { Injectable, Logger, Module, OnModuleInit } from '@nestjs/common';
import { GraphModule } from '../graph/graph.module';
import { GuardianModule } from '../guardian/guardian.module';
import { IllicoModule } from '../illico/illico.module';
import { LlmModule } from '../llm/llm.module';
import { MetricsModule } from '../metrics/metrics.module';
import { PrismaService } from '../prisma/prisma.service';
import { RedModule } from '../red/red.module';
import { RulesModule } from '../rules/rules.module';
import { ActionsService } from './actions.service';
import { AuthController, AuthService } from './auth';
import { BvAlertsService } from './bv-alerts.service';
import { BvMetricsService } from './bv-metrics.service';
import { ConsoleController } from './console.controller';
import { CopilotController, CopilotService } from './copilot.service';
import { PlaybooksService } from './playbooks.service';
import { PolicyController } from './policy.controller';
import { PolicyEngine } from './policy-engine.service';
import { PolicyService } from './policy.service';
import { ProfilesController, ProfilesService } from './profiles.service';
import { ProtectionService } from './protection.service';
import { ReportController, ReportService } from './report.service';
import { seedAll, seedBleuVert } from './seed-bleu-vert';
import { SnapshotService } from './snapshot.service';

/** Au démarrage : base vide → données de l'équipe + historique ; base de l'équipe sans nos tables → politique et historique. */
@Injectable()
export class BvSeedService implements OnModuleInit {
  private log = new Logger('Bleu/Vert');
  constructor(private prisma: PrismaService) {}
  async onModuleInit() {
    if (process.env.BV_AUTOSEED === 'false') return;
    try {
      if ((await this.prisma.customer.count()) === 0) {
        await seedAll(this.prisma);
        this.log.log('Base vide : données de démonstration chargées (équipe + historique Bleu/Vert)');
      } else if ((await this.prisma.playbook.count()) === 0) {
        await seedBleuVert(this.prisma);
        this.log.log('Politique par défaut et historique Bleu/Vert ajoutés');
      }
    } catch (e: any) {
      this.log.warn(`Chargement automatique impossible (${e.message}). Lancez « npm run prisma:push » puis redémarrez.`);
    }
  }
}

@Module({
  imports: [GraphModule, GuardianModule, IllicoModule, LlmModule, MetricsModule, RedModule, RulesModule],
  controllers: [ConsoleController, PolicyController, ProfilesController, CopilotController, ReportController, AuthController],
  providers: [BvSeedService, SnapshotService, BvAlertsService, ActionsService, PlaybooksService, PolicyService, PolicyEngine, ProtectionService,
    BvMetricsService, ProfilesService, CopilotService, ReportService, AuthService],
  exports: [ProtectionService, PolicyEngine, SnapshotService],
})
export class BleuVertModule {}
