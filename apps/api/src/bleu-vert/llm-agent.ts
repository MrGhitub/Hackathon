// Boucle d'outils sur le LlmService de l'équipe (même format de messages que son agent Bleu).
import type { LlmService, LlmTool } from '../llm/llm.service';
import { DEMO } from './config';

export type ToolExec = (name: string, input: any) => Promise<unknown>;

export async function runAgent(llm: LlmService, system: string, userText: string, tools: LlmTool[], exec: ToolExec, maxSteps = DEMO.llm.maxSteps): Promise<string> {
  if (!llm.isEnabled()) throw new Error('LLM désactivé');
  const messages: any[] = [{ role: 'user', content: userText }];
  for (let step = 0; step < maxSteps; step++) {
    const res = await llm.chat({ system, messages, maxTokens: DEMO.llm.maxTokens, ...(tools.length ? { tools } : {}) });
    messages.push({ role: 'assistant', content: res.rawContent });
    if (res.stopReason !== 'tool_use' || !res.toolCalls.length) return res.text.trim();
    const results = [];
    for (const call of res.toolCalls) {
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
