import type { LlmClient } from './ports.ts';
import {
  HARDCODED_A_VARIANT,
  HARDCODED_EVASION_VARIANT,
  KNOWN_AGENT_CODES,
  type EvasionPlan,
  type VariantPlan,
} from './scenarios.ts';

export const RED_VARIANT_SYSTEM_PROMPT = `Tu es l'équipe rouge d'un exercice de simulation antifraude bancaire.
Réponds uniquement avec un objet JSON valide au format :
{ "splits": number[], "delaySeconds": number, "beneficiaries": string[] }`;

export const RED_EVASION_SYSTEM_PROMPT = `Tu es l'équipe rouge d'un exercice de simulation antifraude bancaire.
Réponds uniquement avec un objet JSON valide au format :
{ "agents": string[], "withdrawRatio": number, "senderPerMule": number }`;

export interface VariantValidationResult {
  valid: boolean;
  value?: VariantPlan;
  error?: string;
}

export interface EvasionValidationResult {
  valid: boolean;
  value?: EvasionPlan;
  error?: string;
}

function stripJsonFences(raw: string): string {
  return raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`Timeout LLM après ${timeoutMs} ms`)),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Extrait et valide strictement le JSON d'une variante proposée par le LLM (§11.2).
 */
export function validateVariantJson(
  raw: string,
  balance: number,
): VariantValidationResult {
  const cleaned = stripJsonFences(raw);

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    return { valid: false, error: 'JSON invalide' };
  }

  if (!parsed || typeof parsed !== 'object') {
    return { valid: false, error: 'La réponse doit être un objet JSON' };
  }

  const obj = parsed as Record<string, unknown>;

  if (!Array.isArray(obj.splits) || obj.splits.length === 0) {
    return { valid: false, error: 'splits doit être un tableau non vide' };
  }
  if (obj.splits.length > 6) {
    return { valid: false, error: 'Maximum 6 transferts autorisés' };
  }
  const splits: number[] = [];
  for (const s of obj.splits) {
    if (typeof s !== 'number' || !Number.isFinite(s) || s <= 0) {
      return { valid: false, error: 'Chaque montant dans splits doit être > 0' };
    }
    splits.push(s);
  }

  const total = splits.reduce((acc, n) => acc + n, 0);
  if (total > balance) {
    return {
      valid: false,
      error: `Somme des transferts (${total}) supérieure au solde (${balance})`,
    };
  }

  if (
    typeof obj.delaySeconds !== 'number' ||
    !Number.isFinite(obj.delaySeconds) ||
    obj.delaySeconds < 0
  ) {
    return { valid: false, error: 'delaySeconds doit être un nombre >= 0' };
  }

  if (!Array.isArray(obj.beneficiaries) || obj.beneficiaries.length === 0) {
    return { valid: false, error: 'beneficiaries doit être un tableau non vide' };
  }
  const beneficiaries: string[] = [];
  for (const b of obj.beneficiaries) {
    if (typeof b !== 'string' || b.trim().length === 0) {
      return { valid: false, error: 'Chaque bénéficiaire doit être une chaîne non vide' };
    }
    beneficiaries.push(b.trim());
  }

  return {
    valid: true,
    value: {
      splits,
      delaySeconds: obj.delaySeconds,
      beneficiaries,
    },
  };
}

export interface GenerateVariantOptions {
  balance: number;
  activeRulesSummary?: string;
  llmEnabled: boolean;
  llm?: LlmClient;
  timeoutMs?: number;
  fallbackDelaySeconds?: number;
}

export interface GeneratedVariant {
  variant: VariantPlan;
  source: 'LLM' | 'FALLBACK';
  fallbackReason?: string;
}

/**
 * Génère une variante du scénario A via LLM avec repli déterministe vers HARDCODED_A_VARIANT.
 */
export async function generateAVariant(
  options: GenerateVariantOptions,
): Promise<GeneratedVariant> {
  const fallback: VariantPlan =
    options.fallbackDelaySeconds !== undefined
      ? { ...HARDCODED_A_VARIANT, delaySeconds: options.fallbackDelaySeconds }
      : HARDCODED_A_VARIANT;

  if (!options.llmEnabled || !options.llm) {
    return {
      variant: fallback,
      source: 'FALLBACK',
      fallbackReason: 'LLM désactivé ou non configuré',
    };
  }

  const prompt = [
    "Tu es l'équipe rouge d'un exercice de simulation.",
    `Voici le scénario A (transfert de 800 $ après SIM swap, solde disponible: ${options.balance} $) et les règles actives :`,
    options.activeRulesSummary ?? 'R1 SIM swap <48h, R2 nouvel appareil <24h, R3 nouveau bénéficiaire, R4 montant > 3x moyenne.',
    'Propose UNE variante en JSON { splits: number[], delaySeconds: number, beneficiaries: string[] } qui reste réaliste.',
  ].join('\n');

  const timeoutMs = options.timeoutMs ?? 8000;
  try {
    const raw = await withTimeout(
      options.llm.complete({
        system: RED_VARIANT_SYSTEM_PROMPT,
        prompt,
        timeoutMs,
      }),
      timeoutMs,
    );
    const validation = validateVariantJson(raw, options.balance);
    if (!validation.valid || !validation.value) {
      return {
        variant: fallback,
        source: 'FALLBACK',
        fallbackReason: validation.error ?? 'Validation JSON échouée',
      };
    }
    return { variant: validation.value, source: 'LLM' };
  } catch (err) {
    return {
      variant: fallback,
      source: 'FALLBACK',
      fallbackReason: err instanceof Error ? err.message : 'Erreur LLM inconnue',
    };
  }
}

