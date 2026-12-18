// Format d'une règle (spec §8.2). Liste fermée de métriques.
export const METRICS = [
  'rebind_age_hours',
  'account_age_hours',
  'passthrough_ratio_24h',
  'distinct_senders_24h',
  'inflow_ratio_avg_24h',
  'cluster_size',
  'sync_cashout_accounts_2h',
  'amount',
  // ajout « politique » : mesures de comportement (écart à l'habitude du compte) et ciblage d'agent
  'amount_zscore',
  'new_counterparty_ratio_24h',
  'minutes_in_to_out',
  'new_zone',
  'unusual_hour',
  'burst_ratio_1h',
  'cluster_cashouts_at_agent',
  // ajout : empreinte d'appareil
  'device_shared_accounts',
  'emulator_device',
] as const;
export type MetricName = (typeof METRICS)[number];

export type Op = '<' | '<=' | '>' | '>=' | '==';
export const OPS: Op[] = ['<', '<=', '>', '>=', '=='];

export interface Condition { metric: MetricName; op: Op; value: number }
// `when` : conditions supplémentaires (toutes doivent être vraies), ex. M8 et M9.
export interface RuleDef extends Condition { when: Condition[] }

export type Features = Record<MetricName, number>;

export interface Backtest { fraudCaught: number; fraudTotal: number; falsePositiveRate: number; normalTotal: number }

export function test(c: Condition, f: Features): boolean {
  const v = f[c.metric];
  switch (c.op) {
    case '<': return v < c.value;
    case '<=': return v <= c.value;
    case '>': return v > c.value;
    case '>=': return v >= c.value;
    case '==': return v === c.value;
  }
}

export function matches(def: RuleDef, f: Features): boolean {
  return test(def, f) && (def.when ?? []).every((c) => test(c, f));
}

export function validateRuleDef(x: any): RuleDef | null {
  const ok = (c: any) => c && METRICS.includes(c.metric) && OPS.includes(c.op) && typeof c.value === 'number' && Number.isFinite(c.value);
  if (!ok(x)) return null;
  const when = Array.isArray(x.when) ? x.when : [];
  if (!when.every(ok)) return null;
  return { metric: x.metric, op: x.op, value: x.value, when: when.map((c: any) => ({ metric: c.metric, op: c.op, value: c.value })) };
}

export const METRIC_LABELS: Record<MetricName, string> = {
  rebind_age_hours: 'heures depuis la re-liaison à un téléphone',
  account_age_hours: 'âge du compte (h)',
  passthrough_ratio_24h: "part de l'argent reçu qui ressort (24 h)",
  distinct_senders_24h: 'expéditeurs différents (24 h)',
  inflow_ratio_avg_24h: 'reçu 24 h / moyenne habituelle',
  cluster_size: 'taille du groupe lié',
  sync_cashout_accounts_2h: 'comptes suspects retirant dans la même zone (2 h)',
  amount: 'montant ($)',
  amount_zscore: "écart du montant à l'habitude (écarts-types)",
  new_counterparty_ratio_24h: "part de l'argent reçu venant d'inconnus (24 h)",
  minutes_in_to_out: "minutes entre l'argent reçu et le retrait",
  new_zone: 'zone jamais utilisée par ce compte (1 = oui)',
  unusual_hour: 'heure inhabituelle pour ce compte (1 = oui)',
  burst_ratio_1h: "opérations dans l'heure / moyenne par jour",
  cluster_cashouts_at_agent: 'comptes du groupe ayant retiré chez cet agent',
  device_shared_accounts: 'comptes liés au même téléphone (lui compris)',
  emulator_device: 'téléphone émulé (1 = oui)',
};

export function describeRule(def: RuleDef): string {
  const one = (c: Condition) => `${METRIC_LABELS[c.metric]} ${c.op} ${c.value}`;
  return [one(def), ...(def.when ?? []).map(one)].join(' et ');
}
