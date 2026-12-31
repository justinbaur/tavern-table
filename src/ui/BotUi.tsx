// AI player UI: the host's settings section, the lobby's "Add AI player", the
// deck picker for a bot seat, and the notice every player sees while a bot is
// at the table.

import { useState } from 'react';
import { makeProvider, loadBotSettings, saveBotSettings, type BotSettings, type ReactionLevel } from '../bot/providers';
import { DEFAULT_CLAUDE_MODEL } from '../bot/providers/anthropic';
import { DEFAULT_LOCAL_MODEL, DEFAULT_LOCAL_URL } from '../bot/providers/openaiCompat';
import { isMobile } from '../mobile';
import { MAX_PLAYERS, type PlayerId } from '../game/types';
import { listDecks } from '../storage';
import { actAsBot, addBot, pokeBots, useStore } from '../store';

const BOT_NAMES = ['Grimble', 'Old Tom', 'Maudlin', 'Bartholomew', 'Wren', 'Pip', 'Hedda', 'Corwin', 'Mossy', 'Ingrid', 'Fennick', 'Sable'];

/** Settings → AI players. The host's own preference; the key never leaves this browser except to the provider. */
export function BotSettingsSection() {
  const [s, setS] = useState<BotSettings>(loadBotSettings);
  const [test, setTest] = useState<{ busy: boolean; msg: string | null; ok?: boolean }>({ busy: false, msg: null });
  const update = (patch: Partial<BotSettings>) => {
    const next = { ...s, ...patch };
    setS(next);
    saveBotSettings(next);
    pokeBots();
  };

  const runTest = async () => {
    const p = makeProvider(s);
    if (typeof p === 'string') return setTest({ busy: false, msg: p, ok: false });
    setTest({ busy: true, msg: 'Asking the model…' });
    try {
      const res = await p.complete('You are testing a connection. Reply with one short friendly sentence.', [{ role: 'user', text: 'Hello! Are you there?' }], []);
      setTest({ busy: false, ok: true, msg: `Connected. It said: "${(res.text || '(no text)').slice(0, 140)}"` });
    } catch (e) {
      setTest({ busy: false, ok: false, msg: (e as Error).message || 'It did not answer.' });
    }
  };

  return (
    <section>
      <h4>AI players</h4>
      <p className="muted small">
        As host you can seat AI players in the lobby. Their model runs from your browser: either a model server on your own
        computer (Ollama, LM Studio…) or the Claude API with your own key.
      </p>
      <label className="row-label">
        Model
        <select value={s.provider} onChange={(e) => update({ provider: e.target.value as BotSettings['provider'] })}>
          <option value="local">A model server on this computer</option>
          <option value="anthropic">Claude API (Anthropic)</option>
        </select>
      </label>
      {s.provider === 'anthropic' ? (
        <>
          <label className="row-label">
            API key
            <input type="password" autoComplete="off" value={s.apiKey} onChange={(e) => update({ apiKey: e.target.value })} placeholder="sk-ant-…" />
          </label>
          <label className="row-label">
            Model name
            <input value={s.claudeModel} onChange={(e) => update({ claudeModel: e.target.value })} placeholder={DEFAULT_CLAUDE_MODEL} />
          </label>
          <p className="muted small">
            The key is kept only in this browser and is used only to call Anthropic. It isn't in saves or sent to other players. A
            small model like {DEFAULT_CLAUDE_MODEL} is plenty for a casual opponent.
          </p>
        </>
      ) : (
        <>
          <label className="row-label">
            Server address
            <input value={s.baseUrl} onChange={(e) => update({ baseUrl: e.target.value })} placeholder={DEFAULT_LOCAL_URL} />
          </label>
          <label className="row-label">
            Model name
            <input value={s.localModel} onChange={(e) => update({ localModel: e.target.value })} placeholder={DEFAULT_LOCAL_MODEL} />
          </label>
          <p className="muted small">
            Any OpenAI-compatible server. The game makes the standard plays itself and asks the model only when there's a real
            choice, so a small, fast model works well. If the server is off, the AI player still plays. Ollama must be told to
            accept this site: <code>OLLAMA_ORIGINS={location.origin} ollama serve</code>
          </p>
        </>
      )}
      <label className="row-label">
        Respond on others' turns
        <select value={s.reactions} onChange={(e) => update({ reactions: e.target.value as ReactionLevel })}>
          <option value="off">Never</option>
          <option value="sometimes">Sometimes (combat and end steps)</option>
          <option value="often">Often (every main, combat and end step)</option>
        </select>
      </label>
      <p className="muted small">AI players only respond when they have open mana and something worth casting.</p>
      <div className="bot-test">
        <button className="small" disabled={test.busy} onClick={runTest}>
          Test connection
        </button>
        {test.msg && <span className={`small ${test.ok === false ? 'warn' : test.ok ? 'ok' : 'muted'}`}>{test.msg}</span>}
      </div>
    </section>
  );
}

