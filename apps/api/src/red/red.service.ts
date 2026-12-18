import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { BlueService } from '../blue/blue.service';
import { EventsService } from '../events/events.service';
import { RuntimeConfigService } from '../events/runtime-config.service';
import { IllicoService } from '../illico/illico.service';
import { LlmService } from '../llm/llm.service';
import { PrismaService } from '../prisma/prisma.service';
import { FeaturesService } from '../risk/features.service';
import {
  createBackendEventBus,
  createBackendFraudLearningPort,
  createBackendIllicoApi,
  createBackendLlmClient,
} from './backend-adapter';
import {
  AVAILABLE_METRICS,
  type IllicoApi,
  type LlmClient,
  type ProposedRule,
  type RedVariant,
  type ScenarioName,
  type FraudLearningPort,
} from './ports';
import { RunCtx } from './run-context';
import {
  VICTIM_PHONE,
  muleNetworkBase,
  muleNetworkEvasion,
  runAVariant,
  scenarioA,
  scenarioB,
  scenarioMoneyLaundering,
} from './scenarios';
import { generateAVariant, generateEvasionVariant } from './variant-generator';

export interface RunRedDto {
  /** v2 : BASE | EVASION (endpoint figé POST /red/run { variant, shield }). */
  variant?: RedVariant;
  /** v1 / compatibilité : A | B | A_VARIANT | MONEY_LAUNDERING (ou BASE/EVASION). */
  scenario?: ScenarioName;
  shield: boolean;
  stepDelayMs?: number;
}

export interface RedRunResult {
  runId: string;
  scenario: ScenarioName;
  variant?: RedVariant;
  shield: boolean;
  variantSource?: 'LLM' | 'FALLBACK';
  fallbackReason?: string;
  passedFraudsCount: number;
  passedFraudsAmount: number;
  proposedRuleId?: string;
  proposedRule?: ProposedRule;
  // Compatibilité avec le contrat backend v2 initial.
  completedCashouts: number;
  stoppedCashouts: number;
  missedAmount: number;
  stoppedAmount: number;
}

const VALID_VARIANTS = new Set<RedVariant>(['BASE', 'EVASION']);
const VALID_SCENARIOS = new Set<ScenarioName>([
  'BASE',
  'EVASION',
  'A',
  'B',
  'A_VARIANT',
  'MONEY_LAUNDERING',
]);

/**
 * Agent Rouge NestJS : orchestre les scénarios v2 (BASE / EVASION) et legacy
 * en appelant directement les services réels du backend (IllicoService,
 * EventsService, BlueService, LlmService, Risk/Features, Prisma).
 */
