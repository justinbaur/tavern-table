// Settings page: your local table preferences, the defaults new tables you
// host start with, and (for the host, mid-game) the live table settings.

import { useEffect, useState } from 'react';
import type { Settings } from '../game/types';
import { loadPrefs, savePrefs } from '../storage';
import { dispatch, useStore } from '../store';
import { BotSettingsSection } from './BotUi';
import { hasRoom } from './roomRoutes';
import { playTurnSound, TURN_SOUNDS, type TurnSound } from './sound';

const LIFE_TOTALS = [20, 25, 30, 40];
const FLIP_HINT = 'Adds a ┻━┻ button for when someone gets mad. Just for show: the board stays put.';

export function SettingsPanel() {
  const show = useStore((s) => s.showSettings);
  const set = useStore((s) => s.set);
  const close = () => set({ showSettings: false });

  // the game screen's hotkeys close it too, but Home and the lobby have none
  useEffect(() => {
    if (!show) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [show]);

  if (!show) return null;
  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div className="dialog settings-page no-wheel">
        <header>
          <strong>Settings</strong>
          <div className="spacer" />
          <button onClick={close}>✕</button>
        </header>
        <div className="settings-body">
          <TablePrefs />
          <LiveTable />
          <GameDefaults />
          <BotSettingsSection />
        </div>
      </div>
    </div>
  );
}

const SOUND_LABELS: Record<TurnSound, string> = {
  wood: 'Wood on wood',
  pewter: 'Pewter clatter',
  bung: 'Bung & spigot',
  call: 'Barkeep',
  knock: 'Knocks',
};

/** Play one turn sound as if it were your turn (a random one if none given). */
function preview(sound?: TurnSound) {
  const s = useStore.getState();
  const name = (s.me && s.game?.players[s.me]?.name) || loadPrefs().name || 'friend';
  playTurnSound(sound ?? TURN_SOUNDS[Math.floor(Math.random() * TURN_SOUNDS.length)], { mine: true, name });
}

function TablePrefs() {
  const acrossTable = useStore((s) => s.acrossTable);
  const tableTheme = useStore((s) => s.tableTheme);
  const tableMotion = useStore((s) => s.tableMotion);
  const snap = useStore((s) => s.snap);
  const showLog = useStore((s) => s.showLog);
  const sounds = useStore((s) => s.sounds);
  const ambience = useStore((s) => s.ambience);
  const ambienceVolume = useStore((s) => s.ambienceVolume);
  const alive = hasRoom({ tableTheme, tableMotion });
  const set = useStore((s) => s.set);
  return (
    <section>
      <h4>Your view</h4>
      <Toggle
        checked={acrossTable}
        onChange={(v) => set({ acrossTable: v })}
        label="Opponents sit across the table"
        hint="Players on the far side have their mats turned to face them, like a real table. Off: every mat faces you."
      />
      <Toggle
        checked={tableTheme === 'tavern'}
        onChange={(v) => set({ tableTheme: v ? 'tavern' : 'plain' })}
        label="Tavern table artwork"
        hint="The painted tavern table, with each mat in one of its seats. Off: plain planks with the mats close together."
      />
      <Toggle
        checked={tableMotion && tableTheme === 'tavern'}
        disabled={tableTheme !== 'tavern'}
        onChange={(v) => set({ tableMotion: v })}
        label="Bring the tavern to life"
        hint="Flickering candles, bubbling potions and foaming mugs that react to the game: each player's candles burn lower with their life. Zoom out to see the room, with chairs and people passing by. Stays still if your system is set to reduce motion."
      />
      <Toggle checked={snap} onChange={(v) => set({ snap: v })} label="Snap cards to the grid" />
      <Toggle checked={showLog} onChange={(v) => set({ showLog: v })} label="Show the game log" />
      <Toggle
        checked={sounds}
        onChange={(v) => {
          set({ sounds: v });
          if (v) preview(); // so you know what to listen for
        }}
        label="Sound effects"
        hint="A tavern sound when the turn passes: a slammed tankard, clanking pewter, a tapped cask, the barkeep's call or a knock on the bar. Louder when it's your turn."
      />
      {sounds && (
        <div className="sound-previews">
          {TURN_SOUNDS.map((snd) => (
            <button key={snd} className="small" onClick={() => preview(snd)}>
              ▶ {SOUND_LABELS[snd]}
            </button>
          ))}
        </div>
      )}
      <Toggle
        checked={ambience && alive}
        disabled={!alive}
        onChange={(v) => set({ ambience: v })}
        label="Tavern sounds"
        hint={alive ? "While you're at a table: a crackling fire, low voices, mugs and doors, and the bard's tunes. They come from where you see them, and get fainter as you move away." : 'Turn on "Bring the tavern to life" to hear it too.'}
      />
      {ambience && alive && (
        <label className="volume">
          Volume
          <input type="range" min={0} max={100} step={5} value={Math.round(ambienceVolume * 100)} onChange={(e) => set({ ambienceVolume: Number(e.target.value) / 100 })} />
          <output>{Math.round(ambienceVolume * 100)}%</output>
        </label>
      )}
    </section>
  );
}

