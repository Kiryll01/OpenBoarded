/**
 * BOO-184: typed rule helpers, pure `defineRule` functions, and the runtime
 * purity guard that keeps `when:` conditions and filters read-only.
 *
 * Every test runs against a plain-data state fixture — no running game.
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { emptyDefinition } from '../definition.js'
import { EventLog } from '../events/log.js'
import { loadGameYamlText } from '../flow/load.js'
import { FlowGame } from '../flow/game.js'
import { evalEffect, type EvalEnv } from '../interpreter/eval.js'
import { PurityError } from '../interpreter/signals.js'
import { parseExpression } from '../parser/index.js'
import { definePrimitive, getPrimitive } from '../primitives/registry.js'
import { SeededRng } from '../rng.js'
import type { Entity } from '../types/concepts.js'
import type { GameDefinition, GameState } from '../types/state.js'
import { createRuleContext } from './context.js'
import { defineRule } from './define-rule.js'
import {
  boardEdges,
  boardVertices,
  canPay,
  edgeProp,
  entitiesAt,
  isEmpty,
  ownerAt,
  players,
  round,
  ruleValue,
  where,
  zone,
  zones,
} from './helpers.js'

// ---------------------------------------------------------------------------
// A rail-links-flavored plain-data fixture (no engine, no YAML).
// ---------------------------------------------------------------------------

function card(id: string, color: string, tags: string[] = []): Entity {
  return { id, type: 'card', tags, props: { color }, space: 'hand:p1', owner: 'p1' }
}

function fixture(trainsLeft: number): { state: GameState; definition: GameDefinition } {
  const definition = emptyDefinition({
    board: {
      kind: 'graph',
      nodes: [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }],
      edges: [
        { id: 'ab', a: 'a', b: 'b', props: { color: 'red', length: 2 } },
        { id: 'bc', a: 'b', b: 'c', props: { color: 'blue', length: 3 } },
        // A gray route: no color prop, any single color pays.
        { id: 'cd', a: 'c', b: 'd', props: { length: 1 } },
      ],
    },
    spaceDefinitions: [
      { id: 'hand', type: 'hand', capacity: 'unlimited', visibility: 'owner', accepts: null, owner: null, per: 'player' },
    ],
    statDefinitions: [{ id: 'trains_left', base: 0 }],
    ruleDefinitions: [{ id: 'wild_tag', default: 'wild', overrides: [] }],
  })

  const entities = new Map<string, Entity>()
  for (const e of [
    card('r1', 'red'),
    card('w1', 'white', ['wild']),
    { id: 'marker_bc', type: 'marker', tags: [], props: {}, space: 'bc', owner: 'p2' },
    { id: 'p1', type: 'seat', tags: [], props: { trains_left: trainsLeft }, space: '', owner: null },
    { id: 'p2', type: 'seat', tags: [], props: { trains_left: 0 }, space: '', owner: null },
  ]) {
    entities.set(e.id, e)
  }

  const state: GameState = {
    gameId: 'fixture',
    definitionId: definition.id,
    seed: 'fixture',
    players: [
      { id: 'p1', name: 'Ann', kind: 'human', status: 'active' },
      { id: 'p2', name: 'Bob', kind: 'human', status: 'active' },
    ],
    entities,
    spaces: new Map([
      ['hand:p1', { id: 'hand:p1', entities: ['r1', 'w1'] }],
      ['ab', { id: 'ab', entities: [] }],
      ['bc', { id: 'bc', entities: ['marker_bc'] }],
      ['cd', { id: 'cd', entities: [] }],
    ]),
    modifiers: [],
    ruleOverrides: [],
    flowState: {
      phase: 'main',
      round: 3,
      turn: 7,
      activePlayer: 'p1',
      stepIndex: 0,
      direction: 1,
      skips: 0,
      subflow: null,
    },
    openWindows: [],
    activeDeals: [],
    log: [],
    decisionLog: [],
    pendingDecision: null,
    ended: false,
    winner: null,
  }
  return { state, definition }
}

function ruleCtx(state: GameState, definition: GameDefinition) {
  return createRuleContext({ state, definition, actor: 'p1' })
}

function evalEnv(state: GameState, definition: GameDefinition, pure: boolean): EvalEnv {
  return {
    state,
    definition,
    actor: 'p1',
    bindings: { current_player: 'p1' },
    log: new EventLog(state),
    rng: new SeededRng('rules-test'),
    recorded: [],
    askIndex: { n: 0 },
    pure,
  }
}

// ---------------------------------------------------------------------------
// Typed helpers on a plain-data fixture
// ---------------------------------------------------------------------------

test('typed helpers read board, spaces, seats, stats and rules from plain data', () => {
  const { state, definition } = fixture(4)
  const ctx = ruleCtx(state, definition)

  assert.deepEqual(boardEdges(ctx), ['ab', 'bc', 'cd'])
  assert.deepEqual(boardVertices(ctx), ['a', 'b', 'c', 'd'])
  assert.equal(edgeProp(ctx, 'ab', 'color'), 'red')
  assert.equal(edgeProp(ctx, 'ab', 'length'), 2)
  assert.equal(edgeProp(ctx, 'cd', 'color'), null, 'gray route: no color prop')

  assert.equal(ownerAt(ctx, 'bc'), 'p2', 'a claimed route has an owner')
  assert.equal(ownerAt(ctx, 'ab'), null, 'an unclaimed route has none')
  assert.equal(isEmpty(ctx, 'cd'), true)
  assert.equal(entitiesAt(ctx, 'bc')[0]?.id, 'marker_bc')

  assert.equal(zone(ctx, 'hand'), 'hand:p1', 'zone defaults to the actor')
  assert.equal(zone(ctx, 'hand', 'p2'), 'hand:p2')
  assert.deepEqual(zones(ctx, 'hand'), ['hand:p1', 'hand:p2'])
  assert.deepEqual(players(ctx).map((p) => p.id), ['p1', 'p2'])
  assert.equal(where(ctx, 'marker', 'p2'), 'bc')

  assert.equal(ctx.getStat('trains_left', 'p1'), 4)
  assert.equal(ctx.getStat('trains_left'), 4, 'stat read defaults to the actor')
  assert.equal(ctx.getRule('wild_tag'), 'wild')
  assert.equal(ruleValue(ctx, 'wild_tag'), 'wild')
  assert.throws(() => ruleValue(ctx, 'nope'), /Unknown rule/)
  assert.equal(round(ctx), 3)
})

test('canPay mirrors can_pay: typed + wild groups, only restricting to one value', () => {
  const { state, definition } = fixture(4)
  const ctx = ruleCtx(state, definition)
  const hand = zone(ctx, 'hand')

  assert.equal(canPay(ctx, { n: 1, from: hand, matching: 'color' }), true)
  assert.equal(canPay(ctx, { n: 2, from: hand, matching: 'color', wilds: 'wild' }), true, 'red + wild')
  assert.equal(canPay(ctx, { n: 2, from: hand, matching: 'color' }), false, 'no wilds declared, only one red')
  assert.equal(canPay(ctx, { n: 2, from: hand, matching: 'color', wilds: 'wild', only: 'red' }), true)
  assert.equal(canPay(ctx, { n: 2, from: hand, matching: 'color', wilds: 'wild', only: 'blue' }), false)
  assert.equal(canPay(ctx, { n: 2, from: hand, matching: 'color', wilds: 'wild', only: null }), true, 'gray: any single color')
})

// ---------------------------------------------------------------------------
// defineRule: pure, PrimitiveDef-compatible, callable without a game
// ---------------------------------------------------------------------------

/**
 * The rail-links `claimable_routes` predicate, written in TypeScript using
 * only exported helpers — the YAML form is
 * `any(boardEdges(), e => and(not(ownerAt(e)), gte(getStat(current_player, trains_left), edgeProp(e, length)), can_pay(...)))`.
 */