/** The lobby's "Add AI player" button (host only). */
export function AddBotButton() {
  const game = useStore((s) => s.game!);
  const full = game.order.length >= MAX_PLAYERS;
  const add = () => {
    const taken = new Set(Object.values(game.players).map((p) => p.name));
    const free = BOT_NAMES.filter((n) => !taken.has(n));
    const name = free[Math.floor(Math.random() * free.length)] ?? `Bot ${game.order.length + 1}`;
    const decks = listDecks();
    const err = addBot(name, decks[Math.floor(Math.random() * decks.length)]?.deck ?? null);
    if (err) useStore.getState().toast(err);
    const p = makeProvider(loadBotSettings());
    if (typeof p === 'string') useStore.getState().toast(`${p} Until then the AI player makes only standard plays.`, 'info');
  };
  return (
    <button className="small add-bot" disabled={full} onClick={add} title={full ? 'The table is full' : 'Seat an AI player run from your browser'}>
      🤖 Add AI player
    </button>
  );
}

/** Pick the deck a bot plays (host only), from your saved decks. */
export function BotDeckPicker({ pid }: { pid: PlayerId }) {
  const deckName = useStore((s) => s.game?.players[pid]?.deckName ?? null);
  const decks = listDecks();
  const current = decks.find((d) => d.deck.name === deckName)?.id ?? '';
  return (
    <select
      className="small"
      value={current}
      onChange={(e) => {
        const d = decks.find((x) => x.id === e.target.value);
        const err = actAsBot(pid, { type: 'setDeck', deck: d?.deck ?? null });
        if (err) useStore.getState().toast(err);
      }}
    >
      <option value="">{decks.length ? 'Choose a deck…' : 'Save a deck first'}</option>
      {decks.map((d) => (
        <option key={d.id} value={d.id}>
          {d.deck.name}
        </option>
      ))}
    </select>
  );
}

/** Shown to everyone at a table with an AI player, so nobody is surprised where their chat goes. */
export function BotNotice({ compact = false }: { compact?: boolean }) {
  // a string, so the selector's result is stable between renders
  const botKey = useStore((s) => (s.game ? s.game.order.filter((id) => s.game!.players[id]?.bot).join(',') : ''));
  const game = useStore((s) => s.game);
  const me = useStore((s) => s.me);
  const bots = botKey ? botKey.split(',') : [];
  const [hidden, setHidden] = useState(false);
  if (!game || !bots.length || hidden) return null;
  const host = game.players[game.hostId]?.name ?? 'the host';
  const mine = me === game.hostId;
  const vias = [...new Set(bots.map((id) => game.players[id].botVia || 'an AI model'))];
  const local = vias.every((v) => v === "the host's computer");
  return (
    <div className={`bot-notice${compact ? ' compact' : ''}`}>
      <span>
        🤖 This table has {bots.length === 1 ? 'an AI player' : `${bots.length} AI players`} run by {host}.{' '}
        {local
          ? "The model runs on the host's computer; nothing leaves it."
          : `What it can see of the game, and the table chat, is sent to ${vias.filter((v) => v !== "the host's computer").join(' and ')}.`}
        {compact &&
          me &&
          (isMobile()
            ? ' Hold a creature to attack it, or drop a spell on its cards or mat. Talk to it in the log.'
            : ' Right-click a creature to attack it, or drop a spell on its cards or mat. Talk to it in the log (L).')}
        {compact && !me && (isMobile() ? ' Talk to it in the log, or ask for its seat in the ☰ menu.' : ' Talk to it in the log (L), or ask to take over its seat.')}
        {compact && me && (mine ? ' If it gets something wrong, right-click its cards to fix them.' : ` If it gets something wrong, ask ${host} to fix it.`)}
      </span>
      {compact && (
        <button className="link small" onClick={() => setHidden(true)} title="Hide">
          ✕
        </button>
      )}
    </div>
  );
}
