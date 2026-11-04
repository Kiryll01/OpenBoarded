# Architecture Decisions

Recorded from the design conversation on 2026-10-23 to 2026-10-26.
Amended 2026-10-27: engine vs downloadable packs (D25–D27). Shape: [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md).

---

## D1 — What the project is

**Decision:** A headless, transport-agnostic board game **logic** library named **OpenBoarded**. No built-in UI, no design tools, no card templates. It is the "brain" that external clients (terminal, web app, Unity, bot, LLM) connect to.

**Rationale:** Existing tools (Tabletopia, Tabletop Simulator, BGA) own the visual and template space. No open-source project occupies the rules-logic layer that services can plug into.

**Scope confirmed:** Must handle casual games (Tic-tac-toe, Love Letter), economic/spatial games (Catan-like), and chaos/interaction-heavy games (Munchkin-like) with the same core and the same schema.

---

## D2 — Four levels of customization

Users should never hit a ceiling. Each level is a superset of the one above it.

| Level | Audience | Method |
|---|---|---|
| 0 — Wizard | Non-programmers | Pick concepts in a CLI; generates `game.yaml` |
| 1 — Parameters | Designers | Edit numbers in `game.yaml` (hand size, deck contents, point thresholds) |
| 2 — Rules language | Rule-savvy designers | Full YAML schema + expression language + effect primitives |
| 3 — Script modules | Developers | Sandboxed TypeScript (Lua after first release) that registers new primitives usable from YAML |

**Key constraint (amended by D25):** Engine code and std modules must stay expressible at Level 2 — if the *engine* needs Level 3 for a reusable mechanic, add a primitive instead. **Packs** may ship Level 3 TypeScript; that is a first-class author tool, not a failure of the language, and it is never a reason to add `packages/<genre>`.

---

## D3 — Ten core concepts

Every game, regardless of genre, is described only in these terms:

| # | Concept | Description |
|---|---|---|
| 1 | **Entity** | Anything that exists: player, card, piece, tile. Has a type, properties and tags |
| 2 | **Space** | Where entities live: deck, hand, slot, hex vertex. Has capacity, visibility and an `accepts` rule |
| 3 | **Stat** | A computed value: base + modifiers applied in a defined layering order |
| 4 | **Rule** | A named, overridable parameter of the game (e.g. `bank_ratio`, `tie_goes_to`) |
| 5 | **Flow** | Hierarchical state machine: game → round → phase → turn → step, plus sub-flows |
| 6 | **Action** | Something a player can do: has `timing`, `when`, `cost` and `effect` |
| 7 | **Effect** | Composition of primitives: `move`, `gain`, `pay`, `choose`, `modify`, etc. |
| 8 | **Window** | A timing point where actions with matching timing become legal. Closes when all pass |
| 9 | **Deal** | An offer between players with engine-enforced terms, immediate or conditional |
| 10 | **Trigger** | "When X happens, do Y." An `instead` trigger replaces the event |

**Key insight:** Catan harbors and Munchkin's Warrior class are the same mechanism (an entity that overrides a named rule for its owner). Catan trading and Munchkin's "help for treasure" are both `deal` with different settlement timing.

---

## D4 — The engine is an interpreter, not AI

**Decision:** The engine has zero understanding of game logic. It is a deterministic interpreter over a fixed vocabulary.

- ~50 **primitives** written in TypeScript: `move`, `gain`, `pay`, `choose`, `modify`, `roll`, `count`, `filter`, `longestPath`, `startSubflow`, `fizzle`, etc.
- A custom action is a sentence composed of those words — like Excel formulas.
- Labels like `berserk` or `kick_door` are for humans. Behavior comes only from primitives inside.

**Primitive vocabulary groups:**

