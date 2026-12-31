# Tavern Table — architecture notes

A P2P Magic: The Gathering tabletop. Static React app, no backend.

Each folder below has its own CLAUDE.md with the details and the reasons behind them. Read it before changing that folder, and put new notes there. This file is only for what matters everywhere.

## Commands
- `source ~/.nvm/nvm.sh && nvm use` first (Node 24, from `.nvmrc`)
- `npm run dev` · `npm test` (Mocha + Chai via tsx) · `npm run typecheck` · `npm run build`
- AI player tools: `npm run ai:coverage` · `npm run ai:survey` · `npm run ai:sim` (see `src/bot/CLAUDE.md`)

## Map
- `src/game/`: the game state and the only code that changes it (`Action` → `resolve` on the host → `reduce`). Pure and deterministic.
- `src/net/`: PeerJS transport. The host is authoritative; guests send intents. Its notes also cover `src/store.ts` and `src/storage.ts` (seats, saves, reloads).
- `src/bot/`: AI players, run in the host's browser. Code makes the standard plays and a small local model answers short questions.
- `src/ui/`: React UI, camera, drag and drop, sounds and artwork.
- `src/deck/`: decklist parsing and Scryfall lookups.
- `src/rules/`: the rules glossary.
- `tools/`: command-line tools for developing the AI players. Not part of the site.
- `test/`: Mocha tests, one file per area.

## Security limits
Peers are untrusted, in both directions. Each rule below has an attack test in `test/security.test.ts` (the AI player one is in `test/bot.test.ts`).
- **Connections** (`peer.ts`). The host accepts only `serialization: 'raw'`. The connecting side picks the serialization, and PeerJS's other ones buffer without a limit before `Receiver` sees anything. Media calls are closed. Connections beyond `MAX_CONNECTIONS` are told "busy", and closed even if they never open.
- **Rate limit.** Messages that make the host send everyone a lot cost more (`messageCost`). `resync` is answered at most once per `RESYNC_GAP_MS`; one that comes too soon is answered late, never dropped, or the guest would stay out of date.
- **Card definitions are shared by id, and nobody may change another player's.** Always store them through `addDef` in the reducer: one that differs from what's there is kept under `<id>.<player>`. So use the id it returns, not `def.id`.
- **State can't grow without end.** Anything a player can add needs a cap: `MAX_TOKENS` and `MAX_TOKEN_KINDS` (counted by owner, so giving tokens away makes no room), `MAX_COUNTER_KINDS`, `MAX_ABILITIES`, `MAX_BOARD_DICE`, `LOG_LIMIT`, `MAX_CHAT` (generous on purpose: nobody's line should get cut off). Unused token definitions are dropped past `TOKEN_DEFS_KEPT`.
- **AI players.** Each chat line can be a model run, so `LIMITS.chatWaiting` and `LIMITS.chatPerMinute` (per person) cap them, well above what anyone types. `LIMITS.aimsPerMinute` does the same for spells pointed at them. They answer spectators too, but nothing a spectator says may move a card.
- **Seats and bans.** `watcherChat` and `takeSeat`, like `join`, only work without an actor, so only `NetHost` can make them. A spectator gets an AI player's seat only after the host says yes. Bans are per browser (its seat key), so a private window gets around one.
- **Guests check the host too.** `looksLikeState`, `looksLikeEnvelope`, `sanitizeOnline` and `messageText` (`protocol.ts`) run before anything reaches the store.
- **Dependencies.** `.npmrc` sets `min-release-age=7`, so npm skips releases less than a week old. For an urgent fix: `npm update <name> --min-release-age=0`. The deploy build runs without install scripts and with read-only permissions, and stops on a high-severity hole in what ships.

## Rules of thumb
- New game features go in this order: `Action` variant, reducer case (plus resolve if it's random), test in `test/game.test.ts`, then UI.
- Moves into non-battlefield zones always go to the card's **owner**. Tokens that leave the battlefield are deleted.
- **Hands off other players' boards.** `assertOwnBoard` in the reducer means you may only act on cards you control (battlefield) or own (other zones), tidy your own side, create tokens under your own control, and look at only your own library or hand. The one exception is the host's `correct` on an AI player's board. Life, player counters and commander damage stay open to anyone, and you may still give one of your own cards to another player. The UI mirrors this (`isMine`), but the reducer is what enforces it. Card identities are still in the replicated state, so this is not secrecy against someone reading the raw data.
- The log is append-only, and hidden-zone moves must not leak card names (see `move` in the reducer).
