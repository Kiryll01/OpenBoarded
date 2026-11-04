# Cross-game playthrough survey

Five popular board games were implemented as packs on `feat/cross-game-engine-survey` and driven to completion with seeded bots. The point was not to ship production rules. It was to see which operations show up in every title, which already live in `@boardsmith/core`, and which should be promoted next so pack scripts shrink.

Names in the packs are invented except Tic-Tac-Toe (generic). No third-party trademarks are used.

Companion to this file: `npm run survey`.

> **Update (2026-11-04):** since this survey, the `FlowGame` interpreter landed. Tic-tac-toe and hue-clash now run end-to-end from their `game.yaml` (scripts only register `ttt_*` / `hue_*` primitives), and dungeon's turn steps run on it in tests. The "game.yaml is still a spec" notes below describe the survey snapshot; see [ARCHITECTURE.md](./ARCHITECTURE.md#current-vs-target) for current status.

---

## Games chosen

Picked for mechanic spread, not similarity to dungeon-crawl-like.

| Pack | Inspired by | Why it is in the set |
|---|---|---|
| `games/tic-tac-toe` | Tic-Tac-Toe | Perfect information, grid placement, n-in-a-row, draws |
| `games/hue-clash` | Uno | Matching, skip / reverse / +2, wild color, empty-hand win, deck recycle |
| `games/court-whisper` | Love Letter | Tiny hidden deck, targeting, player elimination, must-play constraint, highest-rank tiebreak |
| `games/rail-links` | Ticket to Ride | Graph board, colored costs, wilds, tickets scored with connectivity, last-round trigger |
| `games/containment` | Pandemic | Cooperative shared win/lose, graph movement, outbreak chain, location-gated actions |

Dungeon-crawl-like was re-run in the same harness so the comparison includes windows, combat, and deals.

Each pack has `pack.yaml`, a Level-2 `game.yaml` spec, a `GeneratorGame` script that actually plays, and a playthrough test. `game.yaml` is still a spec — the interpreter does not run flow yet. The scripts are the executable truth.

---

## Playthrough results

Seeded bots, `npm run survey` / `examples/cross_game_playthroughs.test.ts`:

| Pack | Seed | Ended | Winner | Decisions | Beats hit |
|---|---|---|---|---|---|
| tic-tac-toe | survey-ttt | yes | you | 7 | place, end |
| hue-clash | survey-hue | yes | scrap | 23 | play, win |
| court-whisper | survey-court | yes | you | 22 | play, end |
| rail-links | survey-rail | yes | you | 60 | action, score |
| containment | survey-contain | yes | **all** | 5 | board, end |
| dungeon-crawl-like | survey-dungeon | yes | nib | 77 | setup, kick, end |

Observations from the logs, not from the YAML sketches:

- **Every pack speaks the same I/O.** `DecisionRequest` → controller → `submit`. No pack invented a second protocol. `GeneratorGame` in core is the shared pause/resume loop dungeon used to own.
- **Decision count tracks branching, not quality.** Tic-tac-toe is a 9-cell tree. Dungeon is a windowed combat game. Rail-links hit the 60-decision cap because matching-color payments are sparse with a 4-card hand — the scoring path still ran.
- **Containment can end as a shared win in a handful of actions** when the opening hands already hold a cure set at the Lab. That is a real cooperative outcome, and it exposed that `winner: string \| null` cannot name “the team” without a sentinel (`all`).
- **CLI player counts must come from `pack.yaml`.** Tic-tac-toe is 2 seats. Dungeon is 3–6. The CLI now clamps bots to `players.min` / `players.max`.

---

## What every pack actually did

Operations observed in the TypeScript play loops. “Core” means it already exists as a primitive, helper, or protocol — not that YAML can call it from `game.yaml`.

