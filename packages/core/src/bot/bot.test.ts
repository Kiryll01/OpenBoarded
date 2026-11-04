/**
 * BOO-174: pack bot hints (`bot.weight`) and the optional richer bot view (D20).
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FlowGame } from '../flow/game.js'
import { loadGameYamlText } from '../flow/load.js'
import { BotController, driveSync, legalActionBot } from '../play/session.js'
import { SeededRng } from '../rng.js'
import { definePrimitive, getPrimitive } from '../primitives/registry.js'
import type { DecisionOption, DecisionRequest } from '../types/decisions.js'
import { isLoadError } from '../loader.js'
import { loadGameYamlText as loadBaseYaml } from '../loader.js'
import { pickWeighted, weightedBot } from './weighted.js'
import type { BotView } from './view.js'

// --- Test primitives (registered once) --------------------------------------

const knob = { weight: 5 }
const seen: string[] = []

function ensurePrimitives(): void {
  if (!getPrimitive('bt_knob')) {
    definePrimitive({
      name: 'bt_knob',
      params: {},
      returns: { kind: 'number' },
      run: () => knob.weight,
    })
  }
  if (!getPrimitive('bt_note')) {
    definePrimitive({
      name: 'bt_note',
      params: { what: { type: { kind: 'any' } } },
      returns: { kind: 'any' },
      run(_ctx, args) {
        seen.push(String(args['what']))
        return args['what']
      },
    })
  }
  if (!getPrimitive('bt_seed_cards')) {
    definePrimitive({
      name: 'bt_seed_cards',
      params: {},
      returns: { kind: 'any' },
      run(ctx) {
        const add = (id: string, space: string, owner: string | null) =>
          ctx.emit({
            type: 'entity_created',
            payload: { entity: { id, type: 'card', tags: [], props: { name: id }, space, owner } },
          })
        add('a_hand_card', 'hand_a', 'a')
        add('b_hand_card', 'hand_b', 'b')
        add('secret', 'vault', null)
        add('open_card', 'table', null)
        return true
      },
    })
  }
}

const SEATS = [
  { id: 'a', name: 'A', kind: 'bot' as const },
  { id: 'b', name: 'B', kind: 'bot' as const },
]

function opts(weights: Array<number | undefined>): DecisionOption[] {
  return weights.map((w, i) => ({
    value: `act${i}`,
    label: `act${i}`,
    ...(w === undefined ? {} : { weight: w }),
  }))
}

function request(options: DecisionOption[]): DecisionRequest {
  return { type: 'decision', id: 'd1', player: 'a', kind: 'chooseOne', prompt: 'pick', options }
}

// ---------------------------------------------------------------------------
// Weighted picking
// ---------------------------------------------------------------------------

test('zero hints: weightedBot is the legal-action bot, whatever the seed', () => {
  const req = request(opts([undefined, undefined, undefined]))
  for (const seed of ['x', 'y', 'z']) {
    const bot = weightedBot({ seed })
    for (let i = 0; i < 20; i++) {
      assert.equal(bot(null, req), legalActionBot(null, req))
    }
  }
  // all-zero weights also degrade to the first legal action
  assert.equal(weightedBot()(null, request(opts([0, 0]))), 'act0')
})

test('disabled options are never picked', () => {
  const options = opts([1, 100, 1])
  options[1]!.disabled = true
  const bot = weightedBot({ seed: 's' })
  for (let i = 0; i < 100; i++) {
    assert.notEqual(bot(null, request(options)), 'act1')
  }
})

test('weights bias picks, deterministically per seed', () => {
  const req = request(opts([1, 0, 9]))
  const run = (seed: string) => {
    const bot = weightedBot({ seed })
    return Array.from({ length: 400 }, () => bot(null, req) as string)
  }
  const a1 = run('seed-a')
  const a2 = run('seed-a')
  assert.deepEqual(a1, a2, 'same seed, same picks')
  assert.notDeepEqual(a1, run('seed-b'), 'different seed, different picks')

  const count = (picks: string[], v: string) => picks.filter((p) => p === v).length
  assert.equal(count(a1, 'act1'), 0, 'weight 0 is never picked')
  assert.ok(count(a1, 'act2') > count(a1, 'act0') * 4, 'weight 9 beats weight 1 by a wide margin')
  assert.ok(count(a1, 'act0') > 0, 'weight 1 still gets picked sometimes')
})

test('unhinted options get defaultWeight once any option is hinted', () => {
  const picks = (defaultWeight: number) => {
    const bot = weightedBot({ seed: 'dw', defaultWeight })
    return Array.from({ length: 300 }, () => bot(null, request(opts([1, undefined]))))
  }
  const low = picks(0).filter((p) => p === 'act1').length
  const high = picks(100).filter((p) => p === 'act1').length
  assert.equal(low, 0)
  assert.ok(high > 250)
})

test('best mode takes the top weight, first on ties', () => {
  const bot = weightedBot({ mode: 'best' })
  assert.equal(bot(null, request(opts([3, 8, 8, 1]))), 'act1')
  const rng = new SeededRng('r')
  assert.equal(pickWeighted(opts([5, 5]), rng, 'best').value, 'act0')
})

// ---------------------------------------------------------------------------
// YAML: bot.weight on action labels
// ---------------------------------------------------------------------------

const WEIGHTED_YAML = `
game: Weighted Steps
players: { min: 2, max: 2 }
flow:
  - phase: main
    turn:
      - step: act
        options:
          - cheap:
              bot: { weight: 1 }
              do: "bt_note(cheap)"
          - great:
              bot: 9
              do: "bt_note(great)"
          - never:
              bot: { weight: 0 }
              do: "bt_note(never)"
          - plain:
              do: "bt_note(plain)"
          - dynamic:
              bot: { weight: "bt_knob()" }
              do: "bt_note(dynamic)"
`

function weightedGame(seed: string): FlowGame {
  ensurePrimitives()
  const { definition } = loadGameYamlText(WEIGHTED_YAML, 'w.yaml')
  return new FlowGame({ definition, seed, players: SEATS })
}

test('YAML bot.weight parses (map, scalar, expression) and rejects negatives', () => {
  const { definition } = loadGameYamlText(WEIGHTED_YAML, 'w.yaml')
  const [cheap, great, never, plain, dynamic] = definition.flow.phases[0]!.steps[0]!.options
  assert.deepEqual(cheap!.bot, { weight: { kind: 'literal', value: 1 } })
  assert.deepEqual(great!.bot, { weight: { kind: 'literal', value: 9 } })
  assert.deepEqual(never!.bot, { weight: { kind: 'literal', value: 0 } })
  assert.equal(plain!.bot, undefined)
  assert.equal(dynamic!.bot?.weight.kind, 'call')

  const bad = WEIGHTED_YAML.replace('bot: 9', 'bot: -3')
  assert.throws(() => loadGameYamlText(bad, 'bad.yaml'), (err) => {
    assert.ok(isLoadError(err))
    return /weight must be >= 0/.test(err.message)
  })
})

test('flow offers carry evaluated weights on DecisionOptions', () => {
  knob.weight = 5
  const result = weightedGame('w1').start()
  const byValue = Object.fromEntries(
    (result.pendingDecision!.options ?? []).map((o) => [String(o.value), o.weight]),
  )
  assert.deepEqual(byValue, {
    cheap: 1,
    great: 9,
    never: 0,
    plain: undefined,
    dynamic: 5,
  })
  knob.weight = 2
  const again = weightedGame('w1').start()
  assert.equal(again.pendingDecision!.options!.find((o) => o.value === 'dynamic')!.weight, 2)
})

test('weighted bot driving a flow game biases choices and is deterministic per seed', () => {
  knob.weight = 5
  // The game has no end condition: it runs until the decision cap throws.
  const playOnce = (seed: string): string[] => {
    seen.length = 0
    const game = weightedGame(seed)
    const bot = new BotController(weightedBot({ seed }))
    assert.throws(() => driveSync(game, { a: bot, b: bot }, { maxDecisions: 300 }), /Decision cap/)
    return [...seen]
  }
  const picks = playOnce('flow-1')
  assert.equal(picks.length, 300)
  const n = (v: string) => picks.filter((p) => p === v).length
  assert.equal(n('never'), 0)
  assert.ok(n('great') > n('cheap'), `great ${n('great')} vs cheap ${n('cheap')}`)
  assert.ok(n('plain') > 0 && n('dynamic') > 0, 'unhinted + dynamic options still reachable')

  assert.deepEqual(playOnce('flow-1'), picks, 'same seed, same game')
  assert.notDeepEqual(playOnce('flow-2'), picks, 'different seed, different game')
})

test('flow game with no hints plays exactly like legalActionBot', () => {
  const yaml = WEIGHTED_YAML.replace(/ {14}bot: .*\n/g, '')
  assert.ok(!yaml.includes('bot:'))
  const run = (makeBot: () => (v: unknown, r: DecisionRequest) => unknown) => {
    ensurePrimitives()
    seen.length = 0
    const { definition } = loadGameYamlText(yaml, 'nohints.yaml')
    const game = new FlowGame({ definition, seed: 's', players: SEATS })
    const bot = new BotController(makeBot())
    try {
      driveSync(game, { a: bot, b: bot }, { maxDecisions: 50 })
    } catch {
      /* decision cap */
    }
    return [...seen]
  }
  const plain = run(() => legalActionBot)
  const weighted = run(() => weightedBot({ seed: 'anything' }))
  assert.equal(plain.length, 50)
  assert.deepEqual(weighted, plain)
})

