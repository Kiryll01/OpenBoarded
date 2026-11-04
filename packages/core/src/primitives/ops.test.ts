import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compileCardEffect, COMPILED_EFFECT_KEY } from '../effects/compile.js'
import { createEngine, type Engine } from '../engine.js'
import { emptyDefinition } from '../definition.js'
import { FlowGame } from '../flow/game.js'
import { loadFlowGameYamlText } from '../flow/index.js'
import { driveSync } from '../play/session.js'
import { resolveSpace, spaceHasRoom } from '../spaces.js'
import type { Space } from '../types/concepts.js'
import type { EntityTemplate } from '../types/state.js'
import './builtins.js'

function space(id: string, extras: Partial<Space> = {}): Space {
  return {
    id,
    type: 'pile',
    capacity: 'unlimited',
    visibility: 'public',
    accepts: null,
    owner: null,
    ...extras,
  }
}

const SPACES: Space[] = [
  space('deck', { type: 'deck', visibility: 'hidden' }),
  space('hand', { type: 'hand', visibility: 'owner', per: 'player', capacity: 2 }),
  space('discarded', { per: 'player' }),
]

function template(id: string, rank: number, copies: number, extra: Record<string, unknown> = {}): EntityTemplate {
  return { id, type: 'card', tags: [], copies, props: { name: id.toUpperCase(), rank, ...extra } }
}

const TEMPLATES = [template('ace', 1, 3), template('king', 13, 1), template('joker', 0, 2)]

function table(): Engine {
  const engine = createEngine(
    emptyDefinition({
      spaceDefinitions: SPACES,
      entityTemplates: TEMPLATES,
      ruleDefinitions: [{ id: 'start_hand', default: 2, overrides: [] }],
    }),
  )
  engine.startGame(
    [
      { id: 'alice', name: 'Alice' },
      { id: 'bob', name: 'Bob' },
      { id: 'cy', name: 'Cy' },
    ],
    'ops-seed',
  )
  return engine
}

function run(engine: Engine, effect: string, actor = 'alice'): unknown {
  const result = engine.runEffect(effect, actor)
  assert.equal(result.pendingDecision, null, `${effect} paused`)
  return result.value
}

// ---------------------------------------------------------------------------
// Logic / arithmetic
// ---------------------------------------------------------------------------

test('logic primitives: not, and, or, ne, comparisons, add, sub', () => {
  const engine = table()
  assert.equal(run(engine, 'not(false)'), true)
  assert.equal(run(engine, 'and(true, gt(3, 2), lte(2, 2))'), true)
  assert.equal(run(engine, 'and(true, lt(3, 2))'), false)
  assert.equal(run(engine, 'or(false, false, gte(5, 5))'), true)
  assert.equal(run(engine, 'ne(1, 2)'), true)
  assert.equal(run(engine, 'ne(2, 2)'), false)
  assert.equal(run(engine, 'add(2, sub(10, 4))'), 8)
})

test('and / or stop at the first deciding operand', () => {
  const engine = table()
  // The second operand would throw (unknown entity in `move`) if it ran.
  assert.equal(run(engine, 'and(false, move(nothing, deck))'), false)
  assert.equal(run(engine, 'or(true, move(nothing, deck))'), true)
})

// ---------------------------------------------------------------------------
// Seats, spaces, templates
// ---------------------------------------------------------------------------

test('zone / zones address per-player spaces; players lists seats still in', () => {
  const engine = table()
  assert.equal(run(engine, 'zone(hand)', 'bob'), 'hand:bob')
  assert.equal(run(engine, 'zone(hand, cy)'), 'hand:cy')
  assert.deepEqual(run(engine, 'zones(hand)'), ['hand:alice', 'hand:bob', 'hand:cy'])

  run(engine, 'eliminate(bob)')
  assert.deepEqual(run(engine, 'zones(hand)'), ['hand:alice', 'hand:cy'])
  const left = run(engine, 'players()') as Array<{ id: string; name: string; type: string }>
  assert.deepEqual(left.map((p) => p.id), ['alice', 'cy'])
  assert.equal(left[0]?.type, 'player')
  assert.deepEqual((run(engine, 'players(eliminated)') as Array<{ id: string }>).map((p) => p.id), ['bob'])
  assert.equal((run(engine, 'players(all)') as unknown[]).length, 3)
})

