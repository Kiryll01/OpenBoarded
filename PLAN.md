# Project Plan

> Status: Pack-shaped. Core loads `pack.yaml`; packs live in the sibling `../boardsmith-packs/games/` directory **outside this repo** (examples in `../boardsmith-packs/examples/`). The **flow interpreter exists** (`FlowGame`): tic-tac-toe and hue-clash run end-to-end from `game.yaml`, and dungeon's turn steps run on it in tests. Windows (LIFO stack) are interpreted; deals are not yet; dungeon's CLI play path is still Level 3 scripts. No genre packages.
> Last updated: 2026-11-04
>
> Survey: five extra packs (tic-tac-toe, hue-clash, court-whisper, rail-links, containment) were playtested to rank core primitives. See [docs/CROSS_GAME_SURVEY.md](./docs/CROSS_GAME_SURVEY.md).
>
> Shape: [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) · Decisions: [DECISIONS.md](./DECISIONS.md)

---

## Where we actually are

| Claim in older plans | Reality |
|---|---|
| M0: Rage Potion demo on the interpreter | Done (`npm run demo`) |
| “No code yet” | Stale. Core + dungeon CLI exist |
| Dungeon-Crawl-like expressed only in YAML | Card YAML is live; **turn/combat rules are TypeScript** in `games/dungeon-crawl-like/scripts/` |
| Engine runs any game.yaml | Flow **is** interpreted now (`FlowGame`: phases → turns → steps, options, subflows, turn order). Windows are interpreted (D21 stack); deals are not yet |
| `packages/` is engine-only | **Done** — only `core` and `cli` |

Next: finish M1 — deals in the interpreter, then migrate dungeon's CLI play path off the TypeScript `DungeonGame` so pack scripts shrink to true leftovers.

---

## Milestones

### M0 — Proof of concept
**Status:** Done.

Interpreter: parse, check, `move` / `gain` / `choose` / `modify` / `roll` / `fizzle`, replay pause, Rage Potion demo.

### M0.5 — Pack-shaped repo
**Status:** Done.

- [x] `pack.yaml` schema + loader in `packages/core` (compatibility range, entry, optional scripts)
- [x] Extract generic `drive` / `Controller` / TTY menu into `core` / `cli`
- [x] Move dungeon rules into `games/dungeon-crawl-like/` as a pack plugin; delete `@boardsmith/dungeon`
- [x] CLI: `npm run play -- <pack-path>` (no dungeon import)
- [x] Policy: no new `packages/<genre>`

### M1 — Playable core (v0.1)  *(current target)*

**Goal:** Two packs, different genres, driven by YAML flow for the main turn loop. Pack scripts allowed for leftovers.

#### Engine
- [ ] Flow state machine (game → round → turn → step + sub-flows)
- [x] Window system (MTG-style LIFO; close on all-pass; nested windows) — `open_window(name)`, `windows:` section, pass-reset (BOO-161)
- [ ] Deal system (immediate and conditional settlement)
- [ ] Trigger system (`on` and `instead`)
- [ ] Stat computation (layered; per-modifier persistence, D24)
- [ ] Per-player views
- [ ] Full primitive vocabulary (grow as packs demand, not as a fixed list of 50)
- [ ] Opt-in undo, seeded RNG, event log (RNG and events already exist)
- [ ] Sandbox for pack scripts (`definePrimitive` only)

#### CLI
- [x] `openboarded play <pack>` (path-based; catalog later)
- [ ] `openboarded check <pack>`
- [ ] `openboarded sim <pack> [--runs 1000]`

#### Packs
- [ ] Tic-tac-toe (grid, perfect information)
- [ ] Dungeon-Crawl-like with `game.yaml` actually running prep / kick / combat window / charity; scripts only for what YAML cannot say yet

**Done when:** Both packs play to a winner on the same CLI, with no genre package.

### M2 — Expressiveness proof (v0.2)

**Goal:** The remaining benchmark **packs** run. Prefer Level 2; pack scripts only for non-reusable leftovers. Pull reusable leftovers up into primitives.

- [x] Board topologies: hex, grid, graph; optional `vector_tree`; games with no board (D22)
- [x] Storyteller actor (D23)
- [x] Optional richer bot view + `bot.weight` hints (D20)

Packs: Ticket to Ride-like, Settlers-like, Dominion-like, Pandemic-like.

