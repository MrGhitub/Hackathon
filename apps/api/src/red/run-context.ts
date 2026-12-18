import type { EventBus, RedCallContext, ScenarioName } from './ports';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export interface RunCtxOptions {
  runId: string;
  shield: boolean;
  stepDelayMs?: number;
  eventBus: EventBus;
  runSeq?: number;
}

/**
 * Contexte d'exécution d'un scénario de l'Agent Rouge.
 * Gère les événements de cycle de vie, le délai entre étapes et l'état partagé.
 */
export class RunCtx {
  public readonly runId: string;
  public readonly runSeq: number;
  public readonly ctx: RedCallContext;
  private readonly stepDelayMs: number;
  private readonly eventBus: EventBus;

  public victimId = '';
  public lastCardId = '';
  private lastOtp = '';

  constructor(options: RunCtxOptions) {
    this.runId = options.runId;
    this.runSeq = options.runSeq ?? 1;
    this.ctx = {
      shield: options.shield,
      runId: options.runId,
      isFraud: true,
    };
    this.stepDelayMs = options.stepDelayMs ?? 1500;
    this.eventBus = options.eventBus;
  }

  setInterceptedOtp(otp: string): void {
    this.lastOtp = otp;
  }

  interceptedOtp(): string {
    return this.lastOtp;
  }

  async start(scenario: ScenarioName): Promise<void> {
    await this.eventBus.emit({
      type: 'SCENARIO_STARTED',
      actor: 'RED',
      scenarioRunId: this.runId,
      summary: `Scénario ${scenario} démarré (bouclier ${this.ctx.shield ? 'ON' : 'OFF'})`,
      payload: {
        scenario,
        variant: scenario,
        shield: this.ctx.shield,
        runId: this.runId,
      },
    });
  }

  /**
   * Signale le début d'une phase du scénario (événement SCENARIO_PHASE, §6.1 v2).
   */
  async phase(
    label: string,
    extra: Record<string, unknown> = {},
  ): Promise<void> {
    await this.eventBus.emit({
      type: 'SCENARIO_PHASE',
      actor: 'RED',
      scenarioRunId: this.runId,
      summary: label,
      payload: { phase: label, title: label, ...extra },
    });
  }

  async step<T>(label: string, fn: () => Promise<T>, delayMs?: number): Promise<T> {
    const result = await fn();
    const wait = delayMs ?? this.stepDelayMs;
    if (wait > 0) {
      await sleep(wait);
    }
    return result;
  }

  async end(
    scenario: ScenarioName,
    extra: Record<string, unknown> = {},
  ): Promise<void> {
    await this.eventBus.emit({
      type: 'SCENARIO_ENDED',
      actor: 'RED',
      scenarioRunId: this.runId,
      summary: `Scénario ${scenario} terminé`,
      payload: { scenario, variant: scenario, ...extra },
    });
  }
}