const claimableRoutes = defineRule({
  name: 'test_rules_claimable_routes',
  returns: { kind: 'list', of: { kind: 'any' } },
  run(ctx) {
    return boardEdges(ctx).filter((edge) => {
      const length = Number(edgeProp(ctx, edge, 'length') ?? 0)
      return (
        !ownerAt(ctx, edge) &&
        ctx.getStat('trains_left', ctx.actor) >= length &&
        canPay(ctx, {
          n: length,
          from: zone(ctx, 'hand'),
          matching: 'color',
          wilds: 'wild',
          only: edgeProp(ctx, edge, 'color'),
        })
      )
    })
  },
})

test('defineRule returns a pure, PrimitiveDef-compatible definition', () => {
  assert.equal(claimableRoutes.pure, true)
  if (!getPrimitive(claimableRoutes.name)) definePrimitive(claimableRoutes)
  assert.equal(getPrimitive(claimableRoutes.name)?.pure, true, 'marked pure in the registry')
})

test('a rule function runs directly on a state fixture — no full game needed', () => {
  const four = fixture(4)
  assert.deepEqual(
    claimableRoutes.call(ruleCtx(four.state, four.definition), {}),
    ['ab', 'cd'],
    'red route payable with a wild fill, gray route with any card; bc is owned',
  )

  const one = fixture(1)
  assert.deepEqual(
    claimableRoutes.call(ruleCtx(one.state, one.definition), {}),
    ['cd'],
    'with one train left only the length-1 gray route stays claimable',
  )
})

test('a pure rule also evaluates through the interpreter inside a pure (when:) context', () => {
  if (!getPrimitive(claimableRoutes.name)) definePrimitive(claimableRoutes)
  const { state, definition } = fixture(4)
  const value = evalEffect(
    parseExpression('test_rules_claimable_routes()'),
    evalEnv(state, definition, true),
  )
  assert.deepEqual(value, ['ab', 'cd'])
})

