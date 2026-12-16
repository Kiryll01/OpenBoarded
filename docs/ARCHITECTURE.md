# Architecture

How OpenBoarded works: a **universal engine** that runs **downloadable game packs**.

This document describes the system **as it is built today**, and marks the parts that are still target shape. Recorded decisions live in [DECISIONS.md](../DECISIONS.md); the roadmap lives in [PLAN.md](../PLAN.md).

---

## The idea in one paragraph

OpenBoarded is the rules brain for tabletop games. An author describes a game as a **pack** — YAML files for rules and data, plus optional TypeScript for the parts YAML cannot say yet. A player (or a website, a bot, a Unity client) loads that pack into **one engine**. The engine never grows a new package when someone invents a new genre; packs carry the genre, the engine carries the vocabulary.

```
┌─────────────┐     ┌──────────────────┐     ┌─────────────────────┐
│  Pack hub   │────▶│  Game pack       │────▶│  OpenBoarded engine │
│  (website,  │     │  YAML + optional │     │  parse · check ·    │
│   later)    │     │  TS scripts      │     │  run · views        │
└─────────────┘     └──────────────────┘     └──────────┬──────────┘
                                                        │
                         terminal · browser · Unity · bot · tests
```

---

## Three layers

| Layer | Lives in | Contains | Must not contain |
|---|---|---|---|
| **Engine** | `packages/core` | Interpreter, primitives, events, RNG, views, pack loader, flow runner, sandbox | Genre rules, card lists, "Warrior", dungeon scoring |
| **Client** | `packages/cli` | How a human or bot *answers* decisions; terminal rendering | Game logic |
| **Pack** | `packs/games/<id>/` (sibling of the repo) | Manifest, rules YAML, card data, optional scripts, bot/view hints | Forks of the engine |