test('rule, first, last, templates', () => {
  const engine = table()
  assert.equal(run(engine, 'rule(start_hand)'), 2)
  assert.equal(run(engine, 'first(players())') !== null, true)
  assert.equal((run(engine, 'last(players())') as { id: string }).id, 'cy')
  assert.equal(run(engine, 'first(contents(deck))'), null)

  const cards = run(engine, "templates(card)") as Array<{ id: string; props: Record<string, unknown> }>
  assert.deepEqual(cards.map((c) => c.id), ['ace', 'king', 'joker'])
  assert.equal(cards[0]?.props['copies'], 3)
  assert.equal(cards[1]?.props['rank'], 13)
})

test('populate(opaque) makes copies per template with opaque ids and a template link', () => {
  const engine = table()
  assert.equal(run(engine, "populate(card, deck, opaque: true)"), 6)
  const state = engine.getState()
  const ids = state.spaces.get('deck')!.entities
  assert.equal(ids.length, 6)

  const byTemplate: Record<string, number> = {}
  for (const id of ids) {
    const e = state.entities.get(id)!
    assert.match(id, /^card_\d+$/, 'id carries no information about the card')
    assert.equal(e.type, 'card')
    assert.equal(e.owner, null)
    const t = String(e.props['template'])
    byTemplate[t] = (byTemplate[t] ?? 0) + 1
    assert.equal(e.props['rank'], TEMPLATES.find((x) => x.id === t)!.props['rank'])
  }
  assert.deepEqual(byTemplate, { ace: 3, king: 1, joker: 2 })
})

test('populate(opaque) ids do not reveal the card: same ids across seeds hold different cards', () => {
  const orders = new Set<string>()
  for (const seed of ['s1', 's2', 's3', 's4', 's5']) {
    const engine = createEngine(emptyDefinition({ spaceDefinitions: SPACES, entityTemplates: TEMPLATES }))
    engine.startGame([{ id: 'alice', name: 'Alice' }], seed)
    run(engine, "populate(card, deck, opaque: true)")
    const state = engine.getState()
    orders.add(state.spaces.get('deck')!.entities.map((id) => state.entities.get(id)!.props['template']).join(','))
  }
  assert.ok(orders.size > 1, 'card_1 is not always the same template')
})

test('populate(opaque) can filter templates with a predicate and strips compiled effects', () => {
  const engine = createEngine(
    emptyDefinition({
      spaceDefinitions: SPACES,
      entityTemplates: [
        template('ace', 1, 2, { [COMPILED_EFFECT_KEY]: compileCardEffect('roll(1d6)') }),
        template('king', 13, 1),
      ],
    }),
  )
  engine.startGame([{ id: 'alice', name: 'Alice' }], 'p')
  assert.equal(run(engine, "populate(card, deck, opaque: true, where: t => gt(t.props.rank, 5))"), 1)
  assert.equal(run(engine, "populate(card, deck, opaque: true, where: t => lt(t.props.rank, 5))"), 2)
  const state = engine.getState()
  for (const e of state.entities.values()) {
    assert.equal(Object.keys(e.props).some((k) => k.startsWith('_compiled_')), false)
  }
})

// ---------------------------------------------------------------------------
// Per-player spaces: views, owners, capacity
// ---------------------------------------------------------------------------

test('resolveSpace maps hand:alice onto the per-player declaration', () => {
  const def = emptyDefinition({ spaceDefinitions: SPACES })
  assert.deepEqual(resolveSpace(def.spaceDefinitions, 'hand:alice')?.owner, 'alice')
  assert.equal(resolveSpace(def.spaceDefinitions, 'hand:alice')?.def.visibility, 'owner')
  assert.equal(resolveSpace(def.spaceDefinitions, 'deck')?.owner, null)
  assert.equal(resolveSpace(def.spaceDefinitions, 'deck:alice')?.owner, null) // a keyed pile of a shared space
  assert.equal(resolveSpace(def.spaceDefinitions, 'nowhere'), undefined)
})