// ---------------------------------------------------------------------------
// Purity: a rule has no effect capabilities; when: contexts forbid them
// ---------------------------------------------------------------------------

test('a rule context exposes no emit, ask, fizzle or RNG', () => {
  const probe = defineRule({
    name: 'test_rules_probe_context',
    returns: { kind: 'any' },
    run(ctx) {
      const raw = ctx as unknown as Record<string, unknown>
      return ['emit', 'ask', 'fizzle', 'random', 'randomInt', 'eval'].map((k) => typeof raw[k])
    },
  })
  const { state, definition } = fixture(4)
  assert.deepEqual(
    probe.call(ruleCtx(state, definition), {}),
    ['undefined', 'undefined', 'undefined', 'undefined', 'undefined', 'undefined'],
  )
})

function ensureImpurePrimitives(): void {
  if (getPrimitive('test_rules_emit')) return
  definePrimitive({
    name: 'test_rules_emit',
    params: {},
    returns: { kind: 'boolean' },
    run(ctx) {
      ctx.emit({ type: 'custom:testrules_purity', payload: {} })
      return true
    },
  })
  definePrimitive({
    name: 'test_rules_ask',
    params: {},
    returns: { kind: 'boolean' },
    run(ctx) {
      ctx.ask({
        type: 'decision',
        player: ctx.actor,
        kind: 'chooseOne',
        prompt: 'pick one',
        options: [{ value: 'a', label: 'a' }],
      })
      return true
    },
  })
  definePrimitive({
    name: 'test_rules_fizzle',
    params: {},
    returns: { kind: 'boolean' },
    run(ctx) {
      ctx.fizzle()
    },
  })
}

test('when: context (pure env) throws PurityError on emit, ask and fizzle', () => {
  ensureImpurePrimitives()
  const { state, definition } = fixture(4)

  for (const call of ['test_rules_emit()', 'test_rules_ask()', 'test_rules_fizzle()']) {
    assert.throws(
      () => evalEffect(parseExpression(call), evalEnv(state, definition, true)),
      (err: unknown) => err instanceof PurityError,
      `${call} must throw PurityError in a pure context`,
    )
  }
  assert.ok(
    !state.log.some((e) => e.type === 'custom:testrules_purity'),
    'no event leaked into state from condition evaluation',
  )
  assert.equal(state.pendingDecision, null, 'no decision request leaked either')
})

test('the same primitives still work in an effect (impure) context', () => {
  ensureImpurePrimitives()
  const { state, definition } = fixture(4)
  assert.equal(evalEffect(parseExpression('test_rules_emit()'), evalEnv(state, definition, false)), true)
  assert.ok(state.log.some((e) => e.type === 'custom:testrules_purity'))
})

test('flow: an option whose when: emits is not offered and cannot change the game', () => {
  ensureImpurePrimitives()
  const { definition } = loadGameYamlText(
    `
game: Purity Guard
players: { min: 1, max: 1 }

flow:
  - phase: main
    order: clockwise
    turn:
      - step: pick
        options:
          - impure:
              when: "test_rules_emit()"
              do: "log(\\"impure ran\\")"
          - calm:
              do: "log(\\"calm ran\\")"
`,
    'purity.yaml',
  )

  const game = new FlowGame({
    definition,
    seed: 'purity-1',
    players: [{ id: 'p1', name: 'Ann', kind: 'bot' }],
  })
  const result = game.start()

  const options = result.pendingDecision?.options ?? []
  const offered = options.filter((o) => !o.disabled).map((o) => o.value)
  assert.deepEqual(offered, ['calm'], 'the emitting option is not a legal move')
  assert.equal(
    options.find((o) => o.value === 'impure')?.disabled,
    true,
    'the emitting option is present but disabled, with a reason',
  )
  assert.ok(
    !game.engineRef.getState().log.some((e) => e.type === 'custom:testrules_purity'),
    'evaluating the when: condition emitted nothing into the authoritative log',
  )
})

test('flow: a rule function used in when: enumerates legal moves fine', () => {
  const alwaysOk = defineRule({
    name: 'test_rules_always_ok',
    returns: { kind: 'boolean' },
    run: () => true,
  })
  if (!getPrimitive(alwaysOk.name)) definePrimitive(alwaysOk)
  const { definition } = loadGameYamlText(
    `
game: Pure When
players: { min: 1, max: 1 }

flow:
  - phase: main
    order: clockwise
    turn:
      - step: pick
        options:
          - build:
              when: "test_rules_always_ok()"
              do: "log(\\"build\\")"
`,
    'pure-when.yaml',
  )
  const game = new FlowGame({
    definition,
    seed: 'pure-when-1',
    players: [{ id: 'p1', name: 'Ann', kind: 'bot' }],
  })
  const result = game.start()
  const offered = (result.pendingDecision?.options ?? []).map((o) => o.value)
  assert.deepEqual(offered, ['build'], 'pure rules are usable in conditions')
})