**Done when:** All four complete as packs, YAML reads as the rules, and none of them added a `packages/<name>`.

### M3 — Author experience (v0.3)

- [ ] `openboarded new` — stub pack
- [ ] `openboarded explain` — rulebook from YAML
- [ ] JSON Schema for `pack.yaml` / `game.yaml`
- [ ] Pack contribution guide
- [ ] Lua Level-3 (after first release; TypeScript first)

### M4 — Distribution (v0.4)

The website is a catalog. The engine grows `install`, not a CMS.

- [ ] Pack archive format + checksum
- [ ] `openboarded install <id@version>` from a configured index
- [ ] Static catalog schema a site can host
- [ ] Network play remains a *client* problem (WebSocket adapter, views only) — same packs

---

## Work breakdown for M0.5

Done. Next work is M1 (interpret `game.yaml` flow/windows/deals).

---

## Open questions

Nine of the original ten questions are resolved in [DECISIONS.md](./DECISIONS.md) D16–D24. Pack shape is D25–D27. One original question remains, deferred until after the first release.

---

### OQ4 — "Social" rules that can't be encoded  *(after first release)*
**Question:** What does the engine do when a rule cannot be mechanically enforced?

Examples: "In a dispute, the game owner decides." "You may lie about your hand." Bluffing games, negotiation games, hidden-role games with social deduction.

Likely shape: a `manual` effect that pauses the game and emits a `RefereeRequired` event. A host client (not the engine) handles it — a player vote, a game master override, or a timer. The exact protocol for that handoff is not designed.

**Status:** Left open on purpose. Do not block M0–M3 on this. Design the referee protocol after the first public release.

---

### Resolved (see DECISIONS.md)

| ID | Decision | Recorded as |
|---|---|---|
| OQ1 | Hybrid YAML + function-call syntax from the two reference games; grammar may still be tightened | [D16](./DECISIONS.md#d16--expression-language-was-oq1) |
| OQ2 | TypeScript and Lua; TypeScript first, Lua after first release | [D17](./DECISIONS.md#d17--level-3-languages-was-oq2) |
| OQ3 | Undo is opt-in per action; default is no undo | [D18](./DECISIONS.md#d18--undo-is-opt-in-per-action-was-oq3) |
| OQ5 | Project name is **OpenBoarded** | [D19](./DECISIONS.md#d19--project-name-was-oq5) |
| OQ6 | Both bot interfaces; default is legal-action list; games may expose extra info | [D20](./DECISIONS.md#d20--bot-interface-was-oq6) |
| OQ7 | MTG-style last-in, first-out stack | [D21](./DECISIONS.md#d21--window-timing-uses-an-mtg-style-stack-was-oq7) |
| OQ8 | Board, vector-tree, or no board | [D22](./DECISIONS.md#d22--board-is-optional-was-oq8) |
| OQ9 | `storyteller` actor (alias `npc`); author owns trigger flows and chances | [D23](./DECISIONS.md#d23--storyteller-actor-was-oq9) |
| OQ10 | Per-modifier persistence and scope; no single ownership rule | [D24](./DECISIONS.md#d24--modifier-persistence-is-per-modifier-was-oq10) |
| — | Engine runs packs; no genre packages | [D25](./DECISIONS.md#d25--engine-vs-game-packs) |
| — | `pack.yaml` + catalog is distribution, not engine UI | [D26](./DECISIONS.md#d26--pack-format-and-distribution) |
| — | `packages/` is engine/clients/std only | [D27](./DECISIONS.md#d27--what-belongs-in-packages) |

---

## Risks

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| A new title is added as `packages/<genre>` | Low | High | D27; dungeon already lives under `games/` |
| Pack scripts quietly become a second engine | Medium | High | Sandbox API is `definePrimitive` only; review scripts that duplicate flow/windows |
| YAML never catches up, dungeon stays Level 3 forever | Medium | Medium | Treat each hand-written rule as a backlog item to lift into primitives |
| Hybrid expression grammar needs more parser work than expected | Medium | High | Keep the two reference `game.yaml` files as the syntax source of truth |
| Six benchmark packs reveal a missing core concept | Medium | High | Add a primitive or a 11th concept; do not add a genre package |
| IP conflict with named games | Low | High | Never use trademarked names, rules text, or art in shipped packs |
