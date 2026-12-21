// Claude through the official Anthropic SDK. The SDK is imported dynamically so
// players who never seat an AI don't download it. The key is the host's own,
// typed into their own browser, which is why dangerouslyAllowBrowser is set.

import type { ToolDef } from '../tools';
import { ProviderError, type ChatMsg, type Completion, type Provider } from './types';

export const DEFAULT_CLAUDE_MODEL = 'claude-haiku-5-5';

/** Models that accept server-side refusal fallbacks. */
const FALLBACK_MODELS = /^claude-(opus-5-5|sonnet-5-5|fable-5|mythos-5)/;

type Sdk = typeof import('@anthropic-ai/sdk');
let sdk: Promise<Sdk> | null = null;
const loadSdk = () => (sdk ??= import('@anthropic-ai/sdk'));

export function anthropicProvider(apiKey: string, model = DEFAULT_CLAUDE_MODEL): Provider {
  let client: InstanceType<Sdk['default']> | null = null;
  return {
    label: 'Anthropic (Claude API)',
    local: false,
    async complete(system: string, messages: ChatMsg[], tools: ToolDef[], signal?: AbortSignal): Promise<Completion> {
      const { default: Anthropic } = await loadSdk();
      client ??= new Anthropic({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 2 });
      const fallback = FALLBACK_MODELS.test(model);
      try {
        const res = await client.beta.messages.create(
          {
            model,
            max_tokens: 4096,
            // the rules and tools never change during a game, so they cache
            system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
            tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters })),
            messages: messages.map((m) =>
              m.role === 'user'
                ? { role: 'user' as const, content: m.text }
                : m.role === 'tool'
                  ? {
                      role: 'user' as const,
                      content: m.results.map((r) => ({ type: 'tool_result' as const, tool_use_id: r.id, content: r.content })),
                    }
                  : {
                      role: 'assistant' as const,
                      // the reply exactly as it came back (thinking blocks included)
                      content: (m.raw as never) ?? [
                        ...(m.text ? [{ type: 'text' as const, text: m.text }] : []),
                        ...m.toolCalls.map((c) => ({ type: 'tool_use' as const, id: c.id, name: c.name, input: c.input })),
                      ],
                    },
            ),
            ...(fallback ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
          },
          { signal },
        );
        const text = res.content
          .filter((b) => b.type === 'text')
          .map((b) => b.text)
          .join('\n')
          .trim();
        const toolCalls = res.content
          .filter((b) => b.type === 'tool_use')
          .map((b) => ({ id: b.id, name: b.name, input: (b.input ?? {}) as Record<string, unknown> }));
        const stop =
          res.stop_reason === 'refusal' ? 'refusal' : res.stop_reason === 'max_tokens' ? 'max' : toolCalls.length ? 'tool' : 'end';
        return { text, toolCalls, raw: res.content, stop };
      } catch (e) {
        if (e instanceof Anthropic.AuthenticationError) throw new ProviderError('The Claude API key was rejected.', true);
        if (e instanceof Anthropic.PermissionDeniedError) throw new ProviderError("This API key can't use that model.", true);
        if (e instanceof Anthropic.NotFoundError) throw new ProviderError(`Unknown model "${model}".`, true);
        if (e instanceof Anthropic.RateLimitError) throw new ProviderError('The Claude API is rate limiting this key. Try again shortly.');
        if (e instanceof Anthropic.APIConnectionError) throw new ProviderError("Couldn't reach the Claude API.");
        if (e instanceof Anthropic.APIError) throw new ProviderError(`Claude API error ${e.status ?? ''}: ${e.message}`);
        throw e;
      }
    },
  };
}
