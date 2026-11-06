# Getting started: create a game with OpenBoarded

This guide is for someone who wants to **write a board or card game** and have it run on this library. You do not need to touch the engine. You write a *pack*: a folder of YAML (plus, rarely, a little TypeScript), and the engine plays it.

You will learn:

1. [What the library does](#1-what-the-library-does)
2. [The ten core concepts](#2-the-ten-core-concepts), which are the vocabulary of every game
3. [What a pack looks like](#3-anatomy-of-a-pack)
4. [How to build a game, step by step](#4-build-a-game-step-by-step), with a complete worked example
5. [More examples](#5-more-examples) of the patterns you will reach for next
6. [Pitfalls and links](#6-pitfalls) to deeper docs

> **Heads-up:** the reference packs live in `packs/games/` in this checkout. That folder is git-ignored, so the pack links below work locally but not on a git host.

---

## 1. What the library does

OpenBoarded is a headless **rules engine**. It has no graphics, no network code and no knowledge of any specific game. It:

- **loads** your pack and checks it against the engine's version,
- **checks** every rule expression before the game starts, so a typo fails at load time with a hint,
- **runs** the game: it executes your turn flow and, whenever a player must choose, stops and asks a question,
- **hides** information per player (your opponents' hands are redacted in the view each player receives),
- keeps everything **deterministic**: same seed plus same answers gives the same game.

The whole contract with whatever is playing (a terminal, a website, a bot) is one question and one answer. The engine emits a `DecisionRequest` ("pick one of these legal moves") and the client returns a `DecisionAnswer`. A human menu and a bot are interchangeable.

```
pack.yaml + game.yaml + cards/*.yaml [+ scripts/*.ts]
                 │
                 ▼
          ENGINE: load → check → run
                 │
      terminal · browser · bot · tests
```

You write the top box. The engine does the rest.

---

## 2. The ten core concepts

Every game, whatever the genre, is described with these ten ideas (see [D3 in DECISIONS.md](../DECISIONS.md#d3--ten-core-concepts)). Learn them and you can read any pack.

| # | Concept | In plain words | Where it lives in YAML |
|---|---|---|---|
| 1 | **Entity** | Anything that exists: a card, a token, a route marker. Has a type, props and tags. | `entities:` and `cards/*.yaml` tables |
| 2 | **Space** | Where entities live: a deck, a hand, a discard pile, a board position. Has visibility (`public` / `owner` / `hidden`). | `spaces:` |
| 3 | **Stat** | A number computed from a base plus modifiers (score, trains left, coins). Never stored directly. | `stats:` |
| 4 | **Rule** | A named, tunable parameter (hand size, points to win). Read it with `rule(name)`. | `rules:` |
| 5 | **Flow** | The turn structure: phases, then turns, then steps. | `flow:` |
| 6 | **Action** | Something a player can do on a step, with an optional `when` guard. | step `options:` |
| 7 | **Effect** | A sentence built from primitives (`draw`, `move`, `gain`, `choose`, …) that changes the game. | `do:` / `effect:` |
| 8 | **Window** | A timing point where certain actions are legal, closing when players pass. | `windows:` + `open_window(...)` |
| 9 | **Deal** | An offer between players with engine-enforced terms (trades, help-for-reward). | `propose_deal` / `settle_deals` |
| 10 | **Trigger** | "When X happens, do Y." | `triggers:` |

Three more words you will meet constantly:

- **Primitive**: a verb the engine provides (`move`, `draw`, `gain`, `filter`, `connected`, …). Effects are compositions of primitives, like spreadsheet formulas. The engine has no genre logic; it only interprets these. See [the primitive registry](./ARCHITECTURE.md#the-primitive-registry-where-meaning-lives).
- **Event**: every state change is recorded as an event (`entity_moved`, `stat_modified`, `custom:hit`, …). Triggers listen for events. See [Events, triggers, and hidden information](./ARCHITECTURE.md#events-triggers-and-hidden-information).
- **Decision**: a pause where the engine needs a player's choice. See [The decision protocol](./ARCHITECTURE.md#the-decision-protocol).

### How the concepts fit together

```
flow ─ phase ─ turn ─ step ─ options (actions)
                              │  when: legal?
                              └─ do: effect = primitives ──▶ events ──▶ triggers
                                         │                                  │
                                         └─ choose(...) pauses ◀── decisions ┘
entities live in spaces · numbers are stats · tunables are rules
```

### The four author levels

| Level | You write | Example |
|---|---|---|
| 1. Parameters | numbers and lists in YAML | hand size, copies per card, points to win |
| 2. Rules language | flow, options, effects, triggers | the example in this guide |
| 3. Pack scripts | sandboxed TypeScript that registers new primitives | only when YAML cannot say it |

Stay at levels 1 and 2 as long as you can. Most reference packs (`rail-links`, `dominion-like`, `court-whisper`, `settlers-like`, `containment`) use **no custom primitives** at all. See [D2](../DECISIONS.md#d2--four-levels-of-customization).

---

## 3. Anatomy of a pack

```
my-game/
  pack.yaml        manifest: id, version, engine range, entry, players, scripts
  game.yaml        the rules: spaces, stats, rules, entities, flow, triggers, end
  cards/*.yaml     data tables: each row becomes an entity template
  scripts/
    index.ts       CLI glue: createGame (loads game.yaml, hands the engine its bot) and renderView
    bot.ts         optional: the pack's bot class, passed to the engine by index.ts
```

Put it in `packs/games/<id>/`. The manifest:

```yaml
id: my-game
name: My Game
version: 0.1.0
engine: ">=0.0.1 <0.2.0"   # the engine refuses the pack outside this range
entry: game.yaml
players: { min: 2, max: 4 }
scripts:
  - scripts/index.ts
license: MIT
```

`game.yaml` has these top-level sections, all optional except `game` and `flow`:

| Section | Purpose |
|---|---|
| `game`, `players` | name and seat range |
| `mode: cooperative` | everyone wins or loses together |
| `rules:` | tunable parameters |
| `constants:` | free-form nested numbers and label tables |
| `entities:` | entity types, props and the card tables that feed them |
| `spaces:` | decks, hands, piles and their visibility |
| `stats:` | per-player numbers |
| `board:` | optional spatial board (`hex`, `grid`, `graph`, `vector_tree`) |
| `windows:` | timing windows |
| `flow:` / `subflows:` | the turn structure |
| `triggers:` | reactive rules |
| `end:` | when the game ends and who wins |
| `storyteller:` | an optional non-player actor (random events) |

---

## 4. Build a game, step by step

We will build **Bust or Bank**, a push-your-luck card game:

> Each turn you either **hit** (draw a card into your hand) or **bank** (cash your hand into your score and discard it). If your hand is worth more than 12 you **bust** and lose the hand. First to bank 20 points wins.

The finished pack is in [packs/games/bust-or-bank](../packs/games/bust-or-bank). Build it in this order.

### Step 0: Design on paper

Answer these before writing YAML:

| Question | Answer | Concept |
|---|---|---|
| What exists? | numbered cards 1 to 6, four of each | entity |
| Where do they live? | a deck, a discard pile, a hand per player | spaces |
| What is counted per player? | score, number of busts | stats |
| What are the tunable numbers? | bust limit, target score | rules |
| What can a player do? | hit, bank | actions |
| What reacts to events? | a hit may cause a bust | trigger |
| When does it end? | someone reaches 20 | `end:` |

### Step 1: the manifest

Create `packs/games/bust-or-bank/pack.yaml` (as in section 3, with `id: bust-or-bank`).

### Step 2: card data

`cards/cards.yaml`. One row per kind of card, and `copies` expands into that many entities:

```yaml
- { id: one,   value: 1, copies: 4 }
- { id: two,   value: 2, copies: 4 }
- { id: three, value: 3, copies: 4 }
- { id: four,  value: 4, copies: 4 }
- { id: five,  value: 5, copies: 4 }
- { id: six,   value: 6, copies: 4 }
```

### Step 3: `game.yaml`

Build it from the top down. First the static parts, which are concepts 1 to 4:

```yaml
game: Bust or Bank
players: { min: 2, max: 4 }

rules:
  limit: 12          # a hand worth more than this busts
  target: 20         # first to bank this many points wins
  bot_bank_at: 8     # bot hint: bank once the hand is worth this much

entities:
  card:
    props:
      value: { type: number, required: true }
    tables:
      - cards/cards.yaml

spaces:
  deck:    { type: deck, visibility: hidden, refill_from: discard }
  discard: { type: pile, visibility: public }
  hand:    { per: player, visibility: public }

stats:
  score: {}
  busts: {}
```

- `per: player` creates one `hand` per seat. Address it as `zone(hand)` (the acting player's) or `zone(hand, p)` (player `p`'s).
- `refill_from: discard` reshuffles the discard into the deck when `draw` finds it empty.

Next the flow, which holds the actions and effects (concepts 5 to 7):

```yaml
flow:
  - phase: setup
    do:
      - populate(card, deck)      # build every table row into the deck
      - shuffle(deck)

  - phase: main
    order: clockwise
    turn:
      - step: act
        options:
          hit:
            bot: { weight: 1 }
            do:
              - draw(deck, zone(hand), 1)
              - fire_trigger(hit)
          bank:
            bot:
              weight: "if(gte(sum(contents(zone(hand)), c => c.props.value), rule(bot_bank_at)), 10, 0)"
            when: gt(count(contents(zone(hand))), 0)
            do:
              - gain(current_player, score, sum(contents(zone(hand)), c => c.props.value))
              - forEach(contents(zone(hand)), c => move(c, zone(discard)))
```

- The `setup` phase has no seats; it runs once.
- In `main`, a step with `options:` asks the current player to pick one. After they act, the turn passes to the next seat.
- `when:` removes an option when it is not legal. Here you cannot bank an empty hand.
- `c => c.props.value` is a lambda: a small function over each item.
- `fire_trigger(hit)` emits the event `custom:hit` and records who fired it in `payload.source`.

Then the trigger (concept 10):

```yaml
triggers:
  - id: bust_check
    on: custom:hit
    when: gt(sum(contents(zone(hand, triggeredBy.payload.source)), c => c.props.value), rule(limit))
    effect:
      - gain(triggeredBy.payload.source, busts, 1)
      - forEach(contents(zone(hand, triggeredBy.payload.source)), c => move(c, zone(discard)))
```

- `triggeredBy` is the event that fired the trigger. `triggeredBy.payload.source` is the player who hit.
- `when` is the guard. The effect runs only on a bust.

Finally the end:

```yaml
end:
  when: any(players(), p => gte(getStat(p, score), rule(target)))
  winner: max_by(players(), p => getStat(p, score))
```

The engine evaluates `end.when` after every completed effect. When it is true, the game ends and `winner` names the winner.

### Step 4: the CLI shim and the bot

Copy [packs/games/rail-links/scripts/](../packs/games/rail-links/scripts/) (`index.ts` and `bot.ts`) into your pack's `scripts/` and change the text in `renderView`. They define no rules.

`index.ts` loads `game.yaml` with `createGameFromPack` and gives the engine the pack's bot:

```ts
export function createGame(opts) {
  return createGameFromPack({ ...opts, gameDir: opts.gameDir ?? packDir, bot: new RailLinksBot(opts.seed) })
}
```

`bot.ts` holds the bot class. For most packs the preferences are the `bot: { weight }` hints in YAML, so the class is a few lines on top of the stock `WeightedBot`. Override `decide` for rules the hints cannot express:

```ts
export class RailLinksBot extends WeightedBot {
  constructor(seed: string) { super({ seed, mode: 'best' }) }
}
```

The CLI uses `game.bot`, then a legacy `botDecide` export, then a hint-weighted default. A bot is seeded from the game seed, so runs are reproducible.

**Playing alone against a storyteller.** A game can have one seat plus a non-seated storyteller declared under `storyteller:` in `game.yaml`. When the storyteller's effect raises a decision, it answers from its YAML `policy` (`random` or `scripted`). To decide in code instead, pass a brain to the engine; it sees the full game state, never a player view:

```ts
createGameFromPack({ ...opts, gameDir, bot: new LanternBot(opts.seed), storyteller: new DuskBrain() })
```

See [packs/games/lantern-watch/](../packs/games/lantern-watch/) for a complete solo pack: [game.yaml](../packs/games/lantern-watch/game.yaml), [bot.ts](../packs/games/lantern-watch/scripts/bot.ts) and [dusk.ts](../packs/games/lantern-watch/scripts/dusk.ts).

### Step 5: check, simulate, play

```bash
npm run check -- packs/games/bust-or-bank
```

Validates the manifest and every expression. Fix errors here first.

```bash
npm run sim -- packs/games/bust-or-bank --runs 300
```

Plays many bot games. You want `Ended: 300 / 300` and `Failures/hangs: 0`, plus a winner histogram that looks balanced.

```bash
npm run play -- packs/games/bust-or-bank
npm run play -- packs/games/bust-or-bank --auto --seed demo
```

Play yourself, or watch the bots play a fixed seed.

### Step 6: a regression test

Copy [packs/games/tic-tac-toe/scripts/playthrough.test.ts](../packs/games/tic-tac-toe/scripts/playthrough.test.ts) and adapt it. It drives a seeded bot game to the end with `driveSync` and asserts the game ended. `npm run test:packs` runs every pack's tests.

### Step 7: iterate

Common next moves: tune the `rules:` numbers, add a last round, add a new action, add a card property. Re-run `check` and `sim` after each change.

---

## 5. More examples

All of these come from the reference packs. Each shows one pattern.

### a. A player picks something: `bind` + `choose`

From [rail-links](../packs/games/rail-links/game.yaml) (abridged: the real pack also checks that the player can pay for the route). `choose` pauses the game and asks; `bind` names the answer for the steps after it.

```yaml
claim:
  when: any(boardEdges(), e => and(not(ownerAt(e)), gte(getStat(current_player, trains_left), edgeProp(e, length))))
  do:
    bind: route
    from: "choose(filter(boardEdges(), e => not(ownerAt(e))), prompt: \"Claim which route?\")"
    then:
      - "create(route_marker, route, owner: current_player)"
      - gain(current_player, trains_left, mul(edgeProp(route, length), -1))
      - fire_trigger(route_claimed)
```

Use this whenever the player must select a card, a target or a space. If `choose` has no options the effect fizzles quietly.

### b. Last round and final scoring: triggers

Also [rail-links](../packs/games/rail-links/game.yaml). Two triggers start the countdown, and a third pays out when it ends:

```yaml
triggers:
  - id: low_on_trains
    on: custom:route_claimed
    when: lte(getStat(triggeredBy.payload.source, trains_left), rule(last_round_trains))
    effect: last_round(count(players()))

  - id: score_tickets
    on: custom:last_round_over
    effect: >
      forEach(players(), p =>
        forEach(contents(zone(tickets, p)), t =>
          if(connected(t.props.from, t.props.to, using: filter(boardEdges(), e => eq(ownerAt(e), p))),
             gain(p, score, t.props.points),
             gain(p, score, mul(t.props.points, -1)))))

end:
  winner: max_by(players(), p => getStat(p, score))
```

How it runs: `last_round(n)` sets a counter of remaining turns. Each turn change decrements it. At zero the engine emits `custom:last_round_over`, which fires the scoring trigger, and then evaluates `end.winner`. A countdown can only be shortened, never extended. Here `end:` has no `when`, so the countdown is the only way this game ends.

### c. Per-turn stats that expire: `modify`

From [dominion-like](../packs/games/dominion-like/game.yaml). A stat that resets every turn:

```yaml
- "gain(current_player, turns, 1)"
- "modify(current_player, actions, rule(starting_actions), until: cleanup)"
- "modify(current_player, buys, rule(starting_buys), until: cleanup)"
```

`gain` changes a stat for good. `modify` adds a temporary modifier that expires when the named event (`cleanup`) fires.

### d. Timing windows

Also [dominion-like](../packs/games/dominion-like/game.yaml). A window is a phase in which only certain actions are legal:

```yaml
windows:
  action_phase: { open_to: current_player, closes_when: one_pass }
  buy_phase:    { open_to: current_player, closes_when: one_pass }

# in the turn:
- step: buy_phase
  do: "open_window(buy_phase)"
# in the options:
- buy:
    timing: buy_phase
    when: ...
```

Use windows for "play any number of actions, then pass" structures, and for interrupt-style timing.

### e. Hidden information

[court-whisper](../packs/games/court-whisper/game.yaml) needs no code for secrets. A space declared `visibility: owner` is shown only to its owner, and `hidden` shows only a count:

```yaml
spaces:
  deck: { type: deck, visibility: hidden }
  hand: { per: player, visibility: owner, capacity: 2 }
  discarded: { per: player, visibility: public }
```

Each player's client receives a redacted view built from these declarations. `reveal(space, to: seat)` shows something to one player once.

### f. Reacting to an engine event

Also [court-whisper](../packs/games/court-whisper/game.yaml). Triggers can listen to built-in events, not only `custom:` ones:

```yaml
triggers:
  - id: out_courtiers_show_their_hand
    on: player_eliminated
    effect: "forEach(contents(zone(hand, triggeredBy.payload.player)), c => move(c, zone(discarded, triggeredBy.payload.player)))"
```

### g. Other patterns, by pack

| Want to build | Read | What it shows |
|---|---|---|
| A board with hexes, dice, trades | [settlers-like](../packs/games/settlers-like/game.yaml) | hex board, placement rules, dice production, costs, trades as deals, a bandit subflow |
| A cooperative game | [containment](../packs/games/containment/game.yaml) | `mode: cooperative`, `win_when` / `lose_when`, `repeat:` actions per turn, chained triggers |
| A deck-builder | [dominion-like](../packs/games/dominion-like/game.yaml) | supply piles, windows, card effects compiled from a table |
| A card game with secrets | [court-whisper](../packs/games/court-whisper/game.yaml) | hidden hands, targeting, elimination |
| The smallest game | [tic-tac-toe](../packs/games/tic-tac-toe/game.yaml) | a minimal flow (this one uses small TypeScript primitives) |

---

## 6. Pitfalls

- **The game never ends under `sim`.** `Decision cap exceeded` or `Failures/hangs` usually means the bots never take the action that makes progress. By default a bot picks the first legal option. Add `bot: { weight: ... }` to your options (a number or an expression), as in Step 3.
- **One option per step.** A step with `options:` lets the player take one option, then the turn moves on. For several actions per turn, use `repeat:` on the step or `repeat_until`.
- **Do not put numbers in code.** Rule numbers belong in `rules:`, `constants:` or `stats:`. They are read with `rule(name)`, and `constants.a.b` in expressions.
- **Always use `current_player` or an explicit seat.** Spaces declared `per: player` need a player: `zone(hand)` means the acting player's, `zone(hand, p)` a specific one's.
- **Trust `check`.** It parses every expression and suggests fixes for misspelled primitives.
- **Stay at Level 2.** Reach for TypeScript primitives only when YAML truly cannot say it. If more than one pack needs it, it should become an engine primitive.
- **Use invented names.** Reference packs use invented names and wording to avoid trademark issues.
- **Determinism.** All randomness goes through the seeded RNG. Never rely on anything outside the engine for randomness.

---

## Useful docs

| Read | For |
|---|---|
| [README.md](../README.md) | project overview, quickstart, CLI commands |
| [docs/ARCHITECTURE.md](./ARCHITECTURE.md) | components, how a game runs end to end, the decision protocol, pause and replay, events and views |
| [DECISIONS.md](../DECISIONS.md) | why things are the way they are: the ten concepts (D3), expression language (D16), bots (D20), windows (D21), boards (D22), storyteller (D23), pack format (D26) |
| [docs/CROSS_GAME_SURVEY.md](./CROSS_GAME_SURVEY.md) | how the benchmark games map onto the ten concepts |
| [PLAN.md](../PLAN.md) | roadmap and what is not built yet |
| [packages/core/src/types/concepts.ts](../packages/core/src/types/concepts.ts) | the ten concepts as type definitions: the shortest precise reference |
| [packages/core/src/primitives/](../packages/core/src/primitives) | the primitive vocabulary: `logic`, `lists`, `game-ops`, `space-ops`, `entities`, `builtins` |
| [packages/core/src/loader.ts](../packages/core/src/loader.ts) | how `game.yaml` sections are parsed |

### Quick command reference

```bash
npm run check -- <pack-dir>                 # validate a pack
npm run sim   -- <pack-dir> --runs 1000     # bot simulation and winner histogram
npm run play  -- <pack-dir> [--seed s] [--auto] [--bots n]   # play in the terminal
npm test                                    # engine and pack tests
```

### Checklist: is my game done?

- [ ] `npm run check` reports no issues
- [ ] `npm run sim` ends 100% of games with zero hangs
- [ ] The winner histogram is roughly balanced for symmetric games
- [ ] A seeded playthrough test exists and passes
- [ ] Rule numbers live in `rules:` / `constants:`, not scattered in effects
- [ ] Card names and text are invented
