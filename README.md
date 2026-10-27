# OpenBoarded

> A headless board-game **engine**. You ship a pack. Anything — a terminal, a browser, Unity, a bot — can play it.

Games are not compiled into the engine. They are **downloadable packs**: YAML rules, card data, and optional TypeScript for operations the language cannot say yet. A website can host those packs; this repo is the runtime that loads them.

See [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) for the target shape, [DECISIONS.md](./DECISIONS.md) for recorded decisions, [PLAN.md](./PLAN.md) for the roadmap.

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

It is not possible to describe every game with zero code. That is fine. What must stay unified:

- How state is stored (entities, spaces, stats)
- How time works (flow, windows, deals, triggers)
- How a player is asked a question (`DecisionRequest` / `DecisionAnswer`)
- How a pack is loaded and version-checked against the engine

What must **not** be unified into `packages/`: Warrior class, hex robber, a Munchkin-like combat loop. Those belong in the pack.

## Status

Pack-shaped prototype. The engine loads a pack directory; games live under `games/`, not genre packages. Turn rules are still TypeScript (`scripts/`) until `game.yaml` is interpreted.

```bash
npm run play -- ./games/dungeon-crawl-like --seed demo --win-level 4
npm run play -- ./games/tic-tac-toe --auto --seed survey-ttt
npm run survey          # seeded bot playthroughs of five titles + dungeon
npm test
npm run playthrough
```

Cross-game findings (which operations belong in core): [docs/CROSS_GAME_SURVEY.md](./docs/CROSS_GAME_SURVEY.md).

## Packs vs engine

| | Engine (`packages/`) | Pack (`games/` or a download) |
|---|---|---|
| Job | Run any compatible pack | Be one game |
| Code | Interpreter, primitives, CLI | YAML; TypeScript only when needed |
| Release cadence | Rare, semver | Often, per title |

A public catalog is just an index of packs (id, version, engine range, URL, checksum). It is not an engine feature.

## Four levels of a pack

| Level | Who | Method |
|---|---|---|
| **0 — Wizard** | Anyone | `openboarded new` → stub pack |
| **1 — Parameters** | Designers | Numbers and lists in YAML |
| **2 — Rules language** | Rule authors | Flow, effects, windows, deals |
| **3 — Pack scripts** | Developers | Sandboxed TypeScript that registers primitives |

Engine and std modules stay at Level 2 (or they become new primitives). Packs may use Level 3 without becoming a new workspace package.

## CLI (target)

```bash
openboarded play ./games/dungeon-crawl-like
openboarded check ./games/dungeon-crawl-like
openboarded sim ./games/dungeon-crawl-like --runs 1000
openboarded install dungeon-crawl-like     # later, from a catalog
```

## Layout

```
packages/
  core/       engine: pack loader, primitives, events, RNG, drive loop
  cli/        terminal client (must not own game rules)
games/
  dungeon-crawl-like/    reference pack (pack.yaml, cards, Level 3 scripts)
  tic-tac-toe/           survey pack (grid)
  hue-clash/             survey pack (Uno-like)
  court-whisper/         survey pack (Love Letter-like)
  rail-links/            survey pack (Ticket to Ride-like)
  containment/           survey pack (Pandemic-like, cooperative)
  settlers-like/         reference pack (sketch)
docs/
  ARCHITECTURE.md
  CROSS_GAME_SURVEY.md
```

## Contributing

Add a **pack**, or add a **primitive** that more than one pack needs. Do not add `packages/<genre>`.