| Operation | TTT | Hue | Court | Rail | Contain | Dungeon | In core today |
|---|---|---|---|---|---|---|---|
| `chooseOne` (legal options, disabled+reason) | ● | ● | ● | ● | ● | ● | `choose` + `DecisionOption` |
| Drive loop / generator pause | ● | ● | ● | ● | ● | ● | `drive` + **`GeneratorGame` (this branch)** |
| Seeded shuffle | | ● | ● | ● | ● | ● | `SeededRng`; shuffle on `GeneratorGame` |
| Draw / recycle deck | | ● | ● | ● | ● | ● | **missing primitive** |
| Deal N to each player | | ● | ● | ● | ● | ● | **missing primitive** |
| Move a piece / card | ● | ● | ● | ● | ● | ● | `move` |
| Query: filter / count / max | ● | ● | ● | ● | ● | ● | **missing** (`count`/`filter` sketched in D4) |
| Hidden hand in the view | | ● | ● | ● | ● | ● | `PlayerView` type only; packs redact by hand |
| Clockwise next-player | | ● | ● | ● | ● | ● | flow type exists; **not interpreted** |
| Skip / reverse turn order | | ● | | | | | **missing** |
| n-in-a-row on a grid | ● | | | | | | **`winningLines` (this branch)** |
| Graph adjacency / connected | | | | ● | ● | | **`connected` / `adjacency` (this branch)** |
| Pay N matching resources | | | | ● | ● (discard 3) | | **missing `pay`** |
| Target another player | | | ● | | ● | ● | `choose` over a filtered list |
| Eliminate a player | | | ● | | | | **missing** (`alive` flag is pack-local) |
| Must-play constraint | | | ● | | | ● | constraint type exists; **not interpreted** |
| Last-round trigger | | | | ● | | | trigger type exists; **not interpreted** |
| Cooperative win / shared lose | | | | | ● | | **`winner` is a single seat id** |
| Location-gated actions | | | | | ● | | `when` on actions; **not interpreted** |
| Chained trigger (outbreak) | | | | | ● | | trigger `on`; **not interpreted** |
| Window (all-pass, reset) | | | | | | ● | window type; **not interpreted** |
| Deal with delayed settlement | | | | | | ● | deal type; **not interpreted** |
| Layered combat/stat modifiers | | | | | | ● | `gain` / `modify` |
| Dice | | | | | | ● | `roll` |
| Empty-hand / highest-score / last-alive end | ● | ● | ● | ● | | | end-condition type; **not interpreted** |

The six M0 primitives (`move`, `gain`, `choose`, `modify`, `roll`, `fizzle`) cover almost none of the *shared* table above except `choose`, `move`, and dungeon’s combat modifiers. The survey packs spend most of their code on **decks, turn order, queries, and end conditions** — not on genre flavor.

---

## Recommended promotions into core

Ranked by how many of these six packs need them, and whether D3 already named the concept.

### 1. Deck operations — 5 of 6 packs

`draw`, `deal`, `shuffle`, `recycle(from: discard)`. Hue, Court, Rail, Containment, and Dungeon all copy the same “shift from array, if empty shuffle the discard” block. This is the highest-leverage primitive gap. Spaces already declare `type: deck` and `refill_from`.

### 2. Queries — all 6

`count`, `filter`, `sum`, `any`, `all`, `max_by`. Legal-action lists are queries. Combat power is a query. Ticket completion is `connected` plus a query. D4 already lists these; they are still unimplemented.

### 3. Flow: next / skip / reverse / last-round — 5 of 6

Clockwise rotation is universal. Hue Clash is the existence proof that **turn order is mutable state**, not a constant. Rail-links is the existence proof that **a trigger can change the remaining length of the round**. The flow state machine in M1 must store `direction` and `skips`, not only `activePlayer`.

### 4. Board helpers — grid + graph — 3 of 6, plus settlers-like

This branch added `winningLines`, `dropInColumn`, `connected`, `longestPath` under `packages/core/src/board/`. They should become primitives YAML can call (`line_of(3)`, `connected(from, to, using: my.routes)`, `longestPath(my.roads)`). Settlers-like already names `longestPath` in its sketch.

### 5. Costs — 3 of 6

`pay(n, from: hand, matching: color)` with wilds. Rail-links and containment-cure and dungeon “discard N for berserk” are the same shape. D4 already lists `pay`.

### 6. Player status and seating — 2 of 6, but blocking

