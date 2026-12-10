// Import (paste / CSV file), review and save decks to the browser.

import { useMemo, useRef, useState } from 'react';
import { parseAny } from '../deck/parse';
import { resolveDeck, type ResolveProgress } from '../deck/scryfall';
import type { Deck, DeckSection } from '../game/types';
import { deleteDeck, listDecks, saveDeck, type SavedDeck } from '../storage';
import { CardImage } from './CardFace';

export function deckSummary(deck: Deck) {
  const count = (sec: DeckSection) => deck.entries.filter((e) => e.section === sec).reduce((n, e) => n + e.qty, 0);
  const commanders = deck.entries
    .filter((e) => e.section === 'commander')
    .map((e) => deck.defs.find((d) => d.id === e.defId)?.name ?? '?');
  return {
    main: count('main'),
    commander: count('commander'),
    side: count('side'),
    planar: count('planar'),
    tokens: deck.entries.filter((e) => e.section === 'token').length,
    commanders,
  };
}

export function DeckManager({ onUse, activeId }: { onUse?: (s: SavedDeck) => void; activeId?: string | null }) {
  const [decks, setDecks] = useState(listDecks);
  const [mode, setMode] = useState<'list' | 'import' | { review: Deck; id?: string; problems: string[] }>(() =>
    listDecks().length ? 'list' : 'import',
  );
  const refresh = () => setDecks(listDecks());

  if (mode === 'import') {
    return (
      <ImportPanel
        onCancel={decks.length ? () => setMode('list') : undefined}
        onResolved={(deck, problems) => setMode({ review: deck, problems })}
      />
    );
  }
  if (typeof mode === 'object') {
    return (
      <DeckReview
        deck={mode.review}
        problems={mode.problems}
        onCancel={() => setMode('list')}
        onSave={(deck) => {
          const saved = saveDeck(deck, mode.id);
          if (!saved) alert('Could not save — browser storage may be full or disabled.');
          refresh();
          setMode('list');
          if (saved && onUse) onUse(saved);
        }}
      />
    );
  }
  return (
    <div className="deck-list">
      <div className="row">
        <h3>Your decks</h3>
        <div className="spacer" />
        <button className="primary" onClick={() => setMode('import')}>
          + Import deck
        </button>
      </div>
      {decks.length === 0 && <p className="muted">No saved decks yet.</p>}
      <ul>
        {decks.map((s) => {
          const sum = deckSummary(s.deck);
          return (
            <li key={s.id} className={activeId === s.id ? 'active' : ''}>
              <div className="deck-info">
                <strong>{s.deck.name}</strong>
                <span className="muted">
                  {sum.commanders.length ? sum.commanders.join(' & ') + ' · ' : ''}
                  {sum.main + sum.commander} cards
                  {sum.planar ? ` · ${sum.planar} planes` : ''}
                  {sum.tokens ? ` · ${sum.tokens} tokens` : ''}
                </span>
              </div>
              {onUse && (
                <button className={activeId === s.id ? 'primary' : ''} onClick={() => onUse(s)}>
                  {activeId === s.id ? '✓ Selected' : 'Use'}
                </button>
              )}
              <button onClick={() => setMode({ review: s.deck, id: s.id, problems: [] })}>Edit</button>
              <button
                className="danger"
                onClick={() => {
                  if (confirm(`Delete "${s.deck.name}"?`)) {
                    deleteDeck(s.id);
                    refresh();
                  }
                }}
              >
                Delete
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const PLACEHOLDER = `Commander
1 Atraxa, Praetors' Voice

Deck
1 Sol Ring (C21) 263
1 Arcane Signet
10 Forest
...

Tokens
1 Treasure
1 Goblin 1/1

Paste a list from ManaBox (Share → Export as Text), Moxfield, Archidekt or Arena.`;

function ImportPanel({ onResolved, onCancel }: { onResolved: (d: Deck, problems: string[]) => void; onCancel?: () => void }) {
  const [name, setName] = useState('');
  const [text, setText] = useState('');
  const [progress, setProgress] = useState<ResolveProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const isManaboxUrl = /manabox\.app\/decks\//i.test(text);

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    setText(await f.text());
    if (!name) setName(f.name.replace(/\.(csv|txt)$/i, '').slice(0, 100));
  };

  const run = async () => {
    setError(null);
    const { lines, errors } = parseAny(text);
    if (!lines.length) {
      setError(errors[0] ?? 'No cards found in that list.');
      return;
    }
    setProgress({ done: 0, total: lines.length });
    try {
      const { deck, problems } = await resolveDeck(name.trim() || 'Untitled deck', lines, setProgress);
      onResolved(deck, [...errors, ...problems]);
    } catch (e) {
      setError(e instanceof Error ? `Scryfall lookup failed: ${e.message}` : 'Scryfall lookup failed');
    } finally {
      setProgress(null);
    }
  };

  return (
    <div className="import">
      <div className="row">
        <h3>Import a deck</h3>
        <div className="spacer" />
        {onCancel && <button onClick={onCancel}>Back</button>}
      </div>
      <input placeholder="Deck name" maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
      <textarea placeholder={PLACEHOLDER} value={text} onChange={(e) => setText(e.target.value)} rows={12} spellCheck={false} />
      {isManaboxUrl && (
        <p className="warn">
          ManaBox share links aren't supported yet. In ManaBox, open the deck → Share → Export, then paste the text or upload the CSV.
        </p>
      )}
      <div className="row">
        <input ref={fileRef} type="file" accept=".csv,.txt,text/csv,text/plain" hidden onChange={(e) => onFile(e.target.files?.[0])} />
        <button onClick={() => fileRef.current?.click()}>Upload CSV / TXT…</button>
        <div className="spacer" />
        <button className="primary" disabled={!text.trim() || !!progress || isManaboxUrl} onClick={run}>
          {progress ? `Looking up cards… ${progress.done}/${progress.total}` : 'Import'}
        </button>
      </div>
      {error && <p className="error">{error}</p>}
    </div>
  );
}

const SECTION_LABEL: Record<DeckSection, string> = {
  commander: 'Commander',
  main: 'Deck',
  side: 'Sideboard',
  planar: 'Planes',
  token: 'Tokens',
};

function DeckReview({
  deck: initial,
  problems,
  onSave,
  onCancel,
}: {
  deck: Deck;
  problems: string[];
  onSave: (d: Deck) => void;
  onCancel: () => void;
}) {
  const [deck, setDeck] = useState(initial);
  const sum = deckSummary(deck);
  const defs = useMemo(() => new Map(deck.defs.map((d) => [d.id, d])), [deck.defs]);

  const setSection = (defId: string, from: DeckSection, to: DeckSection) => {
    setDeck((d) => {
      const entries = d.entries.map((e) => ({ ...e }));
      const src = entries.find((e) => e.defId === defId && e.section === from);
      if (!src) return d;
      src.qty -= 1;
      const dst = entries.find((e) => e.defId === defId && e.section === to);
      if (dst) dst.qty += 1;
      else entries.push({ defId, qty: 1, section: to });
      return { ...d, entries: entries.filter((e) => e.qty > 0) };
    });
  };

  const removeEntry = (defId: string, section: DeckSection) =>
    setDeck((d) => ({ ...d, entries: d.entries.filter((e) => !(e.defId === defId && e.section === section)) }));

  const bySection = (sec: DeckSection) =>
    deck.entries
      .filter((e) => e.section === sec)
      .map((e) => ({ ...e, def: defs.get(e.defId)! }))
      .filter((e) => e.def)
      .sort((a, b) => a.def.name.localeCompare(b.def.name));

  const isCandidate = (typeLine: string) => /Legendary/.test(typeLine) && /(Creature|Planeswalker|Background)/.test(typeLine);

  return (
    <div className="review">
      <div className="row">
        <input value={deck.name} onChange={(e) => setDeck({ ...deck, name: e.target.value })} className="deck-name" maxLength={100} />
        <div className="spacer" />
        <button onClick={onCancel}>Cancel</button>
        <button className="primary" onClick={() => onSave(deck)}>
          Save deck
        </button>
      </div>
      <p className="muted">
        {sum.commander} commander · {sum.main} in library{sum.side ? ` · ${sum.side} sideboard` : ''}
        {sum.planar ? ` · ${sum.planar} planes` : ''}
        {sum.tokens ? ` · ${sum.tokens} tokens` : ''}
        {sum.commander > 0 && sum.main + sum.commander !== 100 && <span className="warn"> — Commander decks are usually 100 cards</span>}
      </p>
      {sum.commander === 0 && (
        <p className="warn">No commander set. Click ★ next to a card below to make it your commander (it will start in the command zone).</p>
      )}
      {problems.length > 0 && (
        <details className="problems" open>
          <summary>{problems.length} line(s) could not be imported</summary>
          <ul>
            {problems.map((p, i) => (
              <li key={i}>{p}</li>
            ))}
          </ul>
        </details>
      )}
      <div className="review-sections">
        {(['commander', 'main', 'planar', 'token', 'side'] as DeckSection[]).map((sec) => {
          const rows = bySection(sec);
          if (!rows.length) return null;
          return (
            <section key={sec}>
              <h4>{SECTION_LABEL[sec]}</h4>
              <ul>
                {rows.map((r) => (
                  <li key={r.defId} className="review-row">
                    <span className="qty">{sec === 'token' ? '' : r.qty}</span>
                    <span className="thumb">
                      <CardImage def={r.def} />
                    </span>
                    <span className="name">{r.def.name}</span>
                    {sec === 'main' && (
                      <button
                        className={`star${isCandidate(r.def.typeLine) ? ' candidate' : ''}`}
                        title="Make commander"
                        onClick={() => setSection(r.defId, 'main', 'commander')}
                      >
                        ★
                      </button>
                    )}
                    {sec === 'commander' && (
                      <button title="Move to deck" onClick={() => setSection(r.defId, 'commander', 'main')}>
                        ↓
                      </button>
                    )}
                    {sec === 'token' && (
                      <button title="Remove token" onClick={() => removeEntry(r.defId, 'token')}>
                        ✕
                      </button>
                    )}
                    {sec === 'side' && (
                      <button title="Move to deck" onClick={() => setSection(r.defId, 'side', 'main')}>
                        ↑
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}
