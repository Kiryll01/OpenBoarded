# OpenBoarded

> A headless board-game **engine**. You ship a pack. Anything — a terminal, a browser, Unity, a bot — can play it.

Games are not compiled into the engine. They are **downloadable packs**: YAML rules, card data, and optional TypeScript for operations the language cannot say yet. A website can host those packs; this repo is the runtime that loads them.

Deep dive: [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) · Embedding (git install, browser entry, saves): [docs/EMBEDDING.md](./docs/EMBEDDING.md) · Decisions: [DECISIONS.md](./DECISIONS.md) · Roadmap: [PLAN.md](./PLAN.md)

---

## What this is

Most board-game tools give you a virtual table, card templates, or a visual editor. OpenBoarded is the **brain**. One interpreter, one decision protocol, many packs.

```
pack.yaml + game.yaml + cards/  [+ scripts/*.ts]
                 │
                 ▼
        OPENBOARDED ENGINE
        parse → check → run
        events · views · RNG
                 │
     terminal · browser · bot
```

The whole contract between engine and client is one question/answer pair: the engine emits a typed **`DecisionRequest`** ("which of these legal moves do you pick?"), the client returns a **`DecisionAnswer`**. A terminal menu, a web UI, and a bot are interchangeable — the engine cannot tell them apart.

Games are described with **ten core concepts** — entities, spaces, stats, rules, flow, actions, effects, windows, deals, triggers — instead of a custom DSL per genre. A Warrior class and a Catan harbor are the same concept (an entity that overrides a rule); that is the unification.

## Quickstart

Requires Node.js ≥ 20. The engine repo expects packs and examples in a sibling **`boardsmith-packs/`** directory (see [Layout](#layout)):

```bash
npm install

# Play a pack in the terminal (arrow keys + Enter)
npm run play -- packs/games/dungeon-crawl-like
npm run play -- packs/games/dungeon-crawl-like --auto --seed demo   # bots play too

# Validate a pack without playing it
npm run check -- packs/games/tic-tac-toe

# Batch bot simulations with a winner histogram
npm run sim -- packs/games/tic-tac-toe --runs 1000

# Seeded bot playthroughs of all six packs
npm run survey

# Tests (engine + packs)
npm test
```

## How it works (the short version)

1. **Load** — `pack.yaml` is read; the engine refuses packs built for an incompatible engine version (semver range).
2. **Check** — `game.yaml` is parsed into a typed definition and every rule expression is statically checked against the primitive registry. Typos fail at load time with hints, not mid-game.
3. **Run** — the interpreter executes the flow (phases → turns → steps). When rules need player input, the engine **pauses**: it rolls back to a pre-effect snapshot and returns a `DecisionRequest`.
4. **Resume by replay** — when the answer arrives, the engine re-runs the same effect from the top, feeding back recorded answers until it completes (or needs the next answer). Same seed + same answers = same game, always.
5. **Views** — each player only ever receives a redacted per-player view (hidden hands stay hidden). All state changes are events in a log, so every game is fully replayable and testable.

Packs extend the vocabulary by registering **primitives** (`definePrimitive`) from sandboxed TypeScript. YAML cannot tell whether a verb came from the engine or a pack — that is the escape hatch that keeps the engine genre-free.

## Status

Pack-shaped prototype, M1 in progress. The engine loads packs; packs live **outside this repo** (sibling `boardsmith-packs/games/` directory), never as genre packages.

- **Works today:** pack loading with version checks, static checking, decision protocol with replay pause/resume, event log + triggers, layered stats, per-player views, seeded RNG, opt-in undo, constraints, and the **flow interpreter** (phases → turns → steps, options, subflows, turn order).
- **Packs:** tic-tac-toe and hue-clash already run end-to-end from `game.yaml`; dungeon-crawl-like is playable via its Level-3 TypeScript runtime while its YAML flow is being migrated; court-whisper, rail-links, and containment run as scripted packs (see [docs/CROSS_GAME_SURVEY.md](./docs/CROSS_GAME_SURVEY.md)).
- **Next:** windows and deals in the interpreter, dungeon fully on YAML flow, then a pack catalog (`openboarded install`).

## Packs vs engine

| | Engine (`packages/`) | Pack (`games/` or a download) |
|---|---|---|
| Job | Run any compatible pack | Be one game |
| Code | Interpreter, primitives, CLI | YAML; TypeScript only when needed |
| Release cadence | Rare, semver | Often, per title |

A public catalog is just an index of packs (id, version, engine range, URL, checksum). It is not an engine feature.

## Anatomy of a pack

```
my-game/
  pack.yaml      # id, version, engine range, entry, players, scripts
  game.yaml      # spaces, stats, rules, entities, flow, windows, deals, end
  cards/*.yaml   # data tables — rows become entity templates
  scripts/*.ts   # optional: sandboxed primitives + CLI hooks (createGame, renderView) and the pack bot (bot.ts)
```

Four author levels, later ones include earlier ones:

| Level | Who | Method |
|---|---|---|
| **0 — Wizard** | Anyone | `openboarded new` → stub pack (planned) |
| **1 — Parameters** | Designers | Numbers and lists in YAML |
| **2 — Rules language** | Rule authors | Flow, effects, options, constraints, triggers |
| **3 — Pack scripts** | Developers | Sandboxed TypeScript that registers primitives |

Engine code stays at Level 2 (or becomes a new primitive). A pack may use Level 3 without becoming a workspace package.

## CLI

```bash
npm run play -- <pack-dir> [--seed s] [--auto] [--bots n]   # interactive play
npm run check -- <pack-dir>                                  # validate
npm run sim -- <pack-dir> --runs 1000                        # bot simulation
```

Target shape (single binary, later): `openboarded play|check|sim|install|new|explain`.

## Layout

The engine and its content are separate repositories. This repository contains
**only the engine**; packs and examples live in a sibling `boardsmith-packs/`
directory:

```
<parent folder>/
  boardsmith/          ← this repo (engine only)
    packages/
      core/            engine: pack loader, parser, checker, interpreter, primitives,
                       events, stats, flow runner, drive loop, views, RNG, sandbox
      cli/             terminal client (play / check / sim — owns no game rules)
    docs/              ARCHITECTURE.md, EMBEDDING.md, CROSS_GAME_SURVEY.md
  boardsmith-packs/    ← content, outside this repo
    games/             packs: dungeon-crawl-like, tic-tac-toe, hue-clash,
                       court-whisper, rail-links, containment, settlers-like (sketch)
    examples/          Rage Potion demo, dungeon playthrough, cross-game survey
```

How the wiring works across the boundary:

- **At runtime**, `tsx` picks up the repo-root `tsconfig.json`, whose `paths` map `@boardsmith/core` to `packages/core/src` — this is how pack scripts outside the repo import the engine.
- **At typecheck time**, `packs/games/tsconfig.json` and `packs/examples/tsconfig.json` carry the same `paths` mapping (plus `typeRoots` back into the repo's `@types`), so `npm run typecheck` covers engine and content in one run.
- Packs have no `node_modules` and no install step; they are content the engine loads.

If you move the repo, keep `boardsmith/` and `boardsmith-packs/` as siblings (or adjust the `paths` mappings and the `../boardsmith-packs` prefixes in `package.json` scripts).

## Contributing

Add a **pack**, or add a **primitive** that more than one pack needs. Do not add `packages/<genre>`.

## License

MIT