// ---------------------------------------------------------------------------
// Richer bot view
// ---------------------------------------------------------------------------

const VIEW_BASE = `
game: Bot View
players: { min: 2, max: 2 }
spaces:
  hand_a: { type: hand, visibility: owner }
  hand_b: { type: hand, visibility: owner }
  vault: { type: pile, visibility: hidden }
  table: { type: pile, visibility: public }
flow:
  - phase: setup
    do: "bt_seed_cards()"
  - phase: main
    turn:
      - step: act
        options:
          - go: "bt_note(go)"
          - stop:
              when: "bt_knob()"
              do: "bt_note(stop)"
`

const VIEW_RICH = `${VIEW_BASE}
bot:
  view:
    fields:
      me: "current_player"
      knob: "bt_knob()"
`

function viewGame(yaml: string): FlowGame {
  ensurePrimitives()
  const { definition } = loadGameYamlText(yaml, 'v.yaml')
  const game = new FlowGame({ definition, seed: 'v', players: SEATS })
  game.start()
  return game
}

test('default bot view = player view + legal actions; nothing hidden leaks', () => {
  const game = viewGame(VIEW_BASE)
  const bv = game.botView('a')
  const pv = game.view('a')

  assert.deepEqual(bv.legalActions.map((o) => o.value), ['go', 'stop'])
  assert.deepEqual(bv.info, {})
  assert.equal(bv.pendingDecision?.player, 'a')

  // Spaces are exactly the player's redacted spaces.
  assert.deepEqual(bv.spaces, pv.spaces)
  assert.equal(bv.spaces['table']!.entities[0]!.revealed, true)
  assert.equal(bv.spaces['hand_b']!.entities[0]!.revealed, false)
  assert.deepEqual(bv.spaces['hand_b']!.entities[0]!.props, {})
  assert.equal(bv.spaces['vault']!.entities[0]!.revealed, false)

  // A bot that is not the pending player sees no legal actions.
  assert.deepEqual(game.botView('b').legalActions, [])
})

