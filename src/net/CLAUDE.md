# src/net — PeerJS transport

Security limits for this folder are in the root CLAUDE.md.

- The host is authoritative. Clients send `intent`s, and the host broadcasts resolved `action` envelopes with a `seq`.
- A client that sees a seq gap asks for a `snapshot`.
- Messages are framed or chunked as raw strings (`protocol.ts`) because of data-channel size limits.
- Peer id = `tavern-table-v1-<ROOMCODE>`.
- Reconnecting (`peer.ts`): both sides retry **forever** with a backoff (`backoff()` in `protocol.ts`: host 2 s→10 s, guest 1 s→5 s). Never add a retry cap: a host that gives up kills the room code for everyone.
  - The host always uses the same PeerJS **token** for a room (`hostToken(code)` in `storage.ts`). The broker gives a taken id to a socket with the matching token, so a reloaded host gets its code back at once. With a fresh token it would get `unavailable-id` until the broker expires the dead registration (about a minute).
  - A host peer that had opened is only *disconnected* when signaling drops, and `reconnect()` keeps its data channels. One that never opened is destroyed by PeerJS and is made anew (`scheduleRestart`).
  - Guest: a connection with no `welcome` within `CONNECT_TIMEOUT_MS` is abandoned. The broker can forward an offer to a dead host socket, and then nothing ever answers. The timer is re-armed while data arrives, so a big snapshot isn't cut off. Silence longer than `HOST_DEAD_MS` drops the link without waiting for WebRTC to notice. Signaling errors while linked only reconnect the signaling (`reconnectSignaling`) and never touch the data channel. Messages from any connection but the current one are ignored, and `dropConn()` detaches `this.conn` *before* closing it, because PeerJS emits `close` synchronously.
  - Host: a guest that misses `DEAD_MISSES` pings in a row is dropped (`pruneDead`), so stale links don't hold seats online or fill `MAX_CONNECTIONS`.
  - `reject` with `retry: true` is temporary (table busy, superseded attempt), and the guest keeps trying. Every other reject is final and sends them to Home.
  - `hello` carries `session` (random per `NetClient`) and `attempt` (counts up per connection). For the same session, a lower attempt can't unseat a higher one. Otherwise the newest arrival wins: a reconnect quietly replaces its old link, and a different tab gets "You joined this table from another tab".
- Latency (`latency.ts`): the host pings each guest every `PING_INTERVAL_MS`, and guests echo a `pong`. Pongs skip the rate limit, and only the outstanding id counts. `LinkTracker` keeps the median and worst round trip plus missed pings in a row, and reads direct vs relayed from `peerConnection.getStats()`. The host broadcasts every link as a `net` message (guests run it through `sanitizeLinks`). A guest that hears nothing for `HOST_SILENT_MS` flags the host seat (`hostSilent`). `ui/NetDot.tsx` draws the dot and label (`netQuality`: green < 150 ms, amber when slow or after a missed ping, red over 400 ms or after 3 misses) on the mat, the top-bar seats and the lobby. Every number is a guest's delay to the host, since all traffic goes through the host.
- Spectators (`hello` with `spectate: true`) get no seat and aren't in the game state.
  - The host keeps them as connections with a `watcher` name, up to `MAX_WATCHERS`. They can join mid-game, which players can't.
  - They get every update, ping and presence (`presence.watching` lists their names, shown as 👁 in the top bar and the lobby). Their intents are refused, except chat.
  - Client side, `spectating` in the store makes `dispatch` a no-op for anything but chat, `me` stays null (so `canSee` hides hands, libraries and face-down cards), and the UI hides the controls. Card and area menus are off; the ☰ menu passes `forSpectators`. Of the hotkeys only `LOOKING` works.
  - **Chat.** The host turns a spectator's `chat` into `watcherChat`, with the name they came in with. Like `join` it only works without an actor, so no player can send one. The log line has `from` and no `actor`, shows 👁 before the name (a spectator can pick a player's name), and costs `WATCHER_CHAT_COST` of the rate limit. AI players never answer, act on or read these: anything new that reads chat must skip lines without an actor.
  - Like everything else, hidden cards are still in the replicated state, so watching is not secrecy against someone reading the raw data.

## Seats, saves and reloads (`src/store.ts`, `src/storage.ts`)
- `src/store.ts`: the Zustand store, holding the network session, replicated `game`, and local UI state.
- `src/storage.ts`: localStorage for decks, prefs (including `gameDefaults`, the settings new hosted tables start with), host autosaves and host tokens.
- Seat identity is **per room in localStorage** (`seatId(code)`, map `tt:seats`, newest 20 rooms). The same browser reclaims its seat from any tab or after a restart by joining the same code. A room it hasn't seen starts from the per-tab `clientId` (sessionStorage). `adoptSeat` brings over the identity older versions kept only in `lastRoom.clientId`.
- To test two seats in one browser, add `?newseat` to the URL: that tab gets its own identity and leaves the map alone. A private window also works.
- `tt:active` (sessionStorage) is the room this tab is in. `main.tsx` calls `rejoin('reload')` on start, so a reload goes straight back to the table. `leave()` clears it, and so does a final reject. Home's Rejoin button uses `rejoin('last')`.
- The host autosave is debounced, and `flushSave()` writes it on `pagehide`, so a reloaded host resumes the latest state.