@Injectable()
export class RedService {
  private readonly logger = new Logger(RedService.name);
  private running = false;
  private runCounter = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly illico: IllicoService,
    private readonly events: EventsService,
    private readonly config: RuntimeConfigService,
    private readonly blue: BlueService,
    private readonly llm: LlmService,
    private readonly features: FeaturesService,
  ) {}

  resetCounter(): void {
    this.runCounter = 0;
  }

  private getLlmTimeoutMs(): number {
    const parsed = Number(process.env.LLM_TIMEOUT_MS ?? 8000);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 8000;
  }

  async run(dto: RunRedDto): Promise<RedRunResult> {
    const scenario: ScenarioName | undefined = dto.variant ?? dto.scenario;
    if (!scenario) {
      throw new Error('Champ variant ou scenario requis');
    }
    if (
      !VALID_VARIANTS.has(scenario as RedVariant) &&
      !VALID_SCENARIOS.has(scenario)
    ) {
      throw new Error(`Scénario inconnu: ${String(scenario)}`);
    }
    if (this.running) {
      throw new ConflictException('Un scénario est déjà en cours');
    }

    this.running = true;
    this.runCounter += 1;
    const runSeq = this.runCounter;
    const runId = `run-${Date.now()}-${runSeq}`;
    const stepDelayMs = dto.stepDelayMs ?? 1500;

    // Le bouclier pilote directement le comportement du backend réel.
    this.config.setShield(dto.shield);
    this.config.markScenarioStart();

    const api: IllicoApi = createBackendIllicoApi(this.illico, this.prisma);
    const eventBus = createBackendEventBus(this.events);
    const learning: FraudLearningPort = createBackendFraudLearningPort({
      prisma: this.prisma,
      features: this.features,
      blue: this.blue,
    });
    const llmClient: LlmClient = createBackendLlmClient(this.llm);
    const llmEnabled = this.llm.isEnabled();
    const llmTimeoutMs = this.getLlmTimeoutMs();

    const run = new RunCtx({
      runId,
      shield: dto.shield,
      stepDelayMs,
      eventBus,
      runSeq,
    });

    let variantSource: 'LLM' | 'FALLBACK' | undefined;
    let fallbackReason: string | undefined;

    try {
      const activeRules = await this.prisma.rule.findMany({
        where: { active: true },
        orderBy: { id: 'asc' },
      });
      const activeRulesSummary = activeRules
        .map((r) => `${r.id}: ${r.label}`)
        .join('; ');
      const agents = await this.prisma.fieldAgent.findMany({
        select: { code: true },
      });
      const availableAgents = agents.map((a) => a.code);

      await run.start(scenario);

      if (scenario === 'BASE') {
        await muleNetworkBase(api, run);
      } else if (scenario === 'EVASION') {
        const generated = await generateEvasionVariant({
          llmEnabled,
          llm: llmClient,
          timeoutMs: llmTimeoutMs,
          activeRulesSummary,
          availableAgents,
        });
        variantSource = generated.source;
        fallbackReason = generated.fallbackReason;
        await muleNetworkEvasion(api, run, generated.variant);
      } else if (scenario === 'A') {
        await scenarioA(api, run);
      } else if (scenario === 'B') {
        await scenarioB(api, run);
      } else if (scenario === 'MONEY_LAUNDERING') {
        await scenarioMoneyLaundering(api, run);
      } else if (scenario === 'A_VARIANT') {
        const victimId = await api.getVictimId(VICTIM_PHONE);
        const balance = await api.getCustomerBalance(victimId);
        const generated = await generateAVariant({
          balance,
          llmEnabled,
          llm: llmClient,
          timeoutMs: llmTimeoutMs,
          activeRulesSummary,
          fallbackDelaySeconds: stepDelayMs / 1000,
        });
        variantSource = generated.source;
        fallbackReason = generated.fallbackReason;
        await runAVariant(api, run, generated.variant);
      } else {
        throw new Error(`Scénario inconnu: ${String(scenario)}`);
      }

      const cashouts = await this.prisma.transaction.findMany({
        where: { scenarioRunId: runId, type: 'CASHOUT' },
      });
      const completedCashouts = cashouts.filter(
        (c) => c.status === 'COMPLETED',
      );
      const stoppedCashouts = cashouts.filter(
        (c) => c.status === 'HELD' || c.status === 'BLOCKED',
      );
      const missedAmount = completedCashouts.reduce((s, c) => s + c.amount, 0);
      const stoppedAmount = stoppedCashouts.reduce((s, c) => s + c.amount, 0);

      await run.end(scenario, {
        ...(variantSource ? { variantSource } : {}),
        completedCashouts: completedCashouts.length,
        stoppedCashouts: stoppedCashouts.length,
        missedAmount,
        stoppedAmount,
      });

      // Boucle d'apprentissage post-scénario (§12) :
      // vérité terrain (isFraud) vs transactions COMPLETED -> Agent Bleu.
      let passedFraudsCount = 0;
      let passedFraudsAmount = 0;
      let proposedRuleId: string | undefined;
      let proposedRule: ProposedRule | undefined;

      const allPassed = await learning.getPassedFrauds(runId);
      // En v2 seuls les retraits sont évalués par le RiskEngine : ce sont les
      // transactions frauduleuses réellement « passées » (cash sorti).
      const passedFrauds =
        scenario === 'BASE' || scenario === 'EVASION'
          ? allPassed.filter((tx) => tx.type === 'CASHOUT')
          : allPassed;

      passedFraudsCount = passedFrauds.length;
      passedFraudsAmount = passedFrauds.reduce((sum, tx) => sum + tx.amount, 0);

      if (passedFrauds.length > 0) {
        const res = await learning.notifyBlueAgent({
          runId,
          passedFrauds,
          availableMetrics: AVAILABLE_METRICS,
        });
        proposedRuleId = res.proposedRuleId;
        proposedRule = res.proposedRule;
      }

      return {
        runId,
        scenario,
        ...(VALID_VARIANTS.has(scenario as RedVariant)
          ? { variant: scenario as RedVariant }
          : {}),
        shield: dto.shield,
        variantSource,
        fallbackReason,
        passedFraudsCount,
        passedFraudsAmount,
        proposedRuleId,
        proposedRule,
        completedCashouts: completedCashouts.length,
        stoppedCashouts: stoppedCashouts.length,
        missedAmount,
        stoppedAmount,
      };
    } catch (err) {
      this.logger.error(
        `Red scenario ${scenario} failed: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      throw err;
    } finally {
      this.running = false;
    }
  }
}