| Group | Primitives |
|---|---|
| Read state | `count`, `filter`, `sum`, `any`, `all`, `neighbors`, `connected`, `longestPath` |
| Change state | `move`, `gain`, `pay`, `set`, `modify`, `create`, `destroy` |
| Ask players | `choose`, `chooseUpTo`, `order`, `confirm`, `offerDeal` |
| Control | `if`, `forEach`, `repeat`, `startSubflow`, `endTurn`, `fizzle` |
| Chance | `roll`, `shuffle`, `random` |
| Events | `emit`, `on`, `instead` |

---

## D5 — The pipeline

Every game runs the same five-stage pipeline:

```
YAML / JSON
     │
     ▼
1. PARSE       text → syntax tree (AST)
     │
     ▼
2. CHECK       type-check every node at load time, not at runtime
               — each primitive has a registered signature
               — clear error messages ("did you mean `strength`?")
     │
     ▼
3. RUNTIME LOOP (per event)
   ├─ a. LEGALITY     evaluate timing, when, cost, space.accepts for every card
   ├─ b. EXECUTE      walk the AST; call primitives; pause at `choose`
   ├─ c. EVENTS       primitives emit events; `instead` triggers may cancel/replace
   ├─ d. TRIGGERS     cards react to events in layering order
   └─ e. STATS        recompute base + modifiers (never stored, always derived)
```

---

## D6 — Decision requests: the communication protocol

The engine knows nothing about any UI. When it needs player input, it pauses and emits a typed **decision request**:

```jsonc
// engine → player
{ "type": "decision", "id": "d42", "player": "p2",
  "kind": "chooseCards", "from": "hand:p2", "min": 1, "max": 2,
  "prompt": "Discard up to 2 cards" }

// player → engine
{ "type": "answer", "id": "d42", "value": ["c17", "c03"] }
```

**Decision kinds** (aim to cover 95% of games):
`chooseOne`, `chooseMany`, `chooseCards`, `chooseTarget`, `chooseNumber`, `order`, `confirm`, `pass`

**Why this matters:** The same engine runs in a terminal, a web browser, Unity, a test harness, or against a bot. No adapter touches the rules.

---

## D7 — Pause / resume via replay

**Decision:** State recovery uses replay, not a serialized interpreter stack.

Because the engine is fully deterministic with seeded randomness, only the log of decisions is stored. To resume mid-action, re-run the action from the beginning, feeding in previously recorded answers until the open question is reached.

**Why:** Simpler than a serializable call stack. Replay also enables time travel, undo, and bug reproduction from a decision log.

**Undo:** Off by default. A game script may mark individual actions `undoable: true` (D18). Hidden-information leaks from undo are then the author's choice, not an engine policy.

---

## D8 — Event sourcing

Every state change goes through an event. Primitives do not mutate state directly.

```ts
// primitive emits:
ctx.emit({ type: 'moved', entity: card.id, from: 'hand:p1', to: 'discard' })
// engine applies it, notifies listeners, updates derived stats
```

This gives: append-only log, time travel, network sync, replays, and undo for free.

---

## D9 — Modifier layering order

Stats are never stored. They are computed as:
`base → set → add → multiply → clamp`

Modifiers at the same layer apply in timestamp order (earlier first). This is the defined rule, not emergent behavior.

Reference for complex cases: Magic: The Gathering's layer system.

---

## D10 — Hidden information via per-player views

The engine holds one authoritative state (the "god view"). Each client receives a **view** — a projection of that state with information redacted to what that player is allowed to see.

Examples:
- Deck card identities: hidden. Count: public.
- Opponent's hand: hidden. Size: public.
- Development cards in hand: hidden even from the owner until played.

The view is recomputed on every event. Clients never receive full state.

---

## D11 — Technology stack

**Primary language:** TypeScript

**Rationale:**
- Same engine runs in Node (CLI, server) and the browser without a rewrite.
- Strong type system supports primitive signatures and the checker.
- Community familiarity for open-source contributions.

**CLI tooling:** `@clack/prompts` for the wizard, `Ink` (React for terminals) for the game screen.

**Level 3 escape hatch:** Sandboxed TypeScript for the first release. Lua is in scope after that (D17). Both languages register primitives into the same registry.

---

## D12 — Package layout

