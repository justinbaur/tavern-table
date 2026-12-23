// Local model servers that speak the OpenAI-style chat completions protocol:
// Ollama, LM Studio, llama.cpp's server. Requests go from the host's browser
// straight to the server, usually on the same computer.

import type { ToolDef } from '../tools';
import { ProviderError, type AskOptions, type ChatMsg, type Completion, type Provider } from './types';

export const DEFAULT_LOCAL_URL = 'http://localhost:11434';
export const DEFAULT_LOCAL_MODEL = 'qwen3.5:2b';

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
  /** Request fields this server turned down (older or stricter servers); not sent again. */
  const refused = new Set<string>();
  return {
    label: `a model server at ${new URL(root).host}`,
    local: isLocalUrl(root),
    guided: true,
    async complete(system: string, messages: ChatMsg[], tools: ToolDef[], signal?: AbortSignal, opts: AskOptions = {}): Promise<Completion> {
      // small "thinking" models can reason for minutes over a land drop, so that's off, and every reply has a length cap
      const extras: Record<string, unknown> = {
        reasoning_effort: 'none',
        ...(opts.schema ? { response_format: { type: 'json_schema', json_schema: { name: 'answer', strict: true, schema: opts.schema } } } : {}),
      };
      const body = {
        model,
        max_tokens: opts.maxTokens ?? 800,
        ...(opts.temperature !== undefined ? { temperature: opts.temperature } : {}),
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
        ...(tools.length
          ? { tools: tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } })) }
          : {}),
      };
      const send = () =>
        fetch(`${root}/v1/chat/completions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
          body: JSON.stringify({ ...body, ...Object.fromEntries(Object.entries(extras).filter(([k]) => !refused.has(k))) }),
          signal,
        });
      let res: Response;
      try {
        res = await send();
        // a server that doesn't know one of the extras: drop them one at a time
        for (const k of Object.keys(extras)) {
          if (res.status !== 400 && res.status !== 422) break;
          if (refused.has(k)) continue;
          refused.add(k);
          res = await send();
        }
      } catch (e) {
        if (signal?.aborted) throw e;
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
      // some servers leave the reasoning in the reply
      const text = (msg.content ?? '').replace(/^[\s\S]*<\/think>/, '').trim();
      const stop = choice?.finish_reason === 'length' ? 'max' : toolCalls.length ? 'tool' : 'end';
      return { text, toolCalls, stop };
    },
  };
}