/** The current table's settings, while a game is running. Only the host can change them. */
function LiveTable() {
  const phase = useStore((s) => s.game?.phase);
  const upkeep = useStore((s) => s.game?.settings.upkeep ?? false);
  const tableFlip = useStore((s) => s.game?.settings.tableFlip ?? false);
  const isHost = useStore((s) => !!s.game && s.me === s.game.hostId);
  if (!phase || phase === 'lobby') return null;
  return (
    <section>
      <h4>This table</h4>
      <Toggle
        checked={upkeep}
        disabled={!isHost}
        onChange={(v) => dispatch({ type: 'settings', settings: { upkeep: v } })}
        label="Stop in the upkeep step"
        hint={isHost ? 'Applies from the next step on, for everyone.' : 'Only the host can change this.'}
      />
      <Toggle
        checked={tableFlip}
        disabled={!isHost}
        onChange={(v) => dispatch({ type: 'settings', settings: { tableFlip: v } })}
        label="Allow table flips (╯°□°)╯︵ ┻━┻"
        hint={FLIP_HINT}
      />
    </section>
  );
}

function GameDefaults() {
  const [d, setD] = useState<Settings>(() => loadPrefs().gameDefaults);
  const update = (patch: Partial<Settings>) => {
    const next = { ...d, ...patch };
    setD(next);
    savePrefs({ gameDefaults: next });
  };
  return (
    <section>
      <h4>Defaults for tables you host</h4>
      <p className="muted small">New tables start with these. You can still change them in the lobby.</p>
      <label className="row-label">
        Starting life
        <select value={d.startingLife} onChange={(e) => update({ startingLife: Number(e.target.value) })}>
          {LIFE_TOTALS.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </label>
      <Toggle checked={d.upkeep} onChange={(v) => update({ upkeep: v })} label="Stop in the upkeep step" />
      <Toggle checked={d.tableFlip} onChange={(v) => update({ tableFlip: v })} label="Allow table flips (╯°□°)╯︵ ┻━┻" hint={FLIP_HINT} />
      <Toggle checked={d.autoDraw} onChange={(v) => update({ autoDraw: v })} label="Draw automatically after the upkeep step" hint="With the upkeep step off, each turn waits in the draw step: draw from your library, or press Next to skip." />
      <Toggle checked={d.freeMulligan} onChange={(v) => update({ freeMulligan: v })} label="First mulligan is free" />
    </section>
  );
}

function Toggle({
  checked,
  onChange,
  label,
  hint,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  hint?: string;
  disabled?: boolean;
}) {
  return (
    <label className={`toggle${disabled ? ' disabled' : ''}`}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className="switch" aria-hidden />
      <span className="toggle-text">
        {label}
        {hint && <small>{hint}</small>}
      </span>
    </label>
  );
}