**Superseded by [D25](#d25--engine-vs-game-packs) and [D27](#d27--what-belongs-in-packages).** Kept for history.

The original sketch already put *games* under `games/`. It also allowed `packages/modules/` for reusable mechanics. It did **not** allow a genre runtime such as `packages/dungeon`. That leak happened in the M0 prototype and is being walked back.

```
packages/
  core/       state, zones, turn flow, actions, decisions, seeded RNG, event log
  modules/    one folder per concept: cards/, dice/, grid/, hex/, set-collection/, ...
              each: schema + actions + ascii renderer + bot hints
  cli/        wizard (new), play, sim, explain, check, eject
games/
  settlers-like/    reference implementation of Catan-like
  dungeon-crawl-like/  reference implementation of Munchkin-like
examples/     smaller games built from modules only
docs/
```

---

## D13 — Tooling surface

| Command | What it does |
|---|---|
| `openboarded new` | Wizard: pick concepts → generates `game.yaml` |
| `openboarded check` | Static analysis: unknown names, type errors, unreachable steps, dead cards |
| `openboarded play` | Hot-seat or vs bots in the terminal |
| `openboarded sim [n]` | Run n bot games; report win rate by seat, average turns, dead cards |
| `openboarded explain` | Generate plain-language rulebook from `game.yaml` |
| `openboarded eject` | Convert `game.yaml` to TypeScript for full Level 3 control |

---

## D14 — Benchmark games (the definition of "done" for v1)

All six must run as **packs on the same engine**, with no genre package in `packages/`. The goal is still Level 2 YAML. Level 3 is allowed inside a pack when a mechanic is not reusable; that does not count as “done” for the language until the reusable pieces have been pulled up into primitives. A new `packages/<game>` is never the way a benchmark ships.

When the six packs fit cleanly (YAML plus, at most, thin pack scripts), the language is ready for public release.

| Game | What it stress-tests |
|---|---|
| Tic-tac-toe | Grid, perfect information, baseline |
| Love Letter | Hidden information, card effects with choices |
| Ticket to Ride | Custom graph board, hidden goals |
| Settlers-like | Hex topology, trading, multi-active steps, derived awards |
| Dominion | Chained card effects, buy/action economy |
| Pandemic | Co-op play, storyteller-driven opponent |

**IP note:** Mechanics cannot be copyrighted, but names, card text, and art can be. All reference implementations ship under invented names and wording.

---

## D15 — Open-source contribution model

Amended 2026-10-27.

- **Primary path: add a pack** under `games/` (or publish one to the catalog).
- **Second path: add a primitive or std module** when a mechanic is reusable across packs.
- **Not a path: add `packages/<genre>`.** Genre rules belong in the pack, including optional Level 3 scripts.
- CI runs bot fuzzing on reference packs every PR.
- JSON Schema for `pack.yaml` / `game.yaml` gives editor autocomplete.
- Permissive license (MIT) so a website, a store, or a commercial client can embed the engine and host packs.

---

## D16 — Expression language (was OQ1)

**Decision:** Keep the hybrid syntax already used in both reference games (`games/dungeon-crawl-like/`, `games/settlers-like/`). The two sketches should keep looking alike. The grammar may still be tightened as the parser is built.

The hybrid is:

- **YAML for control flow and bindings** — `bind`, `if`, `forEach`, sequences, named keys
- **Function-call strings for primitives** — `modify(owner, strength, +n, until: combat_end)`, `roll(2d6)`, `place(settlement, free: true)`
- **Folded YAML (`>`)** for longer boolean conditions

Not chosen: positional YAML arrays (ugly, no variables) and a pure infix string language as the only form.

**Rationale:** Designers can read a Munchkin-like combat and a Settlers-like turn in the same shape. One parser covers both.

---

## D17 — Level 3 languages (was OQ2)

**Decision:** Both TypeScript and Lua. Ship TypeScript first (sandboxed worker, subset API). Add Lua only after the first public release.

Both languages register primitives into the same registry. YAML never cares which language a primitive was written in.

**Rationale:** TypeScript matches the engine and unblocks M3. Lua is a later modding-community option, not a v1 requirement.

---

## D18 — Undo is opt-in per action (was OQ3)

**Decision:** Actions are not undoable unless the game script says so.

```yaml
look_at_top:
  undoable: false          # default; may be omitted
discard_from_hand:
  undoable: true           # author explicitly allows undo
```

Default: `undoable: false`. There is no engine-wide undo-after-reveal policy, no vote, and no time window. If an author marks a reveal action undoable, they accept that the player may have seen hidden information.

**Rationale:** Physical games usually cannot take back a peek. Authors who want take-backs (casual, teaching, or perfect-information games) can turn them on per action.

---

## D19 — Project name (was OQ5)

**Decision:** The project is named **OpenBoarded**.

"Boardsmith" was a working title used in the design conversation and still appears in the local folder / npm workspace (`boardsmith`, `@boardsmith/core`) until a rename pass.

The CLI name in docs is `openboarded`.

---

## D20 — Bot interface (was OQ6)

**Decision:** Both interfaces exist. The default is the legal-action list.

- **Default:** `legal_actions()` — enough for random bots, `sim`, and fuzz tests.
- **Optional richer view:** a game may declare extra information a bot (or player) is allowed to see, for games that are not fully described by the legal-action list alone.
- **OpenSpiel adapter:** `legal_actions()` + `apply_action()` + `information_state_string()`, including any author-declared extra fields.

**Rationale:** Most games only need "what can I do." Some designs need extra context (hidden roles, private notes, memory). That is a game-author choice, not an engine default.

---

## D21 — Window timing uses an MTG-style stack (was OQ7)

**Decision:** Concurrent windows use a last-in, first-out stack.

- Playing an action pushes a new frame (and may open a nested window).
- Resolve the top frame first.
- A new action on the stack resets the pass count (priority passes again).
- The window closes when all eligible players pass in a row on the current frame.

**Rationale:** Munchkin-like interference ("curse during combat" vs "play an item any time") and chained reactions need nesting. A flat "finish this window before the next" model cannot represent that.

**Implementation (BOO-161, `packages/core/src/windows/`):**

- `open_window(name)` pushes a frame (`state.openWindows`, top = last). `FlowGame` blocks flow progress while any frame is open and asks the seat holding priority to play a matching action or `pass`.
- Legal actions are those whose `timing` equals the window name (from step `options` with `timing:`, or the `windowActions` provider for cards in hand). `always` actions never appear in a window.
- Playing an action resets that frame's pass count and moves priority to the next seat; a pass records the seat. Close rules: `all_pass` (default), `one_pass`, `{ after_n: n }`.
- Action effects run immediately; "nesting" means an effect may open a window that stacks on top and resolves first. Effects are not deferred to stack resolution.
- Games that never call `open_window` never enter window mode.

---

## D22 — Board is optional (was OQ8)

**Decision:** A game may have a board, a custom vector-tree layout, or no board.

| Kind | When |
|---|---|
| `board` | Spatial games. Hex, grid, or graph topology in `board.yaml`. Primitives `neighbors`, `connected`, `longestPath`, `distance` read this. |
| `vector_tree` | Irregular custom layouts that are not a hex/grid/network board. |
| none | Non-spatial games (e.g. 21). Spaces, entities, and flow still exist; there is no topology. |

Board is not a required concept. Ticket to Ride-like and Settlers-like use `board`. Love Letter and 21 omit it.

---

## D23 — Storyteller actor (was OQ9)

**Decision:** Co-op opponents, plot beats, and automated decks are a **storyteller** actor (alias: `npc`). Not a seated player.

The game author configures:

- Which trigger flows the storyteller runs
- Chance tables for events (percentage / weighted)
- What the storyteller may do when those flows fire (draw epidemic, spawn threat, advance a plot track, …)

Example shape:

```yaml
storyteller:
  id: disease
  flows:
    - on: player_turn_end
      chance: 100
      do: draw(1, infection_deck)
    - on: epidemic
      chance: 100
      do: start(subflow, outbreak)
```

**Rationale:** Pandemic-like "the game is the opponent" and plot-driven games share one actor. "Storyteller" fits narrative games; `npc` remains a valid alias. Authors own the trigger map and odds — the engine does not hard-code an enemy player.

---

## D24 — Modifier persistence is per-modifier (was OQ10)

**Decision:** There is no single ownership rule. Each modifier declares how it behaves.

Authors already choose **scope**:

- `until: <event>` — time-scoped
- `while: <condition>` — re-evaluated
- `permanent` — until explicitly removed

They also choose **persistence** (defaults in parentheses):

- `persist_if_source_destroyed` (false) — if card A is destroyed, does its modifier on B remain?
- `persist_on_zone_change` (false) — if B leaves play, does the modifier travel with it?

`while` conditions are re-evaluated reactively on events that could change the condition. Games that need polling can say so on the modifier.

**Rationale:** A Rage Potion (`until: combat_end`, dies with the one-shot) and a class bonus (`while: owner.has(warrior)`, gone when the class is discarded) are different. The language must allow both.

---

## D25 — Engine vs game packs

**Decision:** OpenBoarded is an engine that runs **game packs**. A pack is a self-contained game (manifest, YAML rules, data, optional scripts, optional view/bot hints). The engine does not contain genre-specific packages.

It is not possible to describe every game with zero code. Packs may include sandboxed TypeScript that registers primitives. That code ships *with the pack*. It does not become `@boardsmith/<genre>`.

**Rationale:** The original layout (D12) already put reference games under `games/`. `packages/dungeon` was a prototype that implemented a full Munchkin-like ruleset in TypeScript so the console loop could be proven. Leaving that pattern in place would make the repo a collection of genre engines, which cannot support “download a pack and run it.”

**Implications:**

- One engine binary/library plays any compatible pack.
- A website of downloadable games is a *catalog of packs*, not a fork of the engine per title.
- If a benchmark game needs a new *reusable* operation, add a primitive. If it needs a one-off, put a script in the pack.
- The dungeon prototype was moved to `games/dungeon-crawl-like/` (see [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)). No further genre packages.

---

## D26 — Pack format and distribution

**Decision:** A pack is a directory or archive with `pack.yaml` as the entry manifest.

Required: `id`, `name`, `version`, `engine` (semver range), `entry` (usually `game.yaml`).
Optional: `scripts[]` (Level 3), card/data files, view hints, bot hints, license, assets.

Load order: compatibility check → sandbox scripts (`definePrimitive`) → parse YAML → type-check against the combined registry → run.

Distribution:

- In-repo packs live under `games/<id>/`.
- Downloaded packs are the same layout in an archive, addressed by id@version.
- A public site lists metadata + download URL + checksum. The site is not part of `packages/`.
- CLI: `openboarded play <path-or-id>` first; `install` from a catalog after path-based play works.

**Rationale:** Engine compatibility ranges keep old packs playable when the interpreter changes. Checksums make a web catalog trustworthy. Keeping the catalog out of the engine repo keeps the core headless.

---

## D27 — What belongs in `packages/`

**Decision:** `packages/` is engine and clients only.

| Allowed | Forbidden |
|---|---|
| `core` — interpreter, primitives, events, RNG, views, pack loader | `dungeon`, `settlers`, `love-letter`, any title/genre |
| `cli` / future `runtime` — drive loop, controllers, TTY menu, sandbox host | Card lists, class/race tables, hex board setups for one game |
| `std` (optional) — named mechanic modules: cards, dice, hex | Heuristic bots that know “Rage Potion goes on the monster” |

npm workspaces are `packages/*` only. Packs are not workspace packages.

**Rationale:** Mechanic modules are vocabulary. Genre packages are content. Mixing them makes every new game an engine release. The downloadable-pack product requires the opposite: engine releases rarely, pack releases often.
