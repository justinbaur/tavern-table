# Tavern Table — architecture notes

A P2P Magic: The Gathering tabletop. Static React app, no backend.

## Commands
- `source ~/.nvm/nvm.sh && nvm use` first (Node 24, from `.nvmrc`)
- `npm run dev` · `npm test` (Mocha + Chai via tsx) · `npm run typecheck` · `npm run build`

## Layout
- `src/game/` is pure, framework-free logic that is unit-tested:
  - `types.ts`: the `GameState` model (plain JSON). A library's index 0 is its top card. In other piles, the last element is the top or most recent card.
  - `actions.ts`: the `Action` union. It is the only way state changes.
  - `reducer.ts`: a **deterministic** `reduce(state, envelope)`. It must never call `Math.random` or `Date`.
  - `resolve.ts`: runs on the host only. It fills in random or derived fields (shuffle orders, die results, tidy positions) before the reducer runs.
  - `host.ts`: `HostEngine`, which runs resolve, then reduce, and keeps the undo history (undo is a snapshot restore and only works when you made the latest undoable action).
  - `geometry.ts`: world and area layout. A card's x/y is **local to its controller's area**, so each viewer lays the areas out with themselves at the bottom-left. Each area is a playmat whose printed zones are in `MAT` (command, life, creatures, tokens, artifacts & enchantments, lands, library, graveyard, exile, step strip).
  - Cards that enter without an explicit position go to the row matching their type, and tokens go to the token zone (`autoSpot` in the reducer). `tidy` uses the same rows. Drag-and-drop stays free-form.
- `src/net/`: PeerJS transport.
  - The host is authoritative. Clients send `intent`s, and the host broadcasts resolved `action` envelopes with a `seq`.
  - A client that sees a seq gap asks for a `snapshot`.
  - Messages are framed or chunked as raw strings (`protocol.ts`) because of data-channel size limits.
  - Peer id = `tavern-table-v1-<ROOMCODE>`.
- `src/deck/`: `parse.ts` handles text lists and ManaBox CSV. `scryfall.ts` does a batch lookup through `/cards/collection` (75 per request), then falls back to a name-only lookup, then a fuzzy one.
- `src/store.ts`: the Zustand store, holding the network session, replicated `game`, and local UI state.
- `src/storage.ts`: localStorage for decks, prefs and host autosaves. The per-tab `clientId` lives in sessionStorage and is used to rejoin your seat.
- `src/ui/`:
  - `Table.tsx`: pan and zoom.
  - `PlayerArea.tsx`: header, piles, battlefield cards.
  - `drag.ts`: drag and drop, with drop targets marked by `data-drop`.
  - `menus.ts`, `ops.ts` and `hotkeys.ts`: card actions.
  - `Hud.tsx` and `Panels.tsx`: the overlays.

## Rules of thumb
- New game features go in this order: `Action` variant, reducer case (plus resolve if it's random), test in `test/game.test.ts`, then UI.
- Moves into non-battlefield zones always go to the card's **owner**. Tokens that leave the battlefield are deleted.
- The log is append-only, and hidden-zone moves must not leak card names (see `move` in the reducer).
- ManaBox share URLs are not supported, because they have no CORS headers. The deck is embedded as Astro island props in the HTML, so a v2 fix needs a proxy such as a Cloudflare Worker.
