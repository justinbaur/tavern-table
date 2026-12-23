# src/bot — AI players

They run only in the host's browser.

- **Two ways to play.** A provider with `guided: true` (every local model), or no usable provider at all, gets **guided play**. Any other provider (the Claude API) plays the turn itself through the tools (`BotDriver.loop`).
- **Guided play** (`autopilot.ts` + `guided.ts`): code makes the standard plays, and the model gets a short multiple-choice question only when there is a real choice.
  - `autopilot.ts` is pure: which land, which spells use the mana best (`spellLines`), removal targets, attacks, planeswalker and spare-mana abilities. `guided.ts` (`GuidedPlay`) carries them out through `runTool`, so the tool checks below still apply.
  - The model is asked about: spell lines that use nearly the same mana, removal targets (or holding), whom to attack with several opponents, planeswalker abilities, and what to say in chat.
  - **Options must all be reasonable, best first.** Measured on qwen3.5:2b, a tiny model picks option 1 most of the time and gets clear-cut questions wrong about as often as chance. So never list a bad option, and put the standard play first: option 1 is also what happens when the model is down, slow (`LIMITS.askMs`) or answers nonsense.
  - Card text: `fullyCovered` lines run in code. Lines that need an opponent's card are announced in chat with a target. Anything else goes to `hardCard`, a tool loop of at most 3 steps about that one card. If nothing came of it, the bot says so in chat.
    - `lineRoute` (`autopilot.ts`) decides which of these a line gets. A new kind of text belongs there.
    - The bot's own part of an effect on others ("…and you gain 2 life") is `ownHalf` (`effects.ts`). It returns nothing when the amount depends on something it can't work out.
  - **Choosing modes.** `modesOf` reads the options under a "choose one —" line, and `goodModes` rates those worth taking now. Casting a modal spell needs one good option; an ability that must choose (`any`) also takes small targets and text for the model. The bot says what it chose. A modal spell without a target to hit is cast after everything else.
  - **When creatures die** (`triggers.ts`). Nobody announces deaths, so the driver compares the board before and after each change (`watchDeaths`) and queues what triggers on them (`deathTriggers`), including for cards that died together.
    - Tokens are deleted wherever they go, so the reducer logs where they were headed (`LogEntry.tokensTo`).
    - An undo or take-back isn't a death, and drops triggers from what was undone that haven't been carried out.
    - Several deaths at once are one play ("Blood Artist (3 times)"). `GuidedPlay.triggers` runs them between the bot's own plays; otherwise they get a `trigger` job. For a bot on the Claude API, code does them too.
    - `deathTrigger` returns null for conditions it can't check ("with power 4 or greater", "equipped creature"), and then nothing happens.
  - A permanent the bot has asked someone to deal with isn't targeted again in the same run (`aimed`), since they may take a while to move it.
  - `cardFates` (`combat.ts`) reads "your Bear dies" from chat and moves the card, since only the bot may move its own cards.
  - **Blocking** (`blocks.ts`, `GuidedPlay.block`): triggered by an `attack` log entry on the bot, or by chat from the active player (`declaredInChat`: "attack Grimble with Bear"; no names means their tapped creatures).
    - `fight` simulates combat with the usual keywords. `blockPlans` gives at most two plans: with even-or-better trades, then only free blocks. It chump-blocks only to survive. The model is asked only when the two differ.
    - The bot announces its blocks, leaves time for tricks (`trickWindow`: about 5 s, or until "done" after someone says "wait"), then works the fight out again from the board as it is and applies only its own side: its life, commander damage and dead creatures. It tells the attacker which of theirs die.
    - A bot attacking a bot is answered inside `combatResult`, because only one job runs at a time.
    - Every AI player blocks this way. One on the Claude API uses the standard block and is never asked.
  - Known gaps: it can't see bonuses that aren't on the card (an anthem's +1/+1, unless marked with counters), and never casts counterspells, pump spells or X spells, or uses abilities it can't fully read. Of "whenever" abilities it only knows deaths: attacking, casting, landfall and other arrivals are still ignored (`npm run ai:coverage` lists them).
  - Prompts are around 150 tokens and never include the hand, except for the spells on offer and in `hardCard`.
- **Seats.** The `addBot` action (host only, lobby only) seats a `Player` with `bot: true`, a `bot:<id>` seat key that no connection can claim, and `botVia`, which says where its model runs for the notice every player sees (`ui/BotUi.tsx` `BotNotice`). Remove a bot with `kick`.
- **Acting.** The host acts for a bot through `NetHost.runAs` (store `actAsBot`), so its actions get the usual validation, hands-off rules, log and undo. Bots count as online.
- `view.ts` builds the text briefing the model reads, from structured state; nothing is read visually.
  - It shows only what the bot's seat may see: no other hands, no libraries, no face-down cards it doesn't control. Tests check this.
  - Cards get handles like `H3` / `B3`. The number stays the same for a whole run (`HandleBook`); the letter is the card's current zone.
- `tools.ts` holds provider-neutral tool schemas plus `runTool`, which maps each call onto existing actions.
  - Errors come back as text for the model.
  - Combat is chat only: `attack` taps the attackers and announces it, and defenders handle blocks and damage. The driver then waits for them (`combatResult`): until they say "done", go quiet after acting, or `LIMITS.combatWaitPolls` runs out. `combat.ts` describes the result from the life change, lost attackers and log. An unanswered attack is reported at the start of the bot's next run. Find log entries by `seq`, never by index, because the log is trimmed.
  - `attackPlan` (`options.ts`) picks the target and sorts attackers into safe and risky (a blocker would kill it and survive). It only knows P/T, flying/reach, deathtouch and defender.
  - `effects.ts` reads a played card's text and suggests tool calls (tokens, draws, counters, life, library searches). `turnTriggers` lists the bot's own beginning-of-step abilities in the turn intro. Where a searched card goes and whether a card enters tapped come from its text, never from the model.
  - Instants and sorceries go to the graveyard.
  - **The tools enforce the basics for the bot only**, because small models can't keep the rules in their heads. Each turn's `TurnMemo` (`options.ts`, shared by every run in that turn) tracks the land drop and new arrivals. The checks:
    - one land per turn, in its own main step;
    - creatures and sorceries only in its main steps, and only instant-speed cards off-turn;
    - `play_card` pays by tapping lands and permanents with a plain `{T}: Add …` ability (`mana.ts` `manaSources` / `payWith`; X = 0, creatures that just arrived are left out) and refuses what it can't afford, unless `already_paid`. From the command zone it adds the commander tax (`costNow`) and raises the player's `tax` counter, which people keep by hand;
    - creatures that arrived this turn can't attack unless they have haste, and there is one attack per turn;
    - `draw` and `search_library` need a `because` card whose text says to do that (the turn's draw is done in code);
    - `move_card` won't put cards onto the battlefield.
    None of this applies to people, so the rule against enforcing summoning sickness on the board still stands.
  - `optionsText` ("What you can do now": land first, affordable spells, ready attackers) ends the briefing and every successful play.
  - `pass_turn` is turned back once per kind of move that `movesLeft` still finds (land, affordable spell or commander, safe attack; `TurnMemo.nudged`), and once for card effects it skipped (`TurnMemo.owed`). `next_step` out of combat is turned back the same way for an unused attack. Asking again goes through. A reply with no tool call on its own turn gets the same nudge from the driver (`unfinished`).
  - The driver traces every step to the host's console (`[AI <name>] …`).
  - Each job gets only its tools (`toolsFor`). The system prompt opens with a short MTG primer and a turn checklist.
- **Taking back a play** (host's top bar, "↶ Grimble's play"; `BotDriver.takeBack`, `HostEngine.takeBack`).
  - A play is everything from one `ctx.begin(what, ban)` to the next: paying, casting, and the card's effects. Its actions share a play id in the undo history. Every new kind of bot play must call `begin`, or it becomes part of the play before it.
  - It only works while an AI play is the last thing in the history. Actions with no play id (the turn's draw, next step, passing) go back along with the play before them, so it still works after the bot passed.
  - It restores the game and the `TurnMemo`s from before the play, and re-queues the bot's turn. `epoch` goes up, which makes every run from before stale: their actions are refused and late model answers ignored.
  - `TurnMemo.banned` keeps the play from being made again that turn. It is shared between memo copies on purpose, so going back further doesn't forget it.
  - Blocks that are taken back aren't redone; people settle that combat by hand.
- `driver.ts` (`BotDriver`) has five triggers: the bot's turn, an attack on it or a death that sets off its cards (both before anything else queued), a person's chat line that names it, and the chance to respond on others' combat/end steps.
  - Responses also depend on the reaction setting, and are queued only if there's something to do: `hasResponse` for guided play (a castable instant with a worthwhile target, or spare mana at the end step), `canRespond` otherwise.
  - A bot that loses on its own turn still has to pass it (`out` job, after a few seconds in case the host corrects its life), or the table waits for it forever.
  - Mulligans (keep 2–5 lands, otherwise mulligan once) and the turn's draw are done in code.
  - One model loop runs at a time, with caps (`LIMITS`). If the model leaves its turn hanging, the driver passes it.
  - Host pause: ☰ → Pause AI players.
- **Providers** (`providers/`):
  - `anthropic.ts` uses the official `@anthropic-ai/sdk`, loaded with a dynamic import so it's its own chunk. The default model is `claude-haiku-5-5`. It sends no thinking/effort params so any model works, and adds `fallbacks: 'default'` only for models that accept it.
  - `openaiCompat.ts` POSTs `{baseUrl}/v1/chat/completions` for Ollama, LM Studio and llama.cpp. It always sends `reasoning_effort: 'none'` and a `max_tokens` cap: with thinking on and no cap, qwen3.5:2b once ran for over 5 minutes on one turn. Answers are held to a JSON schema. A server that refuses one of these fields gets the request again without it.
  - The settings, including the API key, live in their own localStorage key `tt:bot`: never in prefs, saves, game state or the network.
- **Ollama** needs the site's origin allowed: `OLLAMA_ORIGINS=<site origin> ollama serve`. Guided prompts fit the default 4096-token context.
- **CSP.** The production CSP allows `https://api.anthropic.com` plus `http://localhost:*` and `http://127.0.0.1:*`. A model server on another LAN machine would need its own `connect-src` entry.

## Tools (`tools/`)
Command line only, never imported by the site. They run the bot's own code, so they follow it as it changes. Both take decklist files in any format the app imports, or use the samples in `tools/decks/`. Cards are looked up on Scryfall once and kept in `node_modules/.cache` (card text is Wizards', so never commit it).
- `npm run ai:coverage -- [--cards] [--json] [decks…]`: what the bot does with each card, line by line, and what holds most cards back. Use it to choose what to teach the bot next.
  - It classifies lines with `lineRoute` and `spareAbility` (`autopilot.ts`), `playText` and `isTurnTrigger` (`effects.ts`). `GuidedPlay.resolve` uses `lineRoute` too. When the bot learns a new kind of text, teach it there, then remove the matching case from `tools/ai/coverage.ts`.
  - The `wrong` and `ignored` cases describe known gaps by hand (end-step timing, other triggers). They need removing when the gap is fixed.
- `npm run ai:sim -- --players first,model [--rounds n] [--seconds n] [decks…]`: whole games between bots with the real `BotDriver` and `HostEngine`. `first` is what happens with no model, `random` picks any option.
  - A round plays the same shuffles with the players swapped through every seat and deck, so only the difference between players counts. Identical players always come out exactly even.
  - `judge` (`tools/ai/sim.ts`) stands in for the people who carry out a bot's requests. At a real table nobody does that for a bot automatically: a bot's removal on another bot needs the host's `correct`.
  - Win rates need a few hundred games. Trust the printed range, not the percentage.
  - Games without a model take a fraction of a second. With qwen3.5:2b (2026-12-23, on the GPU) a question takes about 0.6 s but a card text the code can't read (`hardCard`) 7–8 s, so a game takes a minute or more and a win rate for a model is an overnight run; use `--trace --rounds 1` to look at its answers.
  - Measured 2026-12-23 on the sample decks: `first` against `random` came out even (142 to 138 of 288 games). So on those decks the guided questions, as asked now, hardly affect who wins. Teaching the code more card text matters more than a better model.
