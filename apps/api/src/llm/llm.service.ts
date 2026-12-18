import { Injectable, Logger } from '@nestjs/common';
import { RuntimeConfigService } from '../events/runtime-config.service';

export interface LlmTool {
  name: string;
  description: string;
  input_schema: Record<string, any>;
}

export interface LlmToolCall {
  id: string;
  name: string;
  input: Record<string, any>;
}

export interface LlmResponse {
  stopReason: 'end_turn' | 'tool_use';
  text: string;
  toolCalls: LlmToolCall[];
  rawContent: any;
}

@Injectable()
export class LlmService {
  private readonly logger = new Logger(LlmService.name);

  constructor(private readonly config: RuntimeConfigService) {}

  isEnabled(): boolean {
    const key = process.env.LLM_API_KEY;
    return this.config.llmEnabled && !!key && key !== 'xxx' && key.trim().length > 0;
  }

  private getTimeoutMs(): number {
    const parsed = Number(process.env.LLM_TIMEOUT_MS ?? 8000);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 8000;
  }

  async chat(params: {
    system: string;
    messages: any[];
    tools?: LlmTool[];
    maxTokens?: number;
  }): Promise<LlmResponse> {
    if (!this.isEnabled()) {
      throw new Error('LLM disabled or API key missing');
    }

    const provider = (process.env.LLM_PROVIDER ?? 'anthropic').toLowerCase();
    const timeoutMs = this.getTimeoutMs();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      if (provider === 'openai') {
        return await this.callOpenAi(params, controller.signal);
      }
      return await this.callAnthropic(params, controller.signal);
    } finally {
      clearTimeout(timer);
    }
  }

  private async callAnthropic(
    params: { system: string; messages: any[]; tools?: LlmTool[]; maxTokens?: number },
    signal: AbortSignal,
  ): Promise<LlmResponse> {
    const model = process.env.LLM_MODEL || 'claude-3-5-sonnet-20241022';
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      signal,
      headers: {
        'content-type': 'application/json',
        'x-api-key': process.env.LLM_API_KEY!,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model,
        max_tokens: params.maxTokens ?? 900,
        system: params.system,
        tools: params.tools,
        messages: params.messages,
      }),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => res.statusText);
      throw new Error(`Anthropic API error ${res.status}: ${errText}`);
    }

    const data = (await res.json()) as any;
    const content: any[] = Array.isArray(data.content) ? data.content : [];
    const text = content
      .filter((c) => c.type === 'text')
      .map((c) => c.text)
      .join('\n')
      .trim();
    const toolCalls: LlmToolCall[] = content
      .filter((c) => c.type === 'tool_use')
      .map((c) => ({ id: c.id, name: c.name, input: c.input ?? {} }));

    return {
      stopReason: data.stop_reason === 'tool_use' && toolCalls.length > 0 ? 'tool_use' : 'end_turn',
      text,
      toolCalls,
      rawContent: content,
    };
  }

  private async callOpenAi(
    params: { system: string; messages: any[]; tools?: LlmTool[]; maxTokens?: number },
    signal: AbortSignal,
  ): Promise<LlmResponse> {
    const model = process.env.LLM_MODEL || 'gpt-4o-mini';
    const oaiMessages = [{ role: 'system', content: params.system }, ...params.messages];
    const oaiTools = params.tools?.map((t) => ({
      type: 'function',
      function: {
        name: t.name,
        description: t.description,
        parameters: t.input_schema,
      },
    }));

    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      signal,
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${process.env.LLM_API_KEY!}`,
      },
      body: JSON.stringify({
        model,
        max_tokens: params.maxTokens ?? 900,
        messages: oaiMessages,
        tools: oaiTools,
      }),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => res.statusText);
      throw new Error(`OpenAI API error ${res.status}: ${errText}`);
    }

    const data = (await res.json()) as any;
    const msg = data.choices?.[0]?.message ?? {};
    const toolCalls: LlmToolCall[] = (msg.tool_calls ?? []).map((tc: any) => ({
      id: tc.id,
      name: tc.function?.name,
      input: JSON.parse(tc.function?.arguments || '{}'),
    }));

    return {
      stopReason: toolCalls.length > 0 ? 'tool_use' : 'end_turn',
      text: msg.content ?? '',
      toolCalls,
      rawContent: msg,
    };
  }

  async tryJsonPrompt<T>(system: string, userPrompt: string): Promise<T | null> {
    if (!this.isEnabled()) return null;
    try {
      const res = await this.chat({
        system,
        messages: [{ role: 'user', content: userPrompt }],
        maxTokens: 400,
      });
      const jsonMatch = res.text.match(/\{[\s\S]*\}/);
      if (!jsonMatch) return null;
      return JSON.parse(jsonMatch[0]) as T;
    } catch (err) {
      this.logger.warn(`LLM JSON prompt fallback: ${(err as Error).message}`);
      return null;
    }
  }
}
