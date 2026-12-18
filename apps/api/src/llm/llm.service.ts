// Client LLM avec appel d'outils : Claude (SDK Anthropic) ou Ollama local (API compatible OpenAI).
// Timeout par appel, nombre de tours plafonné. Toute erreur remonte : l'appelant bascule sur le fallback déterministe.
import { Injectable, Logger } from '@nestjs/common';
import Anthropic from '@anthropic-ai/sdk';
import { DEMO } from '../demo.config';
import { withTimeout } from '../util';

export interface ToolSpec { name: string; description: string; input_schema: Record<string, any> }
export type ToolExec = (name: string, input: any) => Promise<unknown>;

@Injectable()
export class LlmService {
  private log = new Logger('LLM');
  private provider = (process.env.LLM_PROVIDER ?? 'anthropic').toLowerCase();
  private model = process.env.LLM_MODEL || (this.provider === 'anthropic' ? 'claude-opus-5-5' : 'qwen2.5:7b');
  private timeoutMs = Number(process.env.LLM_TIMEOUT_MS ?? 8000);
  private client?: Anthropic;
  private on: boolean;

  constructor() {
    const key = process.env.LLM_API_KEY || process.env.ANTHROPIC_API_KEY;
    if (this.provider === 'anthropic' && key) this.client = new Anthropic({ apiKey: key, maxRetries: 0, timeout: this.timeoutMs });
    const configured = this.provider === 'anthropic' ? !!this.client : true;
    this.on = process.env.LLM_ENABLED !== 'false' && configured;
  }

  get enabled() { return this.on; }
  setEnabled(v: boolean) { this.on = v && (this.provider !== 'anthropic' || !!this.client); return this.on; }
  info() { return { provider: this.provider, model: this.model, enabled: this.on, configured: this.provider !== 'anthropic' || !!this.client }; }

  /** Boucle d'appel d'outils. Renvoie le texte final du modèle. */
  async runAgent(system: string, userText: string, tools: ToolSpec[], exec: ToolExec, maxSteps = DEMO.llm.maxSteps): Promise<string> {
    if (!this.on) throw new Error('LLM désactivé');
    return this.provider === 'anthropic' ? this.runAnthropic(system, userText, tools, exec, maxSteps) : this.runOpenAi(system, userText, tools, exec, maxSteps);
  }

  private async runAnthropic(system: string, userText: string, tools: ToolSpec[], exec: ToolExec, maxSteps: number) {
    const messages: Anthropic.MessageParam[] = [{ role: 'user', content: userText }];
    for (let step = 0; step < maxSteps; step++) {
      const res = await withTimeout(this.client!.messages.create({
        model: this.model, max_tokens: DEMO.llm.maxTokens, system, messages,
        ...(tools.length ? { tools: tools as Anthropic.Tool[] } : {}),
        output_config: { effort: 'low' },
      }), this.timeoutMs + 500);
      if (res.stop_reason === 'refusal') throw new Error('refus du modèle');
      messages.push({ role: 'assistant', content: res.content });
      const calls = res.content.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use');
      if (res.stop_reason !== 'tool_use' || !calls.length) {
        return res.content.filter((b): b is Anthropic.TextBlock => b.type === 'text').map((b) => b.text).join('\n').trim();
      }
      const results: Anthropic.ToolResultBlockParam[] = [];
      for (const call of calls) {
        try {
          results.push({ type: 'tool_result', tool_use_id: call.id, content: JSON.stringify(await exec(call.name, call.input)) });
        } catch (e: any) {
          results.push({ type: 'tool_result', tool_use_id: call.id, content: `Erreur : ${e.message}`, is_error: true });
        }
      }
      messages.push({ role: 'user', content: results });
    }
    throw new Error('trop de tours');
  }

  private async runOpenAi(system: string, userText: string, tools: ToolSpec[], exec: ToolExec, maxSteps: number) {
    const base = (process.env.LLM_BASE_URL || 'http://localhost:11434/v1').replace(/\/$/, '');
    const messages: any[] = [{ role: 'system', content: system }, { role: 'user', content: userText }];
    const oaTools = tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.input_schema } }));
    for (let step = 0; step < maxSteps; step++) {
      const res = await withTimeout(fetch(`${base}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(process.env.LLM_API_KEY ? { authorization: `Bearer ${process.env.LLM_API_KEY}` } : {}) },
        body: JSON.stringify({ model: this.model, messages, ...(oaTools.length ? { tools: oaTools } : {}), temperature: 0.2 }),
      }), this.timeoutMs);
      if (!res.ok) throw new Error(`LLM HTTP ${res.status}`);
      const data: any = await res.json();
      const msg = data.choices?.[0]?.message;
      if (!msg) throw new Error('réponse LLM vide');
      messages.push(msg);
      const calls = msg.tool_calls ?? [];
      if (!calls.length) return String(msg.content ?? '').trim();
      for (const call of calls) {
        let content: string;
        try {
          const args = typeof call.function.arguments === 'string' ? JSON.parse(call.function.arguments || '{}') : call.function.arguments;
          content = JSON.stringify(await exec(call.function.name, args));
        } catch (e: any) { content = `Erreur : ${e.message}`; }
        messages.push({ role: 'tool', tool_call_id: call.id, content });
      }
    }
    throw new Error('trop de tours');
  }
}
