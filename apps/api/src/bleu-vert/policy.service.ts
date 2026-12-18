// Import d'une politique de sécurité (PDF, texte, Markdown) → playbooks en base.
// Avec le LLM : il lit la politique et appelle create_playbook (validé, liste fermée). Sans LLM ou en cas d'échec :
// traducteur à base de règles. Les playbooks arrivent PROPOSED : un ingénieur les relit et les active.
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { METRICS, METRIC_LABELS, PLAYBOOK_ACTIONS, ACTION_LABELS, validatePlaybook, type PlaybookDef } from './contract';
import { PrismaService } from '../prisma/prisma.service';
import { EventsService } from '../events/events.service';
import { LlmService, type LlmTool as ToolSpec } from '../llm/llm.service';
import { runAgent } from './llm-agent';
import { PlaybooksService } from './playbooks.service';
import { translatePolicy, type TranslationReport } from './translator';
import { emit, parse } from './util';

const TRANSLATE_PROMPT = `Tu es l'agent Bleu de MOKENGELI (SIMULATION), antifraude d'un portefeuille mobile.
On te donne la politique de sécurité de l'entreprise. Traduis chaque règle applicable en UN playbook avec l'outil create_playbook.
- conditions : uniquement ces métriques (toutes doivent être vraies) :
${METRICS.map((m) => `  ${m} : ${METRIC_LABELS[m]}`).join('\n')}
  op parmi <, <=, >, >=, == ; value est un nombre (durées en heures pour *_hours, ratios entre 0 et 1).
- actions : uniquement ${PLAYBOOK_ACTIONS.map((a) => `${a} (${ACTION_LABELS[a]})`).join(', ')}.
- severity : 1 = l'IA agit seule (réversible), 2 = l'IA agit seule si aucun ingénieur ne décide dans le délai, 3 = relayer aux ingénieurs, ils décident.
  Reprends le niveau écrit dans la politique. S'il n'est pas écrit, mets 3.
- excerpt : la phrase de la politique d'où vient le playbook.
N'invente aucun seuil absent du texte. Si une règle ne peut pas s'exprimer avec ces métriques, ignore-la et dis-le à la fin.
Termine par une phrase en français : combien de playbooks, ce qui n'a pas pu être traduit.`;

const CREATE_TOOL: ToolSpec = {
  name: 'create_playbook',
  description: 'Enregistre un playbook traduit de la politique.',
  input_schema: {
    type: 'object', additionalProperties: false, required: ['name', 'severity', 'conditions', 'actions'],
    properties: {
      name: { type: 'string' }, description: { type: 'string' }, severity: { type: 'integer', enum: [1, 2, 3] }, excerpt: { type: 'string' },
      conditions: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['metric', 'op', 'value'],
        properties: { metric: { type: 'string', enum: [...METRICS] }, op: { type: 'string', enum: ['<', '<=', '>', '>=', '=='] }, value: { type: 'number' } } } },
      actions: { type: 'array', items: { type: 'string', enum: [...PLAYBOOK_ACTIONS] } },
    },
  },
};

@Injectable()
export class PolicyService {
  private log = new Logger('Politique');
  constructor(private prisma: PrismaService, private events: EventsService, private llm: LlmService, private playbooks: PlaybooksService) {}

  async extractText(file: { originalname: string; mimetype: string; buffer: Buffer }): Promise<string> {
    const name = file.originalname.toLowerCase();
    if (name.endsWith('.pdf') || file.mimetype === 'application/pdf') {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { PDFParse } = require('pdf-parse');
      const parser = new PDFParse({ data: new Uint8Array(file.buffer) });
      try { return String((await parser.getText()).text ?? ''); } finally { await parser.destroy?.(); }
    }
    if (/\.(txt|md|markdown|csv)$/.test(name) || file.mimetype.startsWith('text/')) return file.buffer.toString('utf8');
    throw new BadRequestException('format accepté : PDF, TXT ou MD');
  }