test('pack-declared fields appear in the bot view, per seat', () => {
  knob.weight = 7
  const game = viewGame(VIEW_RICH)
  const bv = game.botView('b')
  assert.deepEqual(bv.info, { me: 'b', knob: 7 })
  // Declaring fields does not unredact anything.
  assert.equal(bv.spaces['hand_a']!.entities[0]!.revealed, false)
  assert.equal(bv.spaces['vault']!.entities[0]!.revealed, false)
})

test('hidden info is visible to a bot only when the pack opts in', () => {
  const opened = `${VIEW_BASE}
bot:
  view:
    reveal_hidden: true
`
  const bv = viewGame(opened).botView('a')
  assert.equal(bv.spaces['hand_b']!.entities[0]!.revealed, true)
  assert.equal(bv.spaces['vault']!.entities[0]!.revealed, true)
  // The ordinary player view of the same game is unchanged.
  assert.equal(viewGame(opened).view('a').spaces['vault']!.entities[0]!.revealed, false)
})

test('field expressions cannot mutate the game', () => {
  const yaml = `${VIEW_BASE}
bot:
  view:
    fields:
      sneaky: "move(secret, hand_a)"
`
  const game = viewGame(yaml)
  const before = JSON.stringify([...game.engineRef.getState().spaces])
  game.botView('a')
  assert.equal(JSON.stringify([...game.engineRef.getState().spaces]), before)
})

test('richView controllers receive the bot view through drive()', () => {
  knob.weight = 1
  const game = viewGame(VIEW_RICH)
  const received: BotView[] = []
  const plain: unknown[] = []
  const rich = new BotController(
    (view: unknown, req) => {
      received.push(view as BotView)
      return legalActionBot(view, req)
    },
    { richView: true },
  )
  const basic = new BotController((view: unknown, req) => {
    plain.push(view)
    return legalActionBot(view, req)
  })
  try {
    // a gets the rich view, b the plain one
    driveSync(game, { a: rich, b: basic }, { maxDecisions: 4 })
  } catch {
    /* decision cap */
  }
  assert.ok(received.length >= 1 && plain.length >= 1)
  assert.deepEqual(received[0]!.info, { me: 'a', knob: 1 })
  assert.ok(Array.isArray(received[0]!.legalActions))
  assert.equal('info' in (plain[0] as object), false)
})

test('bot.view section parses with the base loader', () => {
  const { definition } = loadBaseYaml('game: Plain\nbot:\n  view:\n    reveal_hidden: false\n', 'p.yaml')
  assert.equal(definition.botInfo?.revealHidden, false)
  assert.deepEqual(definition.botInfo?.fields, {})
})