- **Elimination** (Court Whisper): seats can leave the turn order without leaving the game (score still exists; they are just skipped).
- **Cooperative / team winner** (Containment): `GameState.winner: string | null` cannot represent `all`, `none` (draw), or teams. Needs `winner: { kind: 'player' \| 'all' \| 'team' \| 'draw', ids?: string[] }` or equivalent.
- **Player-count from the pack** (all): the CLI now reads `pack.yaml` `players.min/max`. Keep that as a loader concern, not a game concern.

### 7. Views that redact — 5 of 6

Every card game built a `view(playerId)` by hand. Core already has `PlayerView` + space visibility (`hidden` / `owner` / `public`). Once spaces are interpreted, redaction should be generic. Court Whisper’s Glance is then a one-off “reveal this card to this player” effect, not a reason to custom-print the whole table.

### 8. Constraints, triggers, windows, deals — named in D3, used unevenly

| Concept | Who needs it in this set | Do not special-case |
|---|---|---|
| Constraint | Court (Caution must play), Dungeon (no win except by kill), Containment (cure only at Lab) | “mustPlay” as a dungeon flag |
| Trigger | Rail last-round, Containment outbreak chain, Dungeon identity extras | “outbreak” as a pandemic package |
| Window | Dungeon interference (and Hue has no interrupt; TTT has none) | Do not force windows on games that never pass |
| Deal | Dungeon help-for-treasure; Containment share is a simpler immediate give | Share is `give`, not a deal |

Windows and deals are real, but they are **not** the first thing to interpret if the goal is shrinking pack scripts. Decks + flow + queries delete more lines across this set.

---

## What should stay in the pack

These showed up once, or they are data:

- Hue Clash matching rule (`color or rank`, wild chooses color) — an expression on `play.when`.
- Court Whisper rank table and per-rank effects — card YAML + `apply(card.effect)`.
- Rail Links gray-route “any single color” — a cost expression.
- Containment cube-per-city table and “3 cubes → outbreak” — rules + a trigger.
- Dungeon extras (`berserk`, `vs_undead`, …) — rule overrides / window actions, as in the YAML-transfer analysis.
- Bot policy and ASCII rendering — client / pack hints, never engine rules.

If a second pack needs the same leftover, promote it. That is the D25 test: reusable mechanic → primitive; one-game quirk → pack script.

---

## How this should execute (engine work)

Do not start M1 by interpreting dungeon combat. Start with the operations this survey repeated.

1. **Deck primitives + generic table loader.** Hue, Court, Rail, Containment, Dungeon drop their `buildDeck` / `drawCard` clones. Card YAML becomes entity templates.
2. **Flow interpreter for clockwise turns and `choose` among step options.** Tic-tac-toe and Hue Clash can run from YAML first. They have no windows.
3. **Queries and end conditions.** Empty hand, n-in-a-row, last alive, highest score, `all cured` / `outbreaks >= n`.
4. **Board primitives** already sketched in code on this branch: expose `winningLines` / `connected` to YAML.
5. **Turn-order mutations and last-round triggers.** Hue reverse/skip, Rail last round.
6. **Winner model** that allows draw, solo, and cooperative.
7. **Windows and deals** — required for dungeon and settlers trades, not for TTT/Hue.

Tic-tac-toe is the correct M1 companion pack (already on the roadmap). Hue Clash is the correct second companion: it forces decks + mutable turn order without requiring a window stack.

---

## Files added on this branch

```
packages/core/src/play/generator.ts     # shared pause/resume for pack scripts
packages/core/src/board/grid.ts         # n-in-a-row, gravity drop
packages/core/src/board/graph.ts        # connected, longestPath
games/tic-tac-toe/
games/hue-clash/
games/court-whisper/
games/rail-links/
games/containment/
examples/cross_game_playthroughs.ts
docs/CROSS_GAME_SURVEY.md               # this file
```

Run:

```bash
npm run survey
npm run play -- ./games/tic-tac-toe --auto --seed survey-ttt
npm run play -- ./games/hue-clash --auto --seed survey-hue
npm run play -- ./games/court-whisper --auto --seed survey-court
npm run play -- ./games/rail-links --auto --seed survey-rail
npm run play -- ./games/containment --auto --seed survey-contain
```
