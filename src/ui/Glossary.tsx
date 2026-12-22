// The rules glossary: plain-language definitions of Magic terms, each citing
// the Comprehensive Rules section it summarises. Opened from the ☰ menu,
// Shift+G, the help overlay or a term in a card preview.

import { useEffect, useRef, useState } from 'react';
import { GLOSSARY_CATEGORIES, RULES_DATE, RULES_URL, ruleLabel, searchGlossary, type GlossaryCategory } from '../rules/glossary';
import { useStore } from '../store';

/** Open the glossary, optionally searching for a term. */
export function openGlossary(query = '') {
  useStore.getState().set({ glossary: query });
}

export function Glossary() {
  const initial = useStore((s) => s.glossary);
  const set = useStore((s) => s.set);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<GlossaryCategory | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const open = initial !== null;
  const close = () => set({ glossary: null });

  // each opening starts from the term it was opened for
  useEffect(() => {
    if (!open) return;
    setQuery(initial ?? '');
    setCategory(null);
    setTimeout(() => input.current?.focus(), 0);
  }, [open, initial]);

  // Home and the lobby have no game hotkeys, so Escape is handled here too
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!open) return null;
  const entries = searchGlossary(query, category);

  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div className="dialog glossary no-wheel" role="dialog" aria-label="Rules glossary">
        <header>
          <strong>Rules glossary</strong>
          <div className="spacer" />
          <button onClick={close} aria-label="Close">
            ✕
          </button>
        </header>
        <div className="glossary-tools">
          <input
            ref={input}
            type="search"
            placeholder="Search terms, e.g. trample, scry, commander tax…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className="glossary-cats">
            <button className={category === null ? 'on' : ''} onClick={() => setCategory(null)}>
              All
            </button>
            {GLOSSARY_CATEGORIES.map((c) => (
              <button key={c} className={category === c ? 'on' : ''} onClick={() => setCategory(category === c ? null : c)}>
                {c}
              </button>
            ))}
          </div>
        </div>
        <dl className="glossary-list">
          {entries.map((e) => (
            <div key={e.term} className="glossary-entry">
              <dt>
                {e.term}
                <span className="glossary-rule" title={`Comprehensive Rules section ${e.rule}`}>
                  {ruleLabel(e)}
                </span>
              </dt>
              <dd>
                {e.text}
                {e.see?.length ? (
                  <span className="glossary-see">
                    {' '}
                    See also:{' '}
                    {e.see.map((t, i) => (
                      <span key={t}>
                        {i > 0 && ', '}
                        <button
                          className="link"
                          onClick={() => {
                            setCategory(null);
                            setQuery(t);
                          }}
                        >
                          {t}
                        </button>
                      </span>
                    ))}
                  </span>
                ) : null}
              </dd>
            </div>
          ))}
          {entries.length === 0 && <p className="muted">No term matches "{query}".</p>}
        </dl>
        <footer className="glossary-foot muted small">
          Short summaries, not the official wording. For the exact rules, see the{' '}
          <a href={RULES_URL} target="_blank" rel="noopener noreferrer">
            Magic: The Gathering Comprehensive Rules
          </a>{' '}
          (section numbers as of {RULES_DATE}).
        </footer>
      </div>
    </div>
  );
}
