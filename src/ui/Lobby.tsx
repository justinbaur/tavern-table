// Pre-game screens: home (host / join / resume) and the room lobby.

import { useEffect, useState } from 'react';
import { MAX_PLAYERS } from '../game/types';
import { normalizeCode } from '../net/protocol';
import { closedAt, deleteSave, listDecks, listSaves, loadGame, loadPrefs, savePrefs, type HostSave, type SavedDeck } from '../storage';
import { durationText, playedFor } from '../game/clock';
import { askSeat, dispatch, removeWatcher, unban, useStore } from '../store';
import { DeckManager, deckSummary } from './DeckManager';
import { AddBotButton, BotDeckPicker, BotNotice } from './BotUi';
import { banWatcher } from './menus';
import { NetDot, NetLabel } from './NetDot';
import logo from '../assets/logo.webp';

/** " · 1h 12m", for the list of saved games. */
function played(s: HostSave): string {
  const ms = playedFor(s.state, closedAt(s));
  return ms === null ? '' : ` · ${durationText(ms)}`;
}

export function Home() {
  const prefs = loadPrefs();
  const [name, setName] = useState(prefs.name);
  const [code, setCode] = useState('');
  const [saves, setSaves] = useState(listSaves);
  const hostGame = useStore((s) => s.hostGame);
  const joinGame = useStore((s) => s.joinGame);
  const rejoinGame = useStore((s) => s.rejoin);
  const ready = name.trim().length > 0;
  const last = prefs.lastRoom;

  const rejoin = () => rejoinGame('last', name.trim());

  return (
    <div className="home">
      <header className="home-hero">
        <div className="lantern">
          <img src={logo} alt="" width={176} height={176} />
        </div>
        <div>
          <h1>Tavern Table</h1>
          <p>A peer-to-peer Magic: The Gathering table for 1–4 players, right in the browser.</p>
        </div>
      </header>
      <div className="home-grid">
        <section className="panel">
          <label>
            Your name
            <input value={name} onChange={(e) => setName(e.target.value)} onBlur={() => savePrefs({ name: name.trim() })} maxLength={24} placeholder="e.g. Jace" />
          </label>
          <div className="home-actions">
            <button className="primary big" disabled={!ready} onClick={() => hostGame(name.trim())}>
              Host a new table
            </button>
            <form
              className="join"
              onSubmit={(e) => {
                e.preventDefault();
                if (ready && normalizeCode(code)) joinGame(normalizeCode(code), name.trim());
              }}
            >
              <input placeholder="Room code" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} maxLength={8} />
              <button className="big" disabled={!ready || !normalizeCode(code)}>
                Join
              </button>
              <button
                type="button"
                className="big"
                disabled={!ready || !normalizeCode(code)}
                onClick={() => joinGame(normalizeCode(code), name.trim(), true)}
                title="Watch the game without taking a seat: you see what's on the table, not anyone's hand"
              >
                Watch
              </button>
            </form>
          </div>
          <button className="link" onClick={() => useStore.getState().set({ showSettings: true })}>
            ⚙ Settings
          </button>
          <button className="link" onClick={() => useStore.getState().set({ glossary: '' })}>
            📖 Rules glossary
          </button>
          {last && (last.role === 'client' || loadGame(last.code)) && (
            <button className="link" disabled={!ready} onClick={rejoin}>
              ↻ Rejoin your last table ({last.code}{last.role === 'host' ? ', as host' : last.spectate ? ', watching' : ''})
            </button>
          )}
          {saves.length > 0 && (
            <div className="saves">
              <h4>Saved games you hosted</h4>
              <ul>
                {saves.slice(0, 6).map((s) => (
                  <li key={s.room}>
                    <span>
                      <b>{s.room}</b> · {Object.values(s.state.players).map((p) => p.name).join(', ')} ·{' '}
                      <span className="muted">
                        {s.state.phase === 'lobby' ? 'lobby' : `turn ${s.state.turn.number}`}
                        {played(s)} · {new Date(s.savedAt).toLocaleString()}
                      </span>
                    </span>
                    <button disabled={!ready} onClick={() => hostGame(name.trim(), s)}>
                      Resume
                    </button>
                    <button
                      className="danger"
                      onClick={() => {
                        deleteSave(s.room);
                        setSaves(listSaves());
                      }}
                    >
                      ✕
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
        <section className="panel">
          <DeckManager />
        </section>
      </div>
    </div>
  );
}

export function Room() {
  const game = useStore((s) => s.game!);
  const me = useStore((s) => s.me);
  const code = useStore((s) => s.code);
  const leave = useStore((s) => s.leave);
  const spectating = useStore((s) => s.spectating);
  const isHost = me === game.hostId;
  const asked = useStore((s) => s.askedSeat);
  const [deckId, setDeckId] = useState<string | null>(loadPrefs().deckId);
  const [copied, setCopied] = useState(false);

  const useDeck = (s: SavedDeck) => {
    setDeckId(s.id);
    savePrefs({ deckId: s.id });
    dispatch({ type: 'setDeck', deck: s.deck });
  };

  // re-send the remembered deck when entering a room without one
  useEffect(() => {
    if (!me || spectating || game.decks[me]) return;
    const saved = listDecks().find((d) => d.id === deckId);
    if (saved) dispatch({ type: 'setDeck', deck: saved.deck });
  }, [me]);

  const missing = game.order.filter((id) => !game.decks[id]);

  return (
    <div className="room">
      <header className="room-head">
        <img className="room-logo" src={logo} alt="Tavern Table" width={92} height={92} />
        <div className="room-code-block">
          <span className="muted">Room code</span>
          <button
            className="code-big"
            onClick={() =>
              navigator.clipboard?.writeText(code ?? '').then(() => {
                setCopied(true);
                setTimeout(() => setCopied(false), 1200);
              })
            }
            title="Click to copy"
          >
            {code}
          </button>
          <span className="muted">{copied ? 'Copied!' : 'Share this code with your friends'}</span>
        </div>
        <div className="spacer" />
        <button onClick={() => useStore.getState().set({ showSettings: true })}>⚙ Settings</button>
        <button onClick={leave}>Leave</button>
      </header>

      <div className="room-grid">
        <section className="panel">
          <h3>
            Players ({game.order.length}/{MAX_PLAYERS})
          </h3>
          <ul className="players">
            {game.order.map((pid) => {
              const p = game.players[pid];
              const deck = game.decks[pid];
              const sum = deck ? deckSummary(deck) : null;
              return (
                <li key={pid} style={{ ['--pc' as string]: p.color }}>
                  <NetDot pid={pid} />
                  <span className="pname">
                    {pid === me ? <NameEdit name={p.name} /> : p.bot ? `🤖 ${p.name}` : p.name}
                    {pid === game.hostId ? <span className="tag">host</span> : <NetLabel pid={pid} />}
                  </span>
                  {p.bot && isHost ? (
                    <BotDeckPicker pid={pid} />
                  ) : (
                    <span className={`muted${deck ? '' : ' warn'}`}>
                      {deck ? `${deck.name}${sum?.commanders.length ? ` — ${sum.commanders.join(' & ')}` : ''}` : p.bot ? 'no deck yet' : 'choosing a deck…'}
                    </span>
                  )}
                  {spectating && p.bot && (
                    <button className="small" onClick={() => askSeat(asked === pid ? null : pid)} title="Ask the host to let you play in its place, with its deck or your own">
                      {asked === pid ? 'Waiting for the host… ✕' : 'Take over'}
                    </button>
                  )}
                  {isHost && pid !== me && (
                    <button className="danger small" onClick={() => dispatch({ type: 'kick', player: pid })}>
                      Remove
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          {isHost && <AddBotButton />}
          <BotNotice />
          <Watching />

          <h3>Settings</h3>
          <div className="settings">
            <label>
              Starting life
              <select
                disabled={!isHost}
                value={game.settings.startingLife}
                onChange={(e) => dispatch({ type: 'settings', settings: { startingLife: Number(e.target.value) } })}
              >
                {[20, 25, 30, 40].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            <label className="check">
              <input
                type="checkbox"
                disabled={!isHost}
                checked={game.settings.freeMulligan}
                onChange={(e) => dispatch({ type: 'settings', settings: { freeMulligan: e.target.checked } })}
              />
              First mulligan is free
            </label>
            <label className="check">
              <input
                type="checkbox"
                disabled={!isHost}
                checked={game.settings.autoDraw}
                onChange={(e) => dispatch({ type: 'settings', settings: { autoDraw: e.target.checked } })}
              />
              Draw automatically after the upkeep step
            </label>
            <label className="check">
              <input
                type="checkbox"
                disabled={!isHost}
                checked={game.settings.upkeep}
                onChange={(e) => dispatch({ type: 'settings', settings: { upkeep: e.target.checked } })}
              />
              Stop in the upkeep step
            </label>
            <label className="check">
              <input
                type="checkbox"
                disabled={!isHost}
                checked={game.settings.tableFlip}
                onChange={(e) => dispatch({ type: 'settings', settings: { tableFlip: e.target.checked } })}
              />
              Allow table flips (╯°□°)╯︵ ┻━┻
            </label>
          </div>

          <p className="muted small">When the game starts, everyone rolls a d20 and the highest goes first. Ties re-roll.</p>
          {isHost ? (
            <button className="primary big" disabled={missing.length > 0} onClick={() => dispatch({ type: 'start' })}>
              {missing.length ? `Waiting for ${missing.length} deck${missing.length > 1 ? 's' : ''}…` : 'Start game'}
            </button>
          ) : (
            <p className="muted">Waiting for the host to start the game…</p>
          )}
        </section>
        <section className="panel">
          {spectating ? (
            <div className="watch-note">
              <h3>👁 You're watching</h3>
              <p className="muted">
                You'll see everything on the table as the game goes, but not anyone's hand or library. Once it starts you can chat,
                with the AI players too. To play instead, leave and join with the room code, or ask to take over an AI player's seat.
              </p>
            </div>
          ) : (
            <DeckManager onUse={useDeck} activeId={me && game.decks[me] ? deckId : null} />
          )}
        </section>
      </div>
    </div>
  );
}

/** Who's spectating, for everyone at the table. */
function Watching() {
  const watching = useStore((s) => s.watching);
  const isHost = useStore((s) => s.role === 'host');
  const watchers = useStore((s) => s.watchers);
  const bans = useStore((s) => s.bans);
  if (isHost) {
    if (!watchers.length && !bans.length) return null;
    return (
      <ul className="watcher-list">
        {watchers.map((w) => (
          <li key={w.id}>
            <span>👁 {w.name}</span>
            <button className="small" onClick={() => removeWatcher(w.id)}>
              Remove
            </button>
            <button className="danger small" onClick={() => banWatcher(w.id, w.name)}>
              Ban
            </button>
          </li>
        ))}
        {bans.map((b) => (
          <li key={b.key}>
            <span className="muted">🚫 {b.name}</span>
            <button className="small" onClick={() => unban(b.key)}>
              Let back in
            </button>
          </li>
        ))}
      </ul>
    );
  }
  if (!watching.length) return null;
  return (
    <p className="muted small watching-line">
      👁 Watching: {watching.join(', ')}
    </p>
  );
}

function NameEdit({ name }: { name: string }) {
  const [value, setValue] = useState(name);
  useEffect(() => setValue(name), [name]);
  const commit = () => {
    if (value.trim() && value.trim() !== name) {
      dispatch({ type: 'setName', name: value.trim() });
      savePrefs({ name: value.trim() });
    }
  };
  return (
    <input
      className="inline"
      value={value}
      maxLength={24}
      onChange={(e) => setValue(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  );
}
