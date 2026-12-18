// Agent Rouge = code de l'équipe (louis370/Hackathon, apps/api/src/red : ports, scénarios, générateur de variantes,
// contexte d'exécution, DTO), branché ici sur nos services. Cette branche ne développe pas le Rouge : elle s'en sert
// pour éprouver les agents Bleu et Vert (Guardian).
import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { EventsService } from '../events/events.service';
import { IllicoService } from '../illico/illico.service';
import { ShieldService } from '../illico/shield.service';
import { BlueService } from '../blue/blue.service';
import { LlmService } from '../llm/llm.service';
import { DEMO } from '../demo.config';
import { createBackendEventBus, createBackendFraudLearningPort, createBackendIllicoApi, createBackendLlmClient, RedCancelled } from './backend-adapter';
import { AVAILABLE_METRICS, type ProposedRule, type RedVariant, type ScenarioName } from './ports';
import { RunCtx } from './run-context';
import { VICTIM_PHONE, muleNetworkBase, muleNetworkEvasion, runAVariant, scenarioA, scenarioB, scenarioMoneyLaundering } from './scenarios';
import { generateAVariant, generateEvasionVariant } from './variant-generator';

export interface RunRedDto { variant?: RedVariant; scenario?: ScenarioName; shield: boolean; stepDelayMs?: number }
export interface RedRunResult {
  runId: string; scenario: ScenarioName; variant?: RedVariant; shield: boolean; variantSource?: 'LLM' | 'FALLBACK'; fallbackReason?: string;
  passedFraudsCount: number; passedFraudsAmount: number; proposedRuleId?: string; proposedRule?: ProposedRule;
  completedCashouts: number; stoppedCashouts: number; missedAmount: number; stoppedAmount: number;
}

@Injectable()
export class RedService {
  private log = new Logger('Rouge');
  private token = 0;
  running: { runId: string; variant: string } | null = null;
  private current?: Promise<unknown>;

  constructor(private prisma: PrismaService, private events: EventsService, private illico: IllicoService, private shield: ShieldService,
    private blue: BlueService, private llm: LlmService) {}

  /** POST /red/run : lance le scénario en arrière-plan (le tableau de bord suit l'attaque en direct). */
  start(dto: RunRedDto) {
    if (this.running) throw new ConflictException('Un scénario est déjà en cours');
    const token = ++this.token;
    const runId = `run-${Date.now()}-${token}`;
    const scenario = (dto.variant ?? dto.scenario)!;
    this.running = { runId, variant: scenario };
    this.current = this.run(dto, runId, token)
      .catch((e) => { if (!(e instanceof RedCancelled)) this.log.error(e?.stack ?? e); })
      .finally(() => { if (this.token === token) this.running = null; });
    return { runId, variant: scenario, shield: !!dto.shield };
  }

  /** Attend la fin du scénario et de l'agent Bleu (tests). */
  async wait() { await this.current; await this.blue.idle(); }

  /** Remise à zéro : le scénario en cours s'arrête à sa prochaine étape. */
  cancel() { this.token++; this.running = null; }

