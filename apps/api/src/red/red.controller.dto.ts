import type { RedVariant, ScenarioName } from './ports.ts';
import type { RedRunResult, RunRedDto } from './red.service.ts';

/**
 * Corps de la requête POST /red/run.
 * v2 : { variant: 'BASE' | 'EVASION', shield: boolean }
 * compatibilité v1 : { scenario: 'A' | 'B' | 'A_VARIANT' | 'MONEY_LAUNDERING', shield }
 */
export interface RunRedRequestDto {
  variant?: RedVariant | string;
  scenario?: ScenarioName | string;
  shield?: boolean;
}

export interface RunRedResponseDto extends RedRunResult {}

const VARIANTS: readonly RedVariant[] = ['BASE', 'EVASION'];
const SCENARIOS: readonly ScenarioName[] = [
  'BASE',
  'EVASION',
  'A',
  'B',
  'A_VARIANT',
  'MONEY_LAUNDERING',
];

/**
 * Valide et normalise le body de POST /red/run sans dépendance NestJS/class-validator.
 */
export function parseRunRedDto(body: unknown): RunRedDto {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new Error('Corps de requête invalide');
  }
  const input = body as RunRedRequestDto;
  const shield = input.shield ?? true;
  if (typeof shield !== 'boolean') {
    throw new Error('shield doit être un booléen');
  }

  if (input.variant !== undefined) {
    if (!VARIANTS.includes(input.variant as RedVariant)) {
      throw new Error('variant invalide (BASE | EVASION)');
    }
    return { variant: input.variant as RedVariant, shield };
  }

  if (input.scenario !== undefined) {
    if (!SCENARIOS.includes(input.scenario as ScenarioName)) {
      throw new Error(`scénario invalide: ${String(input.scenario)}`);
    }
    return { scenario: input.scenario as ScenarioName, shield };
  }

  throw new Error('Champ variant ou scenario requis');
}

export const parseRunRedRequest = parseRunRedDto;