test('views redact other seats per-player spaces by their declared visibility', () => {
  const engine = table()
  run(engine, "populate(card, deck, opaque: true)")
  run(engine, 'deal(deck, zones(hand), rule(start_hand))')

  const alice = engine.getView('alice')
  const own = alice.spaces['hand:alice']!
  assert.equal(own.count, 2)
  assert.ok(own.entities.every((e) => e.revealed && typeof e.props['name'] === 'string'))

  const theirs = alice.spaces['hand:bob']!
  assert.equal(theirs.count, 2, 'size is public')
  assert.ok(theirs.entities.every((e) => !e.revealed && Object.keys(e.props).length === 0))
  assert.ok(alice.spaces['deck']!.entities.every((e) => !e.revealed))

  const bob = engine.getView('bob')
  assert.ok(bob.spaces['hand:bob']!.entities.every((e) => e.revealed))
  assert.ok(bob.spaces['hand:alice']!.entities.every((e) => !e.revealed))
})

test('draw and move into a per-player space set the entity owner', () => {
  const engine = table()
  run(engine, "populate(card, deck, opaque: true)")
  run(engine, 'draw(deck, zone(hand, bob), 1)')
  const state = engine.getState()
  const drawn = state.spaces.get('hand:bob')!.entities[0]!
  assert.equal(state.entities.get(drawn)!.owner, 'bob')

  run(engine, `move(${drawn}, zone(discarded, bob))`)
  assert.equal(engine.getState().entities.get(drawn)!.owner, 'bob')
})

test('declared capacity: draw stops when full, move into a full space throws', () => {
  const engine = table()
  run(engine, "populate(card, deck, opaque: true)")
  run(engine, 'draw(deck, zone(hand, alice), 5)')
  assert.equal(engine.getState().spaces.get('hand:alice')!.entities.length, 2, 'hand holds two')
  assert.equal(spaceHasRoom(SPACES, engine.getState(), 'hand:alice'), false)
  assert.equal(engine.getState().spaces.get('deck')!.entities.length, 4)

  assert.throws(() => run(engine, 'move(first(contents(deck)), zone(hand, alice))'), /full/)
  // Other seats' copies are separate spaces.
  run(engine, 'move(first(contents(deck)), zone(hand, bob))')
})

// ---------------------------------------------------------------------------
// reveal (one-off, to a seat)
// ---------------------------------------------------------------------------

test('reveal(space, to: seat) shows the card to that seat only', () => {
  const engine = table()
  run(engine, "populate(card, deck, opaque: true)")
  run(engine, 'draw(deck, zone(hand, bob), 1)')
  const cardId = engine.getState().spaces.get('hand:bob')!.entities[0]!
  const name = String(engine.getState().entities.get(cardId)!.props['name'])

  run(engine, 'reveal(zone(hand, bob), to: alice)')

  const seen = engine.getView('alice').revealed
  assert.equal(seen.length, 1)
  assert.equal(seen[0]!.entity, cardId)
  assert.equal(seen[0]!.props['name'], name)
  assert.equal(seen[0]!.space, 'hand:bob')
  // The card in bob's hand stays redacted for alice; she only has the memory.
  assert.equal(engine.getView('alice').spaces['hand:bob']!.entities[0]!.revealed, false)
  assert.deepEqual(engine.getView('bob').revealed, [])
  assert.deepEqual(engine.getView('cy').revealed, [])
})

test('reveal without a target is public', () => {
  const engine = table()
  run(engine, "populate(card, deck, opaque: true)")
  run(engine, 'reveal(deck)')
  for (const id of ['alice', 'bob', 'cy']) assert.equal(engine.getView(id).revealed.length, 1)
})

// ---------------------------------------------------------------------------
// choose weights, apply, effect compiler
// ---------------------------------------------------------------------------

test('choose(weight: ...) puts bot hints on the options', () => {
  const engine = table()
  run(engine, "populate(card, deck, opaque: true)")
  const paused = engine.runEffect("choose(templates(card), 'Pick', weight: c => c.props.rank)", 'alice')
  const weights = Object.fromEntries((paused.pendingDecision?.options ?? []).map((o) => [o.value, o.weight]))
  assert.deepEqual(weights, { ace: 1, king: 13, joker: 0 })
})