  /** Orchestration reprise du RedService de l'équipe (scénario, variante LLM ou de secours, bilan, apprentissage). */
  async run(dto: RunRedDto, runId: string, token: number): Promise<RedRunResult> {
    const scenario = (dto.variant ?? dto.scenario)!;
    this.shield.enabled = !!dto.shield;
    const alive = () => token === this.token;
    const api = createBackendIllicoApi(this.illico, this.prisma, alive);
    const eventBus = createBackendEventBus(this.events);
    const learning = createBackendFraudLearningPort(this.prisma, this.blue);
    const llm = createBackendLlmClient(this.llm);
    const llmEnabled = this.llm.info().enabled;
    // numéro d'exécution depuis la dernière remise à zéro : rend uniques les téléphones des mules d'un nouveau run
    const runSeq = (await this.prisma.event.count({ where: { type: 'SCENARIO_STARTED', scenarioRunId: { not: null } } })) + 1;
    const run = new RunCtx({ runId, shield: !!dto.shield, stepDelayMs: dto.stepDelayMs ?? DEMO.stepDelayMs, eventBus, runSeq });

    const activeRules = await this.prisma.rule.findMany({ where: { active: true }, orderBy: { id: 'asc' } });
    const activeRulesSummary = activeRules.map((r) => `${r.id}: ${r.label}`).join('; ');
    const tshangu = await this.prisma.fieldAgent.findMany({ where: { zone: 'TSHANGU', status: 'ACTIVE' }, orderBy: { code: 'asc' } });
    const availableAgents = tshangu.map((a) => a.code);
    let variantSource: 'LLM' | 'FALLBACK' | undefined;
    let fallbackReason: string | undefined;

    await run.start(scenario);
    if (scenario === 'BASE') await muleNetworkBase(api, run);
    else if (scenario === 'EVASION') {
      const g = await generateEvasionVariant({ llmEnabled, llm, timeoutMs: DEMO.llm.timeoutMs, activeRulesSummary, availableAgents });
      variantSource = g.source; fallbackReason = g.fallbackReason;
      // intégration : le fraudeur évite les agents déjà suspendus par le Bleu (sinon il retirerait chez un agent fermé)
      const usable = g.variant.agents.filter((c) => availableAgents.includes(c));
      const agents = usable.length ? usable : availableAgents.length ? availableAgents : g.variant.agents;
      await muleNetworkEvasion(api, run, { ...g.variant, agents });
    } else if (scenario === 'A') await scenarioA(api, run);
    else if (scenario === 'B') await scenarioB(api, run);
    else if (scenario === 'MONEY_LAUNDERING') await scenarioMoneyLaundering(api, run);
    else if (scenario === 'A_VARIANT') {
      const victimId = await api.getVictimId(VICTIM_PHONE);
      const g = await generateAVariant({ balance: await api.getCustomerBalance(victimId), llmEnabled, llm, timeoutMs: DEMO.llm.timeoutMs, activeRulesSummary,
        fallbackDelaySeconds: (dto.stepDelayMs ?? DEMO.stepDelayMs) / 1000 });
      variantSource = g.source; fallbackReason = g.fallbackReason;
      await runAVariant(api, run, g.variant);
    } else throw new ConflictException(`Scénario inconnu : ${String(scenario)}`);

    const cashouts = await this.prisma.transaction.findMany({ where: { scenarioRunId: runId, type: 'CASHOUT' } });
    const done = cashouts.filter((c) => c.status === 'COMPLETED'), stopped = cashouts.filter((c) => c.status !== 'COMPLETED');
    const missedAmount = done.reduce((s, c) => s + c.amount, 0), stoppedAmount = stopped.reduce((s, c) => s + c.amount, 0);
    await run.end(scenario, { ...(variantSource ? { variantSource } : {}), completedCashouts: done.length, stoppedCashouts: stopped.length, missedAmount, stoppedAmount });

    // Apprentissage (§12) : seulement si de l'argent est passé malgré le bouclier
    const passed = (await learning.getPassedFrauds(runId)).filter((t) => (scenario === 'BASE' || scenario === 'EVASION' ? t.type === 'CASHOUT' : true));
    let proposed: { proposedRuleId?: string; proposedRule?: ProposedRule } = {};
    if (passed.length && this.shield.enabled && alive()) proposed = await learning.notifyBlueAgent({ runId, passedFrauds: passed, availableMetrics: AVAILABLE_METRICS });

    return { runId, scenario, ...(scenario === 'BASE' || scenario === 'EVASION' ? { variant: scenario } : {}), shield: !!dto.shield, variantSource, fallbackReason,
      passedFraudsCount: passed.length, passedFraudsAmount: passed.reduce((s, t) => s + t.amount, 0), ...proposed,
      completedCashouts: done.length, stoppedCashouts: stopped.length, missedAmount, stoppedAmount };
  }
}
