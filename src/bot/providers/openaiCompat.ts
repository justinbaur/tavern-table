// Local model servers that speak the OpenAI-style chat completions protocol:
// Ollama, LM Studio, llama.cpp's server. Requests go from the host's browser
// straight to the server, usually on the same computer.

import type { ToolDef } from '../tools';
import { ProviderError, type ChatMsg, type Completion, type Provider } from './types';

export const DEFAULT_LOCAL_URL = 'http://localhost:11434';
export const DEFAULT_LOCAL_MODEL = 'qwen2.5:14b';

interface OaiToolCall {
  id?: string;
  type?: string;
  function?: { name?: string; arguments?: string | Record<string, unknown> };
}

function parseArgs(raw: string | Record<string, unknown> | undefined): Record<string, unknown> {
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  try {
    const v = JSON.parse(raw);
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

export function isLocalUrl(url: string): boolean {
  try {
    const h = new URL(url).hostname;
    return h === 'localhost' || h === '127.0.0.1' || h === '[::1]';
  } catch {
    return false;
  }
}

export function openAiCompatProvider(baseUrl = DEFAULT_LOCAL_URL, model = DEFAULT_LOCAL_MODEL, apiKey = ''): Provider {
  const root = baseUrl.replace(/\/+$/, '').replace(/\/v1$/, '');
  let n = 0;
  return {
    label: `a model server at ${new URL(root).host}`,
    local: isLocalUrl(root),
    async complete(system: string, messages: ChatMsg[], tools: ToolDef[], signal?: AbortSignal): Promise<Completion> {
      const body = {
        model,
        stream: false,
        messages: [
          { role: 'system', content: system },
          ...messages.flatMap((m): Record<string, unknown>[] =>
            m.role === 'user'
              ? [{ role: 'user', content: m.text }]
              : m.role === 'tool'
                ? m.results.map((r) => ({ role: 'tool', tool_call_id: r.id, content: r.content }))
                : [
                    {
                      role: 'assistant',
                      content: m.text || null,
                      ...(m.toolCalls.length
                        ? {
                            tool_calls: m.toolCalls.map((c) => ({
                              id: c.id,
                              type: 'function',
                              function: { name: c.name, arguments: JSON.stringify(c.input) },
                            })),
                          }
                        : {}),
                    },
                  ],
          ),
        ],
        tools: tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } })),
      };
      let res: Response;
      try {
        res = await fetch(`${root}/v1/chat/completions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
          body: JSON.stringify(body),
          signal,
        });
      } catch (e) {
        if ((e as Error).name === 'AbortError') throw e;
        throw new ProviderError(
          `Couldn't reach ${root}. Is the server running, and does it allow this site? (For Ollama: OLLAMA_ORIGINS=${location.origin} ollama serve)`,
        );
      }
      if (!res.ok) {
        const detail = (await res.text().catch(() => '')).slice(0, 200);
        throw new ProviderError(`Model server error ${res.status}${detail ? `: ${detail}` : ''}`, res.status === 401 || res.status === 404);
      }
      const data = (await res.json()) as {
        choices?: { message?: { content?: string | null; tool_calls?: OaiToolCall[] }; finish_reason?: string }[];
      };
      const choice = data.choices?.[0];
      const msg = choice?.message ?? {};
      const toolCalls = (msg.tool_calls ?? [])
        .filter((c) => c.function?.name)
        .map((c) => ({ id: c.id || `call_${++n}`, name: c.function!.name!, input: parseArgs(c.function!.arguments) }));
      const text = (msg.content ?? '').trim();
      const stop = choice?.finish_reason === 'length' ? 'max' : toolCalls.length ? 'tool' : 'end';
      return { text, toolCalls, stop };
    },
  };
}