  async upload(input: { name?: string; text?: string; file?: { originalname: string; mimetype: string; buffer: Buffer } }) {
    const text = (input.file ? await this.extractText(input.file) : String(input.text ?? '')).trim();
    if (text.length < 30) throw new BadRequestException('politique vide ou illisible (un PDF scanné sans texte ne peut pas être lu)');
    const name = (input.name || input.file?.originalname || 'Politique importée').slice(0, 120);

    let defs: PlaybookDef[] = [];
    let skipped: TranslationReport[] = [];
    let mode: 'LLM' | 'PARSER' = 'PARSER';
    let note = '';
    if (this.llm.isEnabled()) {
      try {
        const got: PlaybookDef[] = [];
        note = await runAgent(this.llm, TRANSLATE_PROMPT, `Politique « ${name} » :\n\n${text.slice(0, 30000)}`, [CREATE_TOOL], async (tool, raw) => {
          if (tool !== 'create_playbook') throw new Error('outil inconnu');
          const def = validatePlaybook(raw);
          if (!def) return { ok: false, error: 'playbook invalide : métriques et actions de la liste uniquement, au moins une condition et une action' };
          got.push(def);
          return { ok: true };
        }, 16);
        if (got.length) { defs = got; mode = 'LLM'; }
      } catch (e: any) { this.log.warn(`LLM indisponible pour la traduction (${e.message}) : traducteur sans IA`); }
    }
    if (!defs.length) ({ playbooks: defs, skipped } = translatePolicy(text));

    const policy = await this.prisma.policy.create({ data: { name, filename: input.file?.originalname ?? null, text, mode, report: JSON.stringify({ skipped, note }) } });
    const created = [];
    const existing = await this.prisma.playbook.findMany();
    const sig = (conds: any, actions: any, sev: number) => JSON.stringify([[...conds].map((c: any) => `${c.metric}${c.op}${c.value}`).sort(), [...actions].sort(), sev]);
    const known = new Map(existing.map((p) => [sig(parse(p.conditions, []), parse(p.actions, []), p.severity), p.id]));
    for (const d of defs) {
      const dup = known.get(sig(d.conditions, d.actions, d.severity));
      if (dup) { skipped.push({ section: d.name, reason: `déjà couvert par ${dup}` }); continue; }
      const pb = await this.playbooks.create(policy.id, d);
      known.set(sig(d.conditions, d.actions, d.severity), pb.id);
      created.push(pb);
    }
    await this.prisma.policy.update({ where: { id: policy.id }, data: { report: JSON.stringify({ skipped, note }) } });
    await emit(this.events, { type: 'POLICY_UPLOADED', actor: 'HUMAN',
      summary: `Politique « ${name} » importée : ${created.length} playbook(s) proposé(s)${mode === 'LLM' ? ' par l\'IA' : ' (traducteur sans IA)'}`,
      payload: { policyId: policy.id, playbooks: created.map((p) => p.id), mode } });
    return { policyId: policy.id, mode, playbooks: created.map((p) => p.id), skipped, note };
  }

  async list() {
    const [policies, pbs] = await Promise.all([this.prisma.policy.findMany({ orderBy: { createdAt: 'desc' } }), this.prisma.playbook.findMany()]);
    return policies.map((p) => ({ id: p.id, name: p.name, filename: p.filename, mode: p.mode, createdAt: p.createdAt, report: parse(p.report, {}),
      excerpt: p.text.slice(0, 600), playbooks: pbs.filter((b) => b.policyId === p.id).map((b) => b.id) }));
  }

  /** Supprime une politique importée et ses playbooks (la politique par défaut reste). */
  async remove(policyId: string) {
    const p = await this.prisma.policy.findUnique({ where: { id: policyId } });
    if (!p) throw new BadRequestException('politique inconnue');
    if (p.mode === 'SEED') throw new BadRequestException('la politique par défaut ne peut pas être supprimée (désactivez ses playbooks)');
    const pbs = await this.prisma.playbook.deleteMany({ where: { policyId } });
    await this.prisma.policy.delete({ where: { id: policyId } });
    await emit(this.events, { type: 'PLAYBOOK_DISABLED', actor: 'HUMAN', summary: `Politique « ${p.name} » supprimée (${pbs.count} playbook(s))`, payload: { policyId } });
    return { ok: true, removed: pbs.count };
  }

  async activateAll(policyId: string) {
    const pbs = await this.prisma.playbook.findMany({ where: { policyId, status: 'PROPOSED' } });
    for (const p of pbs) await this.playbooks.setStatus(p.id, 'ACTIVE');
    return { ok: true, activated: pbs.length };
  }
}
