# Architecture

How OpenBoarded is supposed to work: a **universal engine** that runs **downloadable game packs**.

This document is the current target shape. Recorded decisions live in [DECISIONS.md](../DECISIONS.md). The roadmap lives in [PLAN.md](../PLAN.md). What the repo actually does today is called out in [Current vs target](#current-vs-target).

---

## Goal

OpenBoarded is the rules brain for tabletop games. Authors describe a game as a **pack**. Players (or a website, a bot, a Unity client) download that pack and run it on **one engine**. The engine does not grow a new package every time someone adds a genre.

A hosted catalog of packs is in scope as a *distribution* problem. It is not part of the engine. The engine’s job is: load a pack, enforce its rules, emit decisions, apply answers.

```
┌─────────────┐     ┌──────────────────┐     ┌─────────────────────┐
│  Pack hub   │────▶│  Game pack       │────▶│  OpenBoarded engine │
│  (website)  │     │  YAML + optional │     │  parse · check ·    │
│             │     │  TS plugins      │     │  run · views        │
└─────────────┘     └──────────────────┘     └──────────┬──────────┘
                                                        │
                         terminal · browser · Unity · bot · tests
```

---

## What “universal” means

It is not possible to encode every conceivable game in a descriptive language with zero code. That is accepted.

What *is* possible, and what this project commits to:

1. **One runtime** for a large family of tabletop games: cards, boards, dice, hidden information, trading, windows, deals, co-op storytellers.
2. **One vocabulary** for the parts those games share (entities, spaces, stats, flow, actions, windows, deals, triggers). See [D3](../DECISIONS.md#d3--ten-core-concepts).
3. **One I/O protocol** so any client can play any pack: decision request in, answer out. See [D6](../DECISIONS.md#d6--decision-requests-the-communication-protocol).
4. **An escape hatch that stays *in the pack***. When YAML cannot say it cleanly, the pack ships sandboxed TypeScript that registers new primitives. The engine does not absorb that game.

Out of scope for the engine: real-time action games, physics, 3D worlds, “the engine knows Munchkin.” Social rules that cannot be enforced mechanically stay as [OQ4](../PLAN.md#oq4--social-rules-that-cant-be-encoded--after-first-release).

The test of the language is the six benchmark packs (tic-tac-toe through pandemic-like). If a *reusable* mechanic is missing, we add a **primitive**. If a *one-game* quirk is missing, that pack ships a **script**.

---

## Three layers

| Layer | Lives in | Contains | Must not contain |
|---|---|---|---|
| **Engine** | `packages/core`, later `packages/runtime` | Interpreter, primitives, events, RNG, views, pack loader, sandbox | Genre rules, card lists, “Warrior”, hex-settler scoring |
| **Client** | `packages/cli`, future web/Unity adapters | How a human or bot *answers* decisions; ASCII or pixels | Game logic |
| **Pack** | `games/<id>/`, or an installed archive | Manifest, rules YAML, cards, assets, optional scripts, optional view/bot hints | Forks of the engine |

Reusable *mechanics* (decks, dice, hex neighbors) are **engine primitives or std modules**, not genre packages. A std module is a named bundle of primitives + schema that many packs import. It is still genre-agnostic: `cards` is allowed, `dungeon-crawl` is not.

---

## Language, then TypeScript

Authors work at four levels. Later levels include earlier ones.

| Level | What you write | When |
|---|---|---|
| 0 | Wizard output | You want a stub pack |
| 1 | Numbers and lists in YAML | Hand size, VP to win, deck copies |
| 2 | Full rules language | Flow, windows, effects, constraints |
| 3 | Pack-local TypeScript (Lua later) | A primitive the stdlib does not have |

Level 2 is the default for rules. Level 3 is **first-class for packs**, not a confession of failure. The constraint that *does* remain:

- **Engine and std modules** must stay expressible at Level 2, or they must become new shared primitives.
- **A pack** may use Level 3 without that being a reason to add `packages/<that-game>`.

Scripts register primitives into the same registry YAML already calls. YAML never cares which language implemented `longestPath`.

```
pack/
  pack.yaml          # id, engine range, entry
  game.yaml          # flow, spaces, stats, windows, deals
  cards/*.yaml       # data
  scripts/*.ts       # optional: definePrimitive(...)
```

At load time the engine: reads the manifest → checks engine compatibility → loads scripts in a sandbox → parses YAML → type-checks every effect against the *combined* primitive registry → runs.

---

## Pack format

A pack is a directory (in git) or an archive (for download). Minimum files:

```yaml
# pack.yaml
id: dungeon-crawl-like
name: Dungeon-Crawl-like
version: 0.1.0
engine: ">=0.0.1 <0.2.0"    # semver range of OpenBoarded
entry: game.yaml
players: { min: 3, max: 6 }
scripts: []                   # e.g. [scripts/combat-ties.ts]
license: MIT
```

The engine loads **only** what the manifest lists. Packs cannot import other packs’ TypeScript at runtime in v1 (composition is YAML `uses:` of std modules, not nested npm games).

**Compatibility:** a pack declares the engine versions it runs on. The runtime refuses to start if it is outside that range. That is what makes a public catalog safe.

**Integrity (for downloaded packs):** checksum in the catalog entry; optional signature later. Not required for in-repo reference packs.

**View hints** (optional): ASCII labels, board layout, card summaries. The engine can play a pack with zero view hints; the CLI then shows ids and legal-action labels only.

**Bot hints** (optional): scoring weights on action labels. Default bot is still “pick a legal action.” Packs that want smarter bots ship hints; they do not ship a private engine.

---

## Distribution

The product story is: a website lists packs; a user downloads one; the engine runs it.

That splits into three products:

1. **Engine** (this repo) — library + CLI: `check`, `play`, `sim`, later `install`.
2. **Reference packs** — `games/` in this repo, also publishable as archives.
3. **Catalog** — a site or API: pack id, version, engine range, download URL, checksum. It is a client of the engine, not a package inside it.

CLI shape:

```bash
openboarded play ./games/dungeon-crawl-like
openboarded play dungeon-crawl-like@0.1.0      # from a configured catalog
openboarded install dungeon-crawl-like
openboarded check ./games/dungeon-crawl-like
```

Until a catalog exists, `play <path>` is enough. Do not wait on a website to get the pack layout right.

---

## Target repository layout

```
packages/
  core/          # interpreter, primitives, events, RNG, views, pack loader
  runtime/       # optional later: drive loop, controllers, sandbox host
  cli/           # check / play / sim / install — no game rules
  std/           # optional later: cards, dice, hex as importable modules
                 # (still not games)
games/
  dungeon-crawl-like/    # a pack
  settlers-like/         # a pack
  tic-tac-toe/           # a pack
examples/                # tiny packs or engine demos (rage potion)
docs/
```

`packages/` is the engine. `games/` is content. Nothing named after a genre belongs under `packages/`.

npm workspaces stay `packages/*` only. Packs are data (plus optional scripts the loader compiles). They are not workspace packages.

---

## Current vs target

Phases A–C are done. The engine loads packs; dungeon rules live under `games/`. `game.yaml` is still a sketch — Phase D is next.

| Now | Still to do (Phase D+) |
|---|---|
| `games/dungeon-crawl-like/` is a pack (`pack.yaml` + cards + `scripts/`) | Interpret `game.yaml` so scripts shrink |
| CLI: `npm run play -- ./games/dungeon-crawl-like` | Catalog / `openboarded install` |
| `packages/` is `core` + `cli` only | Optional `std` mechanic modules |
| Drive loop and pack loader live in core; TTY menu in CLI | Flow, windows, and deals in the interpreter |

---

## How to change the current structure

Do this in order. Do not add another `packages/<genre>`.

### Phase A — Freeze the leak (docs + policy)

**Done.** New games are packs. No new workspace package for a genre.

### Phase B — Extract what is actually generic

**Done.** Moved out of the old `packages/dungeon` into engine/client:

| File today | Destination | Why |
|---|---|---|
| `menu.ts` | `packages/cli` | Arrow / clipboard picker is a terminal concern |
| `run.ts` (`drive`, `Controller`) | `packages/core` or `packages/runtime` | Any pack needs “ask controllers until done” |
| Decision + view types already in core | stay | Protocol is already universal |
| `catalog.ts` YAML list loader | `packages/core` (generic table loader) | Cards are data |
| `render.ts` | pack `ui/` or a generic “print view fields” CLI | Labels are pack-specific; layout is not |

Keep using the same `DecisionRequest` / `DecisionAnswer` types. The prototype already got this part right.

### Phase C — Turn dungeon into a pack that still runs

**Done.** `games/dungeon-crawl-like/pack.yaml` + `scripts/` is the runtime. `@boardsmith/dungeon` is gone. CLI: `npm run play -- ./games/dungeon-crawl-like`.

The *location* is correct even if most rules are still TypeScript. The engine loads a pack; it does not vendor a genre.

### Phase D — Replace scripts with YAML as primitives land

`games/dungeon-crawl-like/game.yaml` already describes flow, combat subflow, interference window, help deals, charity, and the kill-only win constraint. The work is to make the interpreter run that file:

- Flow / turn / step
- Windows (all-pass, pass reset) — dungeon already implements this by hand in `interference()`
- Deals with delayed settlement
- Constraints (`gain_level` blocked unless `source == kill`)
- Stat extras on race/class cards (`hand_limit_6`, `wizard_bolt`, …)

Each time a hand-written function in the pack scripts becomes a primitive plus YAML, delete the function. Level 3 remains only for leftovers.

Settlers-like follows the same path: pack first, scripts if needed, YAML as the interpreter catches up. It must never appear as `packages/settlers`.

### Phase E — Catalog (after packs install from a path)

`openboarded install`, checksums, a static index the website can host. Not a blocker for Phases A–D.

---

## Requirements (for the engine to match this shape)

Functional:

1. Load a pack from a directory by `pack.yaml`.
2. Refuse packs that declare an incompatible `engine` range.
3. Parse and type-check `game.yaml` (and listed card files) before run.
4. Execute until a decision, emit a typed request, resume on an answer (replay, [D7](../DECISIONS.md#d7--pause--resume-via-replay)).
5. Give each seat a redacted view ([D10](../DECISIONS.md#d10--hidden-information-via-per-player-views)).
6. Run with a human controller, a legal-action bot, or a scripted test controller — same pack.
7. Load optional pack scripts into a sandbox; they may only `definePrimitive` and read documented engine APIs.
8. Recycle / shuffle using `SeededRng` so a seed plus a decision log replays.

Non-functional:

9. A second pack must not require a new `packages/` entry.
10. Engine releases are semver; packs depend on a range, not a git sha.
11. Reference packs use invented names and wording (IP).

Explicitly not required of the engine:

- Hosting the website
- Rendering art
- Knowing what a “dungeon” is
- Shipping network play in the first pack-format release (transport is a client)

---

## Why the ten concepts still matter

The pack language is not “write a unique DSL per genre.” It is these ten ideas, reused:

- A Warrior class and a Catan harbor are both an **entity that overrides a named rule**.
- Munchkin help-for-treasure and Catan trades are both a **deal** (different settlement timing).
- Combat interference and “responses before a move resolves” are both a **window** on a stack.

That is the unification. Genre packages duplicate it. Packs compose it.