test('apply runs the effect of the template a spawned card came from', () => {
  const engine = createEngine(
    emptyDefinition({
      spaceDefinitions: SPACES,
      entityTemplates: [
        {
          ...template('bolt', 3, 1),
          props: { name: 'Bolt', rank: 3, [COMPILED_EFFECT_KEY]: compileCardEffect("add(rank_bonus, 40)") },
        },
      ],
    }),
  )
  engine.startGame([{ id: 'alice', name: 'Alice' }], 'apply')
  engine.setBinding('rank_bonus', 2)
  run(engine, "populate(card, deck, opaque: true)")
  const id = engine.getState().spaces.get('deck')!.entities[0]!
  assert.equal(run(engine, `apply(${id})`), 42)
})

test('compileCardEffect scopes a bind over the effects after it', () => {
  const engine = table()
  engine.setBinding('target', 'bob')
  const effect = compileCardEffect([
    { bind: 'n', from: 'count(contents(deck))' },
    "add(n, 5)",
  ])
  assert.equal(effect.kind, 'bind')
  const result = engine.runEffect(effect, 'alice')
  assert.equal(result.value, 5)
})

// ---------------------------------------------------------------------------
// FlowGame: log lines, elimination text, next_own_turn
// ---------------------------------------------------------------------------

const seats = [
  { id: 'alice', name: 'Alice', kind: 'bot' as const },
  { id: 'bob', name: 'Bob', kind: 'bot' as const },
  { id: 'cy', name: 'Cy', kind: 'bot' as const },
]

function flow(yaml: string, seed = 'flow'): FlowGame {
  const { definition } = loadFlowGameYamlText(yaml, 'test.yaml')
  return new FlowGame({ definition, seed, players: seats })
}

test('log lines are public, named, and appear once even when the effect pauses', () => {
  const game = flow(`
game: Log Test
flow:
  - phase: main
    turn:
      - step: act
        do:
          - "log('{current_player} starts.')"
          - bind: pick
            from: "choose(players(), 'Who?')"
            then:
              - "log('{current_player} picks {pick}.')"
              - "eliminate(pick)"
          - "end_game(current_player)"
`)
  const result = driveSync(game, {
    alice: { decide: () => 'bob' },
    bob: { decide: () => 'bob' },
    cy: { decide: () => 'bob' },
  })
  assert.equal(result.log.filter((l) => l === 'Alice starts.').length, 1)
  assert.equal(result.log.filter((l) => l === 'Alice picks Bob.').length, 1)
  assert.equal(result.log.filter((l) => l === 'Bob is out.').length, 1)
  assert.ok(result.log.includes('Alice wins.'))
  assert.equal(game.state.winner?.kind, 'player')
  assert.equal(game.state.ended, true)
  assert.deepEqual(game.state.players.map((p) => p.id), ['alice', 'bob', 'cy'])
})

test('modify(..., until: next_own_turn) lasts until that seat starts its next turn', () => {
  const game = flow(`
game: Veil Test
stats:
  guarded: { base: 0 }
flow:
  - phase: main
    turn:
      - step: act
        options:
          veil: "modify(current_player, guarded, 1, until: next_own_turn)"
          pass: "log('passes')"
`)
  const guarded = () => game.view('bob').players.find((p) => p.id === 'alice')!.stats['guarded']
  let result = game.start()
  assert.equal(result.pendingDecision?.player, 'alice')
  result = game.submit('veil')
  assert.equal(guarded(), 1, 'alice is guarded right after playing it')
  assert.equal(result.pendingDecision?.player, 'bob')
  result = game.submit('pass')
  assert.equal(guarded(), 1, 'still guarded during cy turn')
  assert.equal(result.pendingDecision?.player, 'cy')
  result = game.submit('pass')
  assert.equal(result.pendingDecision?.player, 'alice')
  assert.equal(guarded(), 0, 'gone as alice next turn starts')
})
