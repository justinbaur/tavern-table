// The host's AI settings and the provider they select. Kept in their own
// localStorage key, never in prefs, autosaves, game state or anything sent to
// peers, because they hold the host's API key.

import { anthropicProvider, DEFAULT_CLAUDE_MODEL } from './anthropic';
import { DEFAULT_LOCAL_MODEL, DEFAULT_LOCAL_URL, openAiCompatProvider } from './openaiCompat';
import type { Provider } from './types';

export type { AskOptions, ChatMsg, Completion, Provider } from './types';
export { ProviderError } from './types';

export type ReactionLevel = 'off' | 'sometimes' | 'often';

export interface BotSettings {
  provider: 'anthropic' | 'local';
  apiKey: string;
  claudeModel: string;
  baseUrl: string;
  localModel: string;
  /** Optional bearer token for a local server that wants one. */
  localKey: string;
  reactions: ReactionLevel;
}

export const DEFAULT_BOT_SETTINGS: BotSettings = {
  provider: 'local',
  apiKey: '',
  claudeModel: DEFAULT_CLAUDE_MODEL,
  baseUrl: DEFAULT_LOCAL_URL,
  localModel: DEFAULT_LOCAL_MODEL,
  localKey: '',
  reactions: 'sometimes',
};

const KEY = 'tt:bot';

export function loadBotSettings(): BotSettings {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(KEY) : null;
    const saved = raw ? (JSON.parse(raw) as Partial<BotSettings>) : {};
    const s = { ...DEFAULT_BOT_SETTINGS };
    for (const k of Object.keys(s) as (keyof BotSettings)[]) {
      if (typeof saved[k] === 'string') (s as Record<string, string>)[k] = saved[k] as string;
    }
    if (s.provider !== 'anthropic' && s.provider !== 'local') s.provider = 'local';
    if (!['off', 'sometimes', 'often'].includes(s.reactions)) s.reactions = 'sometimes';
    return s;
  } catch {
    return { ...DEFAULT_BOT_SETTINGS };
  }
}

export function saveBotSettings(s: BotSettings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* storage unavailable */
  }
}

/** The provider these settings select, or why they aren't usable yet. */
export function makeProvider(s: BotSettings): Provider | string {
  if (s.provider === 'anthropic') {
    if (!s.apiKey.trim()) return 'Add a Claude API key in Settings → AI players.';
    return anthropicProvider(s.apiKey.trim(), s.claudeModel.trim() || DEFAULT_CLAUDE_MODEL);
  }
  try {
    new URL(s.baseUrl);
  } catch {
    return 'The model server address in Settings → AI players is not a valid URL.';
  }
  return openAiCompatProvider(s.baseUrl.trim(), s.localModel.trim() || DEFAULT_LOCAL_MODEL, s.localKey.trim());
}
