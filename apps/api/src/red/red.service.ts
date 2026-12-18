import {
  AVAILABLE_METRICS,
  type EventBus,
  type FraudLearningPort,
  type IllicoApi,
  type LlmClient,
  type RedVariant,
  type ScenarioName,
} from './ports.ts';
import { RunCtx } from './run-context.ts';
import {
  VICTIM_PHONE,
  muleNetworkBase,
  muleNetworkEvasion,
  runAVariant,
  scenarioA,
  scenarioB,
  scenarioMoneyLaundering,
} from './scenarios.ts';
import {
  generateAVariant,
  generateEvasionVariant,
} from './variant-generator.ts';

export interface RunRedDto {
  /** v2 : BASE | EVASION (endpoint figé POST /red/run { variant, shield }). */
  variant?: RedVariant;
  /** v1 / compatibilité : A | B | A_VARIANT | MONEY_LAUNDERING (ou BASE/EVASION). */
  scenario?: ScenarioName;
  shield: boolean;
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
}

export interface RedServiceConfig {
  api: IllicoApi;
  eventBus: EventBus;
  learning?: FraudLearningPort;
  llm?: LlmClient;
  llmEnabled?: boolean;
  llmTimeoutMs?: number;
  stepDelayMs?: number;
  activeRulesSummary?: string;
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
 * Orchestrateur principal de l'Agent Rouge (compatible NestJS et exécution autonome).
 * - v2 : POST /red/run { variant: 'BASE' | 'EVASION', shield }
 * - compatibilité v1 : { scenario: 'A' | 'B' | 'A_VARIANT' | 'MONEY_LAUNDERING', shield }
 */
export class RedService {
  private readonly api: IllicoApi;
  private readonly eventBus: EventBus;
  private readonly learning?: FraudLearningPort;
  private readonly llm?: LlmClient;
  private readonly llmTimeoutMs: number;
  private readonly stepDelayMs: number;

  public shieldEnabled = true;
  public llmEnabled: boolean;
  public activeRulesSummary?: string;
  private runSeq = 1;

  constructor(config: RedServiceConfig) {
    this.api = config.api;
    this.eventBus = config.eventBus;
    this.learning = config.learning;
    this.llm = config.llm;
    this.llmEnabled = config.llmEnabled ?? true;
    this.llmTimeoutMs = config.llmTimeoutMs ?? 8000;
    this.stepDelayMs = config.stepDelayMs ?? 1500;
    this.activeRulesSummary = config.activeRulesSummary;
  }

  setLlmEnabled(enabled: boolean): void {
    this.llmEnabled = enabled;
  }

  setActiveRulesSummary(summary: string): void {
    this.activeRulesSummary = summary;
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

    this.shieldEnabled = dto.shield;
    const runId = `run-${this.runSeq++}`;
    const run = new RunCtx({
      runId,
      shield: dto.shield,
      stepDelayMs: this.stepDelayMs,
      eventBus: this.eventBus,
    });

    let variantSource: 'LLM' | 'FALLBACK' | undefined;
    let fallbackReason: string | undefined;

    await run.start(scenario);

    if (scenario === 'BASE') {
      await muleNetworkBase(this.api, run);
    } else if (scenario === 'EVASION') {
      const generated = await generateEvasionVariant({
        llmEnabled: this.llmEnabled,
        llm: this.llm,
        timeoutMs: this.llmTimeoutMs,
        activeRulesSummary: this.activeRulesSummary,
      });
      variantSource = generated.source;
      fallbackReason = generated.fallbackReason;
      await muleNetworkEvasion(this.api, run, generated.variant);
    } else if (scenario === 'A') {
      await scenarioA(this.api, run);
    } else if (scenario === 'B') {
      await scenarioB(this.api, run);
    } else if (scenario === 'MONEY_LAUNDERING') {
      await scenarioMoneyLaundering(this.api, run);
    } else if (scenario === 'A_VARIANT') {
      const victimId = await this.api.getVictimId(VICTIM_PHONE);
      const balance = await this.api.getCustomerBalance(victimId);
      const generated = await generateAVariant({
        balance,
        llmEnabled: this.llmEnabled,
        llm: this.llm,
        timeoutMs: this.llmTimeoutMs,
        fallbackDelaySeconds: this.stepDelayMs / 1000,
      });
      variantSource = generated.source;
      fallbackReason = generated.fallbackReason;
      await runAVariant(this.api, run, generated.variant);
    } else {
      throw new Error(`Scénario inconnu: ${String(scenario)}`);
    }

    await run.end(scenario, {
      ...(variantSource ? { variantSource } : {}),
    });

    // Boucle d'apprentissage post-scénario (§12) :
    // vérité terrain (isFraud) vs transactions COMPLETED -> agent Bleu.
    let passedFraudsCount = 0;
    let passedFraudsAmount = 0;
    let proposedRuleId: string | undefined;
    if (this.learning) {
      const allPassed = await this.learning.getPassedFrauds(runId);
      // En v2 seuls les retraits sont évalués par le RiskEngine : ce sont les
      // transactions frauduleuses réellement « passées » (cash sorti).
      const passedFrauds =
        scenario === 'BASE' || scenario === 'EVASION'
          ? allPassed.filter((tx) => tx.type === 'CASHOUT')
          : allPassed;
      passedFraudsCount = passedFrauds.length;
      passedFraudsAmount = passedFrauds.reduce((sum, tx) => sum + tx.amount, 0);
      if (passedFrauds.length > 0) {
        const res = await this.learning.notifyBlueAgent({
          runId,
          passedFrauds,
          availableMetrics: AVAILABLE_METRICS,
        });
        proposedRuleId = res.proposedRuleId;
      }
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
    };
  }
}
