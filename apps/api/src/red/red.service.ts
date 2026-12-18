import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { ScenarioVariant } from '@mokengeli/shared';
import { BlueService } from '../blue/blue.service';
import { EventsService } from '../events/events.service';
import { RuntimeConfigService } from '../events/runtime-config.service';
import { IllicoService } from '../illico/illico.service';
import { LlmService } from '../llm/llm.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  createIllicoApi,
  EvasionPlan,
  muleNetworkBase,
  muleNetworkEvasion,
  ScenarioRunner,
} from './scenarios';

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
  ) {}

  resetCounter() {
    this.runCounter = 0;
  }

  async runScenario(params: { variant: ScenarioVariant; shield: boolean; stepDelayMs?: number }) {
    if (this.running) {
      throw new ConflictException('Un scénario est déjà en cours');
    }

    this.running = true;
    this.runCounter += 1;
    const runSeq = this.runCounter;
    const runId = `run-${Date.now()}-${runSeq}`;
    const stepDelayMs = params.stepDelayMs ?? 1500;

    this.config.setShield(params.shield);
    this.config.markScenarioStart();

    const api = createIllicoApi(this.illico, this.prisma, { isFraud: true, runId });

    const sleep = (ms: number) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());

    const runner: ScenarioRunner = {
      runId,
      phase: async (title: string) => {
        await this.events.emit({
          type: 'SCENARIO_PHASE',
          actor: 'RED',
          summary: title,
          payload: { variant: params.variant, title },
          scenarioRunId: runId,
        });
      },
      step: async <T>(label: string, fn: () => Promise<T>): Promise<T> => {
        const result = await fn();
        await sleep(stepDelayMs);
        return result;
      },
    };

    try {
      await this.events.emit({
        type: 'SCENARIO_STARTED',
        actor: 'RED',
        summary: `Scénario ${params.variant} lancé (Bouclier ${params.shield ? 'ON' : 'OFF'})`,
        payload: { variant: params.variant, shield: params.shield, runId },
        scenarioRunId: runId,
      });

      if (params.variant === 'BASE') {
        await muleNetworkBase(api, this.prisma, runner, runSeq);
      } else {
        const plan = await this.buildEvasionPlan();
        await muleNetworkEvasion(api, this.prisma, runner, runSeq, plan);
      }

      const cashouts = await this.prisma.transaction.findMany({
        where: { scenarioRunId: runId, type: 'CASHOUT' },
      });
      const completed = cashouts.filter((c) => c.status === 'COMPLETED');
      const heldOrBlocked = cashouts.filter((c) => c.status === 'HELD' || c.status === 'BLOCKED');
      const missedAmount = completed.reduce((s, c) => s + c.amount, 0);
      const stoppedAmount = heldOrBlocked.reduce((s, c) => s + c.amount, 0);

      await this.events.emit({
        type: 'SCENARIO_ENDED',
        actor: 'RED',
        summary:
          completed.length > 0
            ? `${params.variant} terminé : ${missedAmount} $ sont passés (${completed.length}/${cashouts.length} retraits)`
            : `${params.variant} bloqué : ${stoppedAmount} $ sauvés (${heldOrBlocked.length}/${cashouts.length} retraits stoppés)`,
        payload: {
          runId,
          variant: params.variant,
          shield: params.shield,
          completedCount: completed.length,
          stoppedCount: heldOrBlocked.length,
          missedAmount,
          stoppedAmount,
        },
        scenarioRunId: runId,
      });

      // Step 7 learning loop: if shield is ON and EVASION frauds slipped through before any learned rule is active, Blue proposes a new rule!
      let proposedRule: any = null;
      const hasActiveLearnedRule =
        (await this.prisma.rule.count({ where: { source: 'LEARNED', active: true } })) > 0;
      if (params.variant === 'EVASION' && params.shield && completed.length > 0 && !hasActiveLearnedRule) {
        proposedRule = await this.blue.learnFromMissedFrauds(completed.map((c) => c.id));
      }

      return {
        runId,
        variant: params.variant,
        shield: params.shield,
        completedCashouts: completed.length,
        stoppedCashouts: heldOrBlocked.length,
        missedAmount,
        stoppedAmount,
        proposedRule,
      };
    } finally {
      this.running = false;
    }
  }

  private async buildEvasionPlan(): Promise<EvasionPlan> {
    const defaultPlan: EvasionPlan = {
      agents: ['AG-007', 'AG-008', 'AG-009'],
      withdrawRatio: 0.85,
      senderPerMule: 1,
    };

    if (!this.llm.isEnabled()) return defaultPlan;

    try {
      const activeRules = await this.prisma.rule.findMany({ where: { active: true } });
      const existingAgents = await this.prisma.fieldAgent.findMany({ where: { status: 'ACTIVE' } });
      const validCodes = new Set(existingAgents.map((a) => a.code));

      const proposal = await this.llm.tryJsonPrompt<EvasionPlan>(
        `Tu es l'agent Rouge (simulation). Propose un plan d'évasion JSON pour contourner les règles actives : { "agents": ["AG-007", "AG-008", "AG-009"], "withdrawRatio": 0.85, "senderPerMule": 1 }.`,
        `Règles actives : ${JSON.stringify(activeRules.map((r) => ({ id: r.id, label: r.label })))}. Agents disponibles : ${[...validCodes].join(', ')}.`,
      );

      if (
        proposal &&
        Array.isArray(proposal.agents) &&
        proposal.agents.length >= 2 &&
        proposal.agents.every((c) => validCodes.has(c)) &&
        typeof proposal.withdrawRatio === 'number' &&
        proposal.withdrawRatio >= 0.5 &&
        proposal.withdrawRatio <= 0.9
      ) {
        return {
          agents: proposal.agents.slice(0, 3),
          withdrawRatio: proposal.withdrawRatio,
          senderPerMule: 1,
        };
      }
    } catch (err) {
      this.logger.warn(`Red LLM plan fallback: ${(err as Error).message}`);
    }

    return defaultPlan;
  }
}
