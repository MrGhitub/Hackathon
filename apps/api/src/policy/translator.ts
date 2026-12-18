// Traducteur « politique en français → playbooks » sans IA (fallback quand le LLM est coupé ou échoue).
// Il reconnaît des tournures simples : niveaux, actions, seuils. Ce qu'il ne comprend pas est signalé, jamais inventé.
import { validatePlaybook, type Condition, type PlaybookAction, type PlaybookDef } from '@mokengeli/shared';

const num = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));
const strip = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[’`]/g, "'");

export function splitSections(text: string): string[] {
  const t = text.replace(/\r/g, '').replace(/[ \t]+/g, ' ');
  return t.split(/\n\s*\n|\n(?=\s*(?:\d{1,2}\s*[.)-]\s|#{1,6}\s|[-•*]\s|article\s|r[èe]gle\s))/i)
    .map((x) => x.replace(/^\s*#{1,6}\s*/, '').replace(/\s*\n\s*/g, ' ').trim())
    .filter((x) => x.length >= 25);
}

function severityOf(s: string): { sev: 1 | 2 | 3; explicit: boolean } {
  const m = s.match(/niveau\s*(?:de gravite\s*)?:?\s*([123])\b/) || s.match(/gravite\s*:?\s*([123])\b/);
  if (m) return { sev: Number(m[1]) as 1 | 2 | 3, explicit: true };
  if (/critique|tres grave|majeur/.test(s)) return { sev: 3, explicit: true };
  if (/modere|moyen/.test(s)) return { sev: 2, explicit: true };
  if (/faible|mineur/.test(s)) return { sev: 1, explicit: true };
  return { sev: 3, explicit: false }; // par prudence : un ingénieur décide
}

function actionsOf(s: string): PlaybookAction[] {
  const out: PlaybookAction[] = [];
  if (/mettre en attente|mise en attente|retenir le retrait|bloquer temporairement|suspendre (le|les) retraits?/.test(s)) out.push('hold_transactions');
  if (/(prevenir|avertir|alerter|informer)[^.;]{0,30}agent/.test(s)) out.push('warn_field_agent');
  if (/(prevenir|avertir|alerter|informer|notifier)[^.;]{0,20}victimes?/.test(s)) out.push('notify_victims');
  if (/(interroger|demander|contacter|questionner)[^.;]{0,40}(titulaire|client)/.test(s)) out.push('ask_account_holders');
  if (/geler[^.;]{0,40}(groupe|reseau|comptes lies|tous les comptes)/.test(s)) out.push('freeze_cluster');
  else if (/geler[^.;]{0,15}(le |ce )?compte/.test(s)) out.push('freeze_account');
  if (/suspendre[^.;]{0,30}(float|l'agent)/.test(s)) out.push('suspend_agent_float');
  return out;
}

function conditionsOf(s: string): Condition[] {
  const c: Condition[] = [];
  let m: RegExpMatchArray | null;
  // ciblage d'agent (avant la taille de groupe : « 3 comptes d'un même groupe retirent chez le même agent »)
  if ((m = s.match(/(\d+)\s*comptes[^.;]{0,60}(meme agent|chez le meme)/))) c.push({ metric: 'cluster_cashouts_at_agent', op: '>=', value: num(m[1]) });
  else if ((m = s.match(/(?:groupe|reseau)[^.;]{0,40}?(?:au moins|plus de|>=?)\s*(\d+)\s*comptes/)) || (m = s.match(/(\d+)\s*comptes lies/)))
    c.push({ metric: 'cluster_size', op: '>=', value: num(m[1]) });
  if (/(groupe|reseau)/.test(s) && !c.some((x) => x.metric === 'cluster_size') && c.some((x) => x.metric === 'cluster_cashouts_at_agent'))
    c.push({ metric: 'cluster_size', op: '>=', value: 4 });
  // argent d'inconnus
  if ((m = s.match(/(\d+)\s*%[^.;]{0,50}(inconnu|jamais vu)/))) c.push({ metric: 'new_counterparty_ratio_24h', op: '>=', value: num(m[1]) / 100 });
  else if (/(expediteurs?|personnes?) (inconnus?|jamais vus?)/.test(s)) c.push({ metric: 'new_counterparty_ratio_24h', op: '>=', value: 0.8 });
  // argent qui ressort
  if ((m = s.match(/(\d+)\s*%\s*(?:de l'argent recu|de l'argent|des fonds)?[^.;]{0,30}(ressort|retire|sort\b)/))) c.push({ metric: 'passthrough_ratio_24h', op: '>=', value: num(m[1]) / 100 });
  // âge du compte
  if ((m = s.match(/compte[^.;]{0,25}(?:de )?moins de\s*(\d+)\s*jours/))) c.push({ metric: 'account_age_hours', op: '<', value: num(m[1]) * 24 });
  else if ((m = s.match(/compte[^.;]{0,25}(?:de )?(?:plus de|au moins)\s*(\d+)\s*jours/))) c.push({ metric: 'account_age_hours', op: '>=', value: num(m[1]) * 24 });
  // re-liaison
  if (/(nouveau telephone|re-?lie|changement de telephone)/.test(s)) {
    m = s.match(/(?:depuis )?moins de\s*(\d+)\s*h/);
    c.push({ metric: 'rebind_age_hours', op: '<', value: m ? num(m[1]) : 48 });
  }
  if ((m = s.match(/(\d+)\s*(?:fois|×|x)\s*(?:sa|la|son)?\s*moyenne/))) c.push({ metric: 'inflow_ratio_avg_24h', op: '>=', value: num(m[1]) });
  if ((m = s.match(/(\d+)\s*expediteurs/))) c.push({ metric: 'distinct_senders_24h', op: '>=', value: num(m[1]) });
  if ((m = s.match(/(\d+(?:[.,]\d+)?)\s*ecarts?-types?/))) c.push({ metric: 'amount_zscore', op: '>=', value: num(m[1]) });
  else if (/montant inhabituel/.test(s)) c.push({ metric: 'amount_zscore', op: '>=', value: 3 });
  if ((m = s.match(/montant\s*(?:superieur a|de plus de|au-dessus de|depassant)\s*(\d[\d\s]*)/))) c.push({ metric: 'amount', op: '>', value: num(m[1]) });
  if ((m = s.match(/(?:en )?moins de\s*(\d+)\s*min/))) c.push({ metric: 'minutes_in_to_out', op: '<=', value: num(m[1]) });
  if (/(nouvelle zone|zone (jamais|inhabituelle|nouvelle))/.test(s)) c.push({ metric: 'new_zone', op: '==', value: 1 });
  if (/(heure inhabituelle|la nuit|nocturne)/.test(s)) c.push({ metric: 'unusual_hour', op: '==', value: 1 });
  if (/(rafale|en serie)/.test(s)) { m = s.match(/(\d+)\s*fois/); c.push({ metric: 'burst_ratio_1h', op: '>=', value: m ? num(m[1]) : 5 }); }
  if ((m = s.match(/(\d+)\s*comptes[^.;]{0,40}meme zone/))) c.push({ metric: 'sync_cashout_accounts_2h', op: '>=', value: num(m[1]) });
  if ((m = s.match(/meme telephone[^.;]{0,40}?(\d+)\s*comptes/)) || (m = s.match(/(\d+)\s*comptes[^.;]{0,40}meme telephone/))) c.push({ metric: 'device_shared_accounts', op: '>=', value: num(m[1]) });
  if (/emulateur|telephone emule/.test(s)) c.push({ metric: 'emulator_device', op: '==', value: 1 });
  // dédoublonnage par métrique (garde la première)
  const seen = new Set<string>();
  return c.filter((x) => (seen.has(x.metric) ? false : (seen.add(x.metric), true)));
}

export interface TranslationReport { section: string; reason: string }

export function translatePolicy(text: string): { playbooks: PlaybookDef[]; skipped: TranslationReport[] } {
  const playbooks: PlaybookDef[] = [];
  const skipped: TranslationReport[] = [];
  for (const raw of splitSections(text)) {
    const s = strip(raw);
    const conditions = conditionsOf(s);
    const actions = actionsOf(s);
    if (!conditions.length || !actions.length) {
      skipped.push({ section: raw.slice(0, 160), reason: !conditions.length ? 'aucun seuil reconnu' : 'aucune action reconnue' });
      continue;
    }
    const { sev, explicit } = severityOf(s);
    const title = raw.replace(/^\s*(?:\d{1,2}\s*[.)-]|[-•*]|article\s*\d*\s*[:.-]?|r[èe]gle\s*\d*\s*[:.-]?)\s*/i, '').split(/[.:\n]/)[0].trim().slice(0, 70);
    const def = validatePlaybook({ name: title || 'Playbook', description: explicit ? '' : 'Niveau non précisé : niveau 3 par prudence.', severity: sev, conditions, actions, excerpt: raw.slice(0, 400) });
    if (def) playbooks.push(def);
    else skipped.push({ section: raw.slice(0, 160), reason: 'traduction invalide' });
  }
  return { playbooks, skipped };
}