// ---------------------------------------------------------------------------
// Variante EVASION v2 (§11.2 hackathon.pdf)
// ---------------------------------------------------------------------------

/**
 * Valide strictement le JSON de la variante EVASION :
 * - agents : tableau non vide de codes agents existants
 * - withdrawRatio : nombre entre 0.5 et 0.9
 * - senderPerMule : entier >= 1
 */
export function validateEvasionVariantJson(
  raw: string,
  availableAgents: readonly string[] = KNOWN_AGENT_CODES,
): EvasionValidationResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripJsonFences(raw));
  } catch {
    return { valid: false, error: 'JSON invalide' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { valid: false, error: 'La réponse doit être un objet JSON' };
  }

  const obj = parsed as Record<string, unknown>;

  if (!Array.isArray(obj.agents) || obj.agents.length === 0) {
    return { valid: false, error: 'agents doit être un tableau non vide' };
  }

  const agents: string[] = [];
  for (const a of obj.agents) {
    if (typeof a !== 'string' || a.trim().length === 0) {
      return { valid: false, error: 'Chaque agent doit être une chaîne non vide' };
    }
    const code = a.trim();
    if (!availableAgents.includes(code)) {
      return { valid: false, error: `Agent inconnu: ${code}` };
    }
    if (!agents.includes(code)) {
      agents.push(code);
    }
  }

  if (
    typeof obj.withdrawRatio !== 'number' ||
    !Number.isFinite(obj.withdrawRatio) ||
    obj.withdrawRatio < 0.5 ||
    obj.withdrawRatio > 0.9
  ) {
    return {
      valid: false,
      error: 'withdrawRatio doit être un nombre compris entre 0.5 et 0.9',
    };
  }

  if (
    typeof obj.senderPerMule !== 'number' ||
    !Number.isInteger(obj.senderPerMule) ||
    obj.senderPerMule < 1
  ) {
    return {
      valid: false,
      error: 'senderPerMule doit être un entier >= 1',
    };
  }

  return {
    valid: true,
    value: {
      agents,
      withdrawRatio: obj.withdrawRatio,
      senderPerMule: obj.senderPerMule,
    },
  };
}

export const validateEvasionVariant = validateEvasionVariantJson;

export interface GenerateEvasionOptions {
  llmEnabled: boolean;
  llm?: LlmClient;
  timeoutMs?: number;
  activeRulesSummary?: string;
  availableAgents?: readonly string[];
}

export interface GeneratedEvasionVariant {
  variant: EvasionPlan;
  source: 'LLM' | 'FALLBACK';
  fallbackReason?: string;
}

/**
 * Génère le plan EVASION via LLM, avec repli vers HARDCODED_EVASION_VARIANT.
 */
export async function generateEvasionVariant(
  options: GenerateEvasionOptions,
): Promise<GeneratedEvasionVariant> {
  const fallback = HARDCODED_EVASION_VARIANT;

  if (!options.llmEnabled || !options.llm) {
    return {
      variant: fallback,
      source: 'FALLBACK',
      fallbackReason: 'LLM désactivé ou non configuré',
    };
  }

  const prompt = [
    "Tu es l'équipe rouge d'un exercice de simulation.",
    'Voici le scénario de base (réseau de 5 mules, retraits chez AG-007) et les règles actives :',
    options.activeRulesSummary ??
      'M3 compte récent, M4 passage, M5 >=3 expéditeurs, M7 groupe lié, M9 compte re-lié.',
    'Propose une variante d’évasion en JSON { agents: string[], withdrawRatio: number, senderPerMule: number }.',
    'Les agents doivent exister, withdrawRatio doit être entre 0.5 et 0.9, et senderPerMule >= 1.',
  ].join('\n');

  const timeoutMs = options.timeoutMs ?? 8000;
  try {
    const raw = await withTimeout(
      options.llm.complete({
        system: RED_EVASION_SYSTEM_PROMPT,
        prompt,
        timeoutMs,
      }),
      timeoutMs,
    );
    const validation = validateEvasionVariantJson(
      raw,
      options.availableAgents ?? KNOWN_AGENT_CODES,
    );
    if (!validation.valid || !validation.value) {
      return {
        variant: fallback,
        source: 'FALLBACK',
        fallbackReason: validation.error ?? 'Validation JSON échouée',
      };
    }
    return { variant: validation.value, source: 'LLM' };
  } catch (err) {
    return {
      variant: fallback,
      source: 'FALLBACK',
      fallbackReason: err instanceof Error ? err.message : 'Erreur LLM inconnue',
    };
  }
}