The rule that keeps the architecture honest: **nothing named after a genre belongs under `packages/`.** A reusable *mechanic* (decks, dice, graph connectivity) becomes an engine primitive; a one-game quirk becomes a pack script. See [D25](../DECISIONS.md#d25--engine-vs-game-packs) and [D27](../DECISIONS.md#d27--what-belongs-in-packages).

---

## Component map (as built)

### `packages/core` — the engine

| Module | What it does |
|---|---|
| `types/` | The **ten core concepts** (Entity, Space, Stat, Rule, Flow, Action, Effect, Window, Deal, Trigger) plus decisions, state, events, diagnostics, winner shapes. Pure type definitions — no logic. See [D3](../DECISIONS.md#d3--ten-core-concepts). |
| `pack/load.ts` | Reads `pack.yaml`, validates the manifest, checks the declared `engine:` semver range against `ENGINE_VERSION`, resolves entry and script paths. `runPackScripts()` executes pack scripts in a `node:vm` sandbox. |
| `loader.ts` | Two-stage pipeline for `game.yaml`: **parse** YAML into a `GameDefinition` (spaces, stats, rules, entities, flow, subflows, constraints, triggers, end condition), collecting structured diagnostics; **check** every effect AST against the primitive registry. Throws a `LoadError` with all errors at once. |
| `constants.ts` | The free-form `constants:` section of `game.yaml` (nested numbers, label tables, thresholds). Kept verbatim on `GameDefinition.constants`; scripts read it with `constantAt(definition, 'a.b')` (throws if absent, never defaulted in code), YAML expressions with `constants.a.b`. Rule numbers and tables belong here (or in `rules:` / `stats:`), not in pack scripts. |
| `parser/` | Text expressions like `draw(2, door_deck)` → `EffectNode` AST, and YAML mappings → AST. |
| `checker/` | Static validation: unknown primitives, wrong argument types, arity. Attaches suggestions ("did you mean …") to diagnostics. |
| `primitives/` | The **registry** — the only place real meaning lives ([D4](../DECISIONS.md#d4--the-engine-is-an-interpreter-not-ai)). `builtins.ts` registers ~35 built-ins (`move`, `gain`, `choose`, `modify`, `roll`, `shuffle`, `recycle`, `draw`, `deal`, `reveal`, queries like `count`/`filter`/`sum`/`any`/`all`, board helpers like `winningLines`/`connected`/`longestPath`, …). `flow/primitives.ts` adds flow control (`start`, `end_game`, `skip`, `reverse`, `last_round`). Packs add more via `definePrimitive()`. The generic rule vocabulary is one module per concern with one name per primitive (see the `primitives/{logic,lists,game-ops,space-ops,entities}.ts` row); per-player spaces are `<space>:<seatId>` (`zone(hand)`, `zones(hand)`) and any declared space can be a family of piles (`zone(supply, card)`); `reveal(space, to: seat)` is a private one-off reveal (shown in `PlayerView.revealed`); `choose(..., weight: item => n)` carries bot hints; `modify(..., until: next_own_turn)` expires when the seat's next turn starts. |
| `interpreter/` | Tree-walk evaluator. Dispatches each AST node kind to a registered strategy; calls primitives with a `PrimitiveContext` (state access, `emit`, `ask`, `getStat`, seeded RNG, `eval` for lambdas). `signals.ts` defines `PauseError` (needs a decision) and `FizzleSignal` (abort effect quietly). |
| `engine.ts` | The runtime core. Owns the authoritative `GameState`, runs effects, manages pause/resume via replay, fires triggers, evaluates the end condition, builds per-player views, handles undo checkpoints. |
| `events/` | Event sourcing ([D8](../DECISIONS.md#d8--event-sourcing)): every state change is an event emitted to the `EventLog`, which applies it to state. Triggers hook the dispatch. |
| `triggers/` | Registry for reactive rules. `after` triggers run following an event; `instead` triggers replace it. Re-entrancy guard prevents infinite loops. |
| `stats.ts` | Stats are **computed, never stored**: `base → set → add → multiply → clamp` ([D9](../DECISIONS.md#d9--modifier-layering-order)). Modifier persistence is per-modifier ([D24](../DECISIONS.md#d24--modifier-persistence-is-per-modifier-was-oq10)). |
| `flow/` | **`FlowGame`** — the YAML flow interpreter. Walks phases → turns → steps, offers step `options` as decisions, runs step `do:` effects, manages subflows, turn order (clockwise / counter-clockwise), skips, reverses, and last-round countdown. `flow/parse.ts` reads the `flow:` and `subflows:` sections of `game.yaml`. |
| `storyteller/` | The **storyteller / npc actor** ([D23](../DECISIONS.md#d23--storyteller-actor-was-oq9)). Parses the optional `storyteller:` (alias `npc:`) section; `StorytellerRunner` listens for flow boundaries (`round_started`, `turn_ended`, …) and engine events, rolls each flow's `chance` (or picks a weighted `table` entry), runs the effect with the storyteller as actor, and answers its own decisions from a declared `policy` (`random` or `scripted`) or, when the pack passes a `StorytellerBrain` to the engine, from that brain (it sees the full game state). It is not a seat: absent from players, turn order, decision routing and views. Never wins unless a flow says so (`end_game(<id>)`). `fire_trigger(name)` emits `custom:<name>` so triggers and other flows can chain. |
| Rule-writing features | `rules.x` idents, `mode: cooperative` with `end: { win_when, lose_when }`, `repeat:` on flow steps, and triggers with `chain:` (re-entrant up to a depth) and `on: name` for `custom:name`. |
| `bot/` | Bot hints and the optional richer bot view ([D20](../DECISIONS.md#d20--bot-interface-was-oq6)). Actions may carry `bot: { weight }` (a number or an expression); `FlowGame` evaluates it into `DecisionOption.weight`. `weightedBot({ seed, mode })` picks a legal action biased by those weights (seeded, deterministic) and is identical to `legalActionBot` when no option has a hint. A pack may add `bot: { view: { fields, reveal_hidden } }`; `BotController(..., { richView: true })` then receives a `BotView` (player view + `legalActions` + declared `info`). Hidden spaces stay redacted unless the pack sets `reveal_hidden`. |
| `play/session.ts` | The generic **drive loop**: given any `Playable` and a `Controller` per seat, ask → answer until the game ends. Ships `BotController`, `ScriptController`, and `legalActionBot` (pick first legal option). |
| `play/generator.ts` | **`GeneratorGame`** — an abstract base class for packs written in TypeScript: the pack's rules are a generator that `yield`s `DecisionRequest`s; the base class handles pause/resume. This is how the survey packs and the dungeon pack run today. |
| `play/view.ts` | Per-player **redacted views** ([D10](../DECISIONS.md#d10--hidden-information-via-per-player-views)): `public` spaces show full props, `owner` spaces show full props only to the owner, `hidden` spaces show count + type only. |
| `play/undo.ts` | Opt-in undo ([D18](../DECISIONS.md#d18--undo-is-opt-in-per-action-was-oq3)): an action flagged `undoable` saves a checkpoint before running; `undoLastAction()` restores state and RNG. |
| `board/` | Spatial helpers: grid (`cellIndex`, `winningLines`, `dropInColumn`) and graph (`adjacency`, `connected`, `longestPath`), plus first-class topologies (`topology.ts`: `hex` axial `radius(n)`/`rect(w,h)`, `grid`, `graph`, `vector_tree`) parsed from `board:` in game.yaml with tiles, edges and vertices addressable; YAML queries `neighbors`, `adjacentTiles/Vertices/Edges`, `distance`, `edgeEnds`, `boardTiles/Edges/Vertices`, and `longestPath`/`connected` accept edge ids. Boards are optional ([D22](../DECISIONS.md#d22--board-is-optional-was-oq8)). |
| `primitives/{logic,lists,game-ops,space-ops,entities}.ts`, `board/placement.ts` | Generic rule vocabulary for YAML, one name per primitive. `logic`: `add`/`sub`/`mul`/`div`/`floor`, `gt`/`gte`/`lt`/`lte`, `ne` (and `eq`), `not`, lazy `and`/`or`/`if`. `lists`: `first`/`last`/`pair`/`range`/`concat`/`reversed`/`contains`/`map`/`shuffled`/`top_by`. `game-ops`: `players`, `rule`, `round`, `log` (`{path}` and `{}` placeholders). `space-ops`: `zone`/`zones` (space instances), `contents`, `is_empty`, `entities`, `entitiesAt`, `occupied`, `ownerAt`, `spaceOf`, `owned_by`, `where`, `prop`, `typeProp`, `templates` (card-table rows). `entities`: `create` (one entity, or `n` copies, of a type or table row), `destroy`, `populate` (every table row of a type, `opaque: true` for hidden decks), `{stat: n}` costs (`afford`/`spend`). `board/placement.ts`: placement validated against the topology (`legalSpots`/`placeable`/`place`, with a per-entity-type `placement:` expression). Stats whose `base:` is an expression are derived (evaluated with `owner` bound). `forEach: "x in list"` + `do:` is a YAML loop; steps may `repeat_until` an option; `choose(..., player: p)` asks another seat. |
| `end-condition/` | Evaluates the `end:` section after every completed effect and normalizes the winner shape (player / team / draw / everyone). |
| `constraints/` | Parses and evaluates constraints — e.g. "deny `gain_level` when the result would be the winning level and the source is not a kill". Disabled options carry a human-readable reason. |
| `rng.ts` | `SeededRng` — deterministic PRNG with serializable state. Same seed + same answers ⇒ same game. |
| `sandbox/` | The API surface pack scripts see inside the `node:vm` context: `definePrimitive` and read-only accessors. No `import`, no `require`, no engine internals. |

### `packages/cli` — the terminal client

| File | What it does |
|---|---|
| `play.ts` | `npm run play -- <pack-dir>` — loads a pack, creates seats (you + bots clamped to the pack's `players` range), wires controllers, runs `drive()`, prints the winner. `--auto` lets bots play your seat too. |
| `check.ts` | `npm run check -- <pack-dir>` — validates the manifest and `game.yaml`, prints errors/warnings with file:line and hints. |
| `sim.ts` | `npm run sim -- <pack-dir> --runs 1000` — batch bot playthroughs; reports completion rate, average decisions, and a winner histogram. |
| `human.ts` / `menu.ts` | The interactive arrow-key menu. Pure terminal concern — it *answers* decisions, it never decides what is legal. |

### `games/` — the packs (content, not code packages)

Packs live **outside this repository**, in a sibling `boardsmith-packs/games/` directory next to the repo checkout. The separation is physical, not just a policy: the engine repo contains only `packages/` and docs. At runtime, pack scripts resolve `@boardsmith/core` through the `paths` mapping in the repo-root `tsconfig.json` (picked up by `tsx`); at typecheck time, `packs/games/tsconfig.json` carries its own mapping back into the engine source. Packs have no `node_modules` and no install step.

| Pack | Inspired by | How it runs today |
|---|---|---|
| `dungeon-crawl-like` | Munchkin-like (invented names) | Reference pack. CLI play uses the TypeScript `DungeonGame` (a `GeneratorGame`); the same rules also exist as `dungeon_*` primitives, and `flow.test.ts` proves `FlowGame` drives the YAML turn loop (prep → kick door → after door → charity). |
| `tic-tac-toe` | Tic-Tac-Toe | **Runs entirely from `game.yaml`** on `FlowGame`; scripts only register `ttt_*` primitives. |
| `hue-clash` | Uno-like | Runs from `game.yaml` on `FlowGame` via `scripts/flow.ts` (`hue_*` primitives); the older `GeneratorGame` version is kept for tests. |
| `court-whisper` | Love Letter-like | **Runs entirely from `game.yaml` + `cards/whispers.yaml`** on `FlowGame`: spawned deck, burn card, capacity-2 hands, public discards, redacted engine views, `must_play` Caution, per-rank effects through `apply`, targeting, `eliminate`, one-off `reveal(..., to:)` for Glance. `scripts/index.ts` only wires the engine to the CLI (no primitives, no view). |
| `rail-links` | Ticket to Ride-like | Flow interpreter, all rules in `game.yaml` (graph board, `pay`, `connected`, `last_round`, triggers); `scripts/` is a CLI shim only. |
| `containment` | Pandemic-like (co-op) | **Runs from `game.yaml`** on `FlowGame`: `mode: cooperative`, graph board (cities and edges are YAML), `repeat:` action step, `pay` cure gated by `when`, `give` share, chained outbreak triggers, `win_when`/`lose_when` ending in a shared win/loss. Scripts only load the pack, render the view and carry the bot's walking heuristic. |
| `dominion-like` | Dominion-like (invented names) | **Runs entirely from `game.yaml` + card tables** on `FlowGame`; no pack primitives (`scripts/index.ts` is CLI glue only). Windows host the action and buy phases; bot hints weight buys and plays. |
| `settlers-like` | Catan-like | **Runs entirely from `game.yaml` + `cards/*.yaml`** on `FlowGame` (hex board, placement rules, dice production, costs, trades as deals, bandit subflow, `longestPath` stat, VP end condition); `scripts/` only wires create/render/bot and registers no primitives. |

`examples/` — inside the same sibling `boardsmith-packs/` directory, outside the repo — holds the M0 Rage Potion demo (`npm run demo`), the dungeon playthrough script, and the cross-game survey harness (`npm run survey`, see [CROSS_GAME_SURVEY.md](./CROSS_GAME_SURVEY.md)).

---

## How a game runs, end to end

```
pack.yaml ──▶ 1. PACK LOAD ──▶ manifest OK? engine range OK?
game.yaml ──▶ 2. PARSE + CHECK ──▶ GameDefinition (validated ASTs)
cards/*.yaml ──▶ entity templates (tables)
scripts/*.ts ──▶ register pack primitives (Level 3, sandboxed)
                     │
                     ▼
              3. CREATE SESSION
        FlowGame (YAML flow)  or  GeneratorGame (TS rules)
                     │
                     ▼
              4. DRIVE LOOP ◀────────────────┐
        start() → pendingDecision?            │
             │ yes                            │
             ▼                                │
        controller.decide(view, request)      │
             │                                │
             ▼                                │
        submit(answer) ──▶ run effects ───────┘
             │                    (pauses again if it needs another answer)
             ▼
        5. END CHECK → winner / draw / shared win
```

1. **Pack load** (`pack/load.ts`): read the manifest, refuse the pack if its `engine:` range does not include this engine's version. This is what will make a public catalog safe.
2. **Parse + check** (`loader.ts`): turn `game.yaml` into a `GameDefinition`. Every effect string is parsed into an AST and statically checked against the primitive registry — a typo like `drwa(2, deck)` fails at load time with a suggestion, not mid-game.
3. **Session creation**: the pack (or the CLI) builds a `Playable`. Two flavors exist:
   - **`FlowGame`** — the engine interprets the `flow:` section directly. This is the target shape.
   - **`GeneratorGame`** — the pack's TypeScript rules yield decisions. This is the bridge that keeps packs playable while the YAML interpreter catches up.
4. **Drive loop** (`play/session.ts`): while there is a pending decision, find the controller for that seat, hand it the player's redacted view plus the request, and submit the answer back. Human, bot, and test controllers are interchangeable — the engine cannot tell the difference.
5. **Effect execution**: submitting an answer resumes the paused effect (see the next section). When an effect completes, the engine commits the answers to the decision log and evaluates the end condition.

---

## The decision protocol

The engine never calls `prompt()` and never waits on I/O. When rules need input, they produce a **`DecisionRequest`** — a typed, serializable question:

```
{ id: "d3", player: "you", kind: "chooseOne",
  prompt: "You: plays_or_draws",
  options: [ { value: ..., label: "Play red 4" },
             { value: ..., label: "Draw a card", disabled: true, reason: "..." } ] }
```

The client answers with a **`DecisionAnswer`** `{ id, player, value }`. That pair is the *entire* contract between engine and client ([D6](../DECISIONS.md#d6--decision-requests-the-communication-protocol)). A terminal menu, a web UI, a Unity scene, and a bot all implement the same one method: `decide(view, request) → value`.

Because disabled options carry reasons, clients can *show* why something is illegal instead of just hiding it.

---

## Pause / resume via replay

The most unusual mechanism in the engine ([D7](../DECISIONS.md#d7--pause--resume-via-replay)).

**Problem.** An effect like `bind: card, from: "choose(hand)", then: "ttt_place_mark(cell)"` needs to stop in the middle, ask a question, and continue later. JavaScript cannot serialize a suspended call stack.

**Solution.** Don't suspend — **replay**.

1. Before running an effect, the engine snapshots the full state and the RNG position.
2. It runs the AST. When a primitive calls `ctx.ask()`, the interpreter throws a `PauseError` carrying the `DecisionRequest`.
3. The engine restores the snapshot (state changes from the partial run are discarded) and returns the request to the host.
4. When the answer arrives, the engine restores the snapshot *again* and re-runs the **same AST from the top** — but this time the recorded answers are fed back: the first `ask()` returns answer #1 immediately, the second `ask()` returns answer #2, and so on, until the effect reaches an `ask()` with no recorded answer (pause again) or completes.

Consequences that fall out for free:

- **Determinism**: the same seed plus the same decision log always replays the same game.
- **No half-applied state**: a paused effect leaves zero residue; either the whole effect applies or none of it does.
- **Testability**: a playthrough test is just a seed and a list of answers.

The cost is that primitives must be pure with respect to outside I/O — they may only touch state through the context they are given. The `FizzleSignal` covers the "abort cleanly" case (e.g. `choose` with no options).

The same property gives saves: a save is the seed plus the answers, and loading replays them (`recordGame`, `loadSave`; format in [EMBEDDING.md](./EMBEDDING.md#save-and-load)).

---

## Events, triggers, and hidden information

- **Event sourcing** ([D8](../DECISIONS.md#d8--event-sourcing)): primitives never mutate state directly; they `emit` events (`entity_created`, `entity_moved`, `stat_modified`, `game_ended`, `custom:*`, …). The `EventLog` applies each event to state and appends it to the log. The log *is* the history — it feeds views, replays, and the decision log.
- **Triggers**: a trigger listens for an event (`on`), optionally guarded by `when`. Mode `after` runs its effect following the event; mode `instead` *replaces* the event's application (e.g. a reroll). A firing-guard set prevents a trigger from re-triggering itself infinitely. Triggers attached to entities stop firing when the entity is in a discard space.
- **Views** ([D10](../DECISIONS.md#d10--hidden-information-via-per-player-views)): `buildPlayerView` redacts the authoritative state per seat using each space's declared `visibility` (`public` / `owner` / `hidden`). Cheating by reading state is impossible for a client that only ever receives its view.
- **Stats** ([D9](../DECISIONS.md#d9--modifier-layering-order)): never stored, always computed: base → set → add → multiply → clamp. A modifier knows its source entity, its layer, and its own persistence rule — so "this bonus lasts while the race card is in play" and "this bonus is permanent" coexist without special cases.
- **Determinism**: all randomness flows through `SeededRng` (never `Math.random()`), whose state is part of every snapshot. Seed + decision log = exact replay, including shuffles and dice.

---

## The primitive registry: where meaning lives

The engine is an interpreter with no opinions about games ([D4](../DECISIONS.md#d4--the-engine-is-an-interpreter-not-ai)). Every verb the YAML can use — `move`, `draw`, `choose`, `roll`, `gain`, `filter`, `longestPath` — is a registered primitive with:

- a **parameter schema** (used by the checker at load time), and
- a **`run(ctx, args)`** function (called by the interpreter at runtime).

Level-3 pack scripts call the same `definePrimitive()` the built-ins use. YAML cannot tell whether `longestPath` came from the engine or from a pack script — which is exactly the point: packs extend the vocabulary without forking the engine, and anything reusable can later be promoted from a pack script into the engine unchanged.

---

## Pack format and the four author levels

A pack is a directory (in git) or, later, a downloadable archive:

```
my-pack/
  pack.yaml        # id, version, engine range, entry, players, scripts
  game.yaml        # spaces, stats, rules, entities, flow, windows, deals, end
  cards/*.yaml     # data tables (rows → entity templates)
  scripts/*.ts     # optional Level-3: definePrimitive(...) + CLI hooks
```

```yaml
# pack.yaml
id: dungeon-crawl-like
name: Dungeon-Crawl-like
version: 0.1.0
engine: ">=0.0.1 <0.2.0"     # refused outside this range
entry: game.yaml
players: { min: 3, max: 6 }
scripts: [scripts/index.ts]
license: MIT
```

Authors work at four levels ([D2](../DECISIONS.md#d2--four-levels-of-customization)); later levels include earlier ones:

| Level | What you write | Example |
|---|---|---|
| 0 — Wizard | `openboarded new` stub (planned) | — |
| 1 — Parameters | numbers and lists in YAML | hand limit, copies per card, VP to win |
| 2 — Rules language | flow, options, effects, constraints, triggers | tic-tac-toe's `game.yaml` |
| 3 — Pack scripts | sandboxed TypeScript registering primitives | `dungeon_*`, `hue_*`, `ttt_*` |

Level 3 is **first-class**, not a failure state. The constraints are: engine and future std modules must stay at Level 2, and a pack using Level 3 is never a reason to add `packages/<that-game>`.

---

## Current vs target

| Area | Status |
|---|---|
| Pack loading + engine-range check | **Done** (`loadPack`, semver) |
| `game.yaml` parse + check with diagnostics | **Done** (`loadGameYaml`, `check` CLI) |
| Decision protocol + drive loop + replay pause/resume | **Done** (all packs speak it) |
| Event log, triggers (`after`/`instead`), layered stats | **Done** |
| Per-player redacted views | **Done** |
| Seeded RNG + replay determinism | **Done** |
| Opt-in undo | **Done** |
| Constraints (e.g. kill-only win level) | **Done** |
| Flow interpreter (phases → turns → steps, options, subflows, turn order, skip/reverse/last-round) | **Done** — tic-tac-toe runs fully on it; hue-clash runs on it; dungeon's four turn steps run on it in tests |
| Dungeon CLI play path | Still the TypeScript `DungeonGame` (`GeneratorGame`); migration to YAML flow is Phase D |
| Windows (MTG-style stack) in the interpreter | Done (`windows/`, `FlowGame`): `open_window(name)`, LIFO frames, all-pass close, pass-reset, nesting |
| Deals in the interpreter | Specified in dungeon's `game.yaml`; **not yet executed** by the engine (dungeon implements them in TS) |
| Sandboxed script execution (`node:vm`) | Implemented in `runPackScripts`; the CLI currently imports pack entry scripts directly |
| `check` / `play` / `sim` CLI | **Done** |
| Catalog, `openboarded install`, checksums | Not started (Phase E) |
| `openboarded new` / `explain`, JSON Schema, Lua Level-3 | Not started (M3) |

---

## How to change the current structure

The phased plan (details in [PLAN.md](../PLAN.md)):

- **Phase A — Freeze the leak.** Done. New games are packs; no new genre packages.
- **Phase B — Extract what is generic.** Done. Drive loop, controllers, menu, table loader live in engine/CLI.
- **Phase C — Turn dungeon into a pack that still runs.** Done. `@boardsmith/dungeon` is gone; `boardsmith-packs/games/dungeon-crawl-like` (outside the repo) is a pack.
- **Phase D — Replace scripts with YAML as primitives land.** In progress. The flow interpreter exists and already runs two packs end-to-end; each remaining hand-written rule (windows, deals, combat resolution) is a backlog item to lift into primitives, then delete from the pack scripts.
- **Phase E — Catalog.** After packs install from a path. A website is a *client* of the pack format, not part of the engine.

---

## Requirements (for the engine to match this shape)

Functional:

1. Load a pack from a directory by `pack.yaml`. ✅
2. Refuse packs that declare an incompatible `engine` range. ✅
3. Parse and type-check `game.yaml` (and listed card files) before run. ✅
4. Execute until a decision, emit a typed request, resume on an answer (replay). ✅
5. Give each seat a redacted view. ✅
6. Run with a human controller, a legal-action bot, or a scripted test controller — same pack. ✅
7. Load optional pack scripts into a sandbox; they may only `definePrimitive` and read documented engine APIs. ✅ (implemented; CLI adoption pending)
8. Recycle / shuffle using `SeededRng` so a seed plus a decision log replays. ✅

Non-functional:

9. A second pack must not require a new `packages/` entry. ✅ (six packs, still only `core` + `cli`)
10. Engine releases are semver; packs depend on a range, not a git sha. ✅
11. Reference packs use invented names and wording (IP). ✅

Explicitly not required of the engine:

- Hosting the website
- Rendering art
- Knowing what a "dungeon" is
- Shipping network play in the first pack-format release (transport is a client)

---

## Why the ten concepts still matter

The pack language is not "write a unique DSL per genre." It is ten ideas, reused:

- A Warrior class and a Catan harbor are both an **entity that overrides a named rule**.
- Munchkin help-for-treasure and Catan trades are both a **deal** (different settlement timing).
- Combat interference and "responses before a move resolves" are both a **window** on a stack.

That is the unification. Genre packages duplicate it. Packs compose it.
