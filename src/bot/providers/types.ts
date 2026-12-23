// One interface for every model the AI player can run on.

import type { ToolCall, ToolDef } from '../tools';

export type ChatMsg =
  | { role: 'user'; text: string }
  /** `raw` is the provider's own reply, sent back verbatim on the next request. */
  | { role: 'assistant'; text: string; toolCalls: ToolCall[]; raw?: unknown }
  | { role: 'tool'; results: { id: string; content: string }[] };

export interface Completion {
  text: string;
  toolCalls: ToolCall[];
  raw?: unknown;
  /** 'refusal': the model declined; 'max': it ran out of output tokens. */
  stop: 'tool' | 'end' | 'refusal' | 'max';
}

/** Limits for one request. Providers may ignore them. */
export interface AskOptions {
  /** JSON Schema the reply must match. */
  schema?: Record<string, unknown>;
  maxTokens?: number;
  temperature?: number;
}

export interface Provider {
  /** Shown to players in the privacy notice, e.g. "Anthropic (Claude API)". */
  label: string;
  /** True when the model runs on the host's own computer. */
  local: boolean;
  /** Code plays the turn and asks this model only the open questions (guided.ts), instead of the model playing with tools. */
  guided?: boolean;
  complete(system: string, messages: ChatMsg[], tools: ToolDef[], signal?: AbortSignal, opts?: AskOptions): Promise<Completion>;
}

/** A readable failure for the host (bad key, server not running…). */
export class ProviderError extends Error {
  constructor(
    message: string,
    /** Stop the AI rather than retry (e.g. a rejected key). */
    readonly fatal = false,
  ) {
    super(message);
  }
}
