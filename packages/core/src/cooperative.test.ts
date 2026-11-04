/**
 * Cooperative games and the rule-writing kit:
 *   - `mode: cooperative` with `end: { win_when, lose_when }` (shared win / loss)
 *   - chaining triggers (`chain:`), `on:` without the `custom:` prefix,
 *     `fire_trigger(name, key: value)` payloads
 *   - `repeat:` steps, `rules.x` in expressions
 *   - kit primitives (and/or/not/gt.., players, owned_by, where, contents, prop,
 *     populate, log) and `pay(..., only:)`
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createEngine } from './engine.js'
import { FlowGame } from './flow/game.js'
import { loadGameYamlText } from './flow/load.js'
import { isLoadError } from './loader.js'
import type { Entity } from './types/concepts.js'
import type { DecisionRequest } from './types/decisions.js'

const SEATS = [
  { id: 'a', name: 'Ann', kind: 'human' as const },
  { id: 'b', name: 'Bo', kind: 'human' as const },
]

function load(yaml: string) {
  return loadGameYamlText(yaml, 'coop.yaml').definition
}

function engineFor(yaml: string) {
  const engine = createEngine(load(yaml))
  engine.startGame(SEATS.map((s) => ({ id: s.id, name: s.name })), 'coop-seed')
  return engine
}

function card(id: string, space: string, props: Record<string, unknown> = {}, owner: string | null = null): Entity {
  return { id, type: 'card', tags: [], props, space, owner }
}

function legal(request: DecisionRequest | null): string[] {
  return (request?.options ?? []).filter((o) => !o.disabled).map((o) => String(o.value))
}

// ---------------------------------------------------------------------------
// mode: cooperative + win_when / lose_when
// ---------------------------------------------------------------------------

const COOP = `
game: Coop
mode: cooperative
players: { min: 2, max: 2 }
flow:
  - phase: main
    order: clockwise
    turn:
      - step: act
        options:
          - build: "gain(team, progress, 1)"
          - slip: "gain(team, danger, 1)"
end:
  win_when: "gte(getStat(team, progress), 2)"
  lose_when: "gte(getStat(team, danger), 2)"
`

function playCoop(answers: string[]) {
  const game = new FlowGame({ definition: load(COOP), seed: 'coop', players: SEATS })
  let result = game.start()
  for (const a of answers) result = game.submit(a)
  return { game, result }
}

test('cooperative win: win_when ends the game with winner "all"', () => {
  const { game, result } = playCoop(['build', 'build'])
  assert.equal(result.ended, true)
  assert.deepEqual(result.winner, { kind: 'all' })
  assert.ok(game.log.includes('All players win.'))
})

test('cooperative loss: lose_when ends the game with no winner', () => {
  const { game, result } = playCoop(['slip', 'slip'])
  assert.equal(result.ended, true)
  assert.equal(result.winner, null)
  assert.ok(game.log.includes('All players lose.'))
})

test('the game keeps going while neither end condition holds', () => {
  const { result } = playCoop(['build', 'slip'])
  assert.equal(result.ended, false)
  assert.equal(result.pendingDecision?.player, 'a')
})

test('a win beats a loss reached by the same effect', () => {
  const yaml = COOP.replace('lose_when: "gte(getStat(team, danger), 2)"', 'lose_when: "gte(getStat(team, progress), 2)"')
  const game = new FlowGame({ definition: load(yaml), seed: 'both', players: SEATS })
  game.start()
  game.submit('build')
  const result = game.submit('build')
  assert.deepEqual(result.winner, { kind: 'all' })
})

test('win_when in a competitive game must name the winner', () => {
  const yaml = COOP.replace('mode: cooperative\n', '')
  assert.throws(
    () => load(yaml),
    (err: unknown) => isLoadError(err) && /needs end.winner/.test(err.message),
  )
  const named = yaml.replace('lose_when:', 'winner: current_player\n  lose_when:')
  assert.equal(load(named).mode, undefined)
})

test('mode must be cooperative or competitive; end.when cannot mix with win_when', () => {
  assert.throws(() => load(COOP.replace('mode: cooperative', 'mode: solo')), /mode must be/)
  assert.throws(() => load(COOP.replace('end:', 'end:\n  when: "true"')), /cannot be combined/)
  const competitive = COOP.replace('mode: cooperative', 'mode: competitive').replace(
    'lose_when:',
    'winner: current_player\n  lose_when:',
  )
  assert.equal(load(competitive).mode, 'competitive')
})

// ---------------------------------------------------------------------------
// Triggers: chain, on-without-prefix, fire_trigger payload
// ---------------------------------------------------------------------------

test('on: ping listens for custom:ping and reads the fire_trigger payload', () => {
  const engine = engineFor(`
game: Echo
players: { min: 1, max: 2 }
triggers:
  - id: echo
    on: ping
    do: "gain(triggeredBy.payload.who, pings, triggeredBy.payload.amount)"
`)
  engine.runEffect('fire_trigger(ping, who: a, amount: 3)', 'a')
  assert.equal(engine.getStat('a', 'pings'), 3)
})

test('a trigger cannot re-enter itself unless it declares chain', () => {
  const countPings = (chain: string): number => {
    const engine = engineFor(`
game: Relay
players: { min: 1, max: 2 }
triggers:
  - id: relay
    on: ping
    ${chain}
    do:
      - "gain(game, pings, 1)"
      - condition: "lt(getStat(game, pings), 5)"
        then: "fire_trigger(ping)"
`)
    engine.runEffect('fire_trigger(ping)', 'a')
    return engine.getStat('game', 'pings')
  }
  assert.equal(countPings(''), 1, 'guarded: the nested ping is ignored')
  assert.equal(countPings('chain: true'), 5, 'chained: pings until the condition stops it')
})

test('chain: N bounds the nesting depth', () => {
  const engine = engineFor(`
game: Runaway
players: { min: 1, max: 2 }
triggers:
  - id: runaway
    on: ping
    chain: 3
    do:
      - "gain(game, pings, 1)"
      - "fire_trigger(ping)"
`)
  engine.runEffect('fire_trigger(ping)', 'a')
  assert.equal(engine.getStat('game', 'pings'), 3)
})

// ---------------------------------------------------------------------------
// repeat: and rules.x
// ---------------------------------------------------------------------------

const REPEAT = `
game: Repeat
players: { min: 2, max: 2 }
rules:
  actions: 3
flow:
  - phase: main
    order: clockwise
    turn:
      - step: act
        repeat: rules.actions
        options:
          - work: "gain(current_player, work, 1)"
          - rest: null
      - step: wrap
        do: "gain(current_player, turns, 1)"
`

test('a repeat step runs rules.actions times, then the turn moves on', () => {
  const game = new FlowGame({ definition: load(REPEAT), seed: 'rep', players: SEATS })
  let result = game.start()
  const engine = game.engineRef
  const who: string[] = []
  for (let i = 0; i < 6; i++) {
    who.push(result.pendingDecision!.player)
    result = game.submit('work')
  }
  assert.deepEqual(who, ['a', 'a', 'a', 'b', 'b', 'b'])
  assert.equal(engine.getStat('a', 'work'), 3)
  assert.equal(engine.getStat('a', 'turns'), 1)
  assert.equal(engine.getStat('b', 'turns'), 1)
  assert.equal(result.pendingDecision?.player, 'a', 'a second round begins')
})

test('a repeat step whose when is false is skipped as a whole', () => {
  const game = new FlowGame({
    definition: load(`
game: Skip
players: { min: 2, max: 2 }
flow:
  - phase: main
    order: clockwise
    turn:
      - step: act
        when: "eq(1, 2)"
        repeat: 3
        options:
          - work: "gain(current_player, work, 1)"
      - step: wrap
        options:
          - ok: "gain(current_player, turns, 1)"
`),
    seed: 'rep2',
    players: SEATS,
  })
  let result = game.start()
  assert.deepEqual(legal(result.pendingDecision), ['ok'], 'the step after the skipped one is offered first')
  result = game.submit('ok')
  assert.equal(result.pendingDecision?.player, 'b')
  assert.equal(game.engineRef.getStat('a', 'turns'), 1)
})

test('a repeat step with no legal option ends at once', () => {
  const game = new FlowGame({
    definition: load(`
game: Nothing
players: { min: 2, max: 2 }
flow:
  - phase: main
    order: clockwise
    turn:
      - step: act
        repeat: 3
        options:
          - work:
              when: "eq(1, 2)"
              do: "gain(current_player, work, 1)"
      - step: wrap
        options:
          - ok: "gain(current_player, turns, 1)"
`),
    seed: 'rep3',
    players: SEATS,
  })
  const result = game.start()
  assert.deepEqual(legal(result.pendingDecision), ['ok'])
})

test('rules.name reads the rules: default in expressions', () => {
  const engine = engineFor(`
game: Rules
players: { min: 1, max: 2 }
rules:
  cap: 4
`)
  assert.equal(engine.runEffect('gain(a, score, rules.cap)', 'a').ended, false)
  assert.equal(engine.getStat('a', 'score'), 4)
})

// ---------------------------------------------------------------------------
// Kit primitives
// ---------------------------------------------------------------------------

const KIT = `
game: Kit
players: { min: 2, max: 2 }
board:
  type: graph
  nodes:
    - { id: x, research: true, size: 3 }
    - y
  edges: [[x, y]]
entities:
  token:
    props:
      color: { type: string, required: true }
    tables: []
  tile:
    props: {}
    tables: []
`

function run(engine: ReturnType<typeof engineFor>, effect: string): unknown {
  const result = engine.runEffect(effect, 'a')
  assert.equal(result.fizzled, undefined, `${effect} fizzled`)
  return result.value
}

test('logic and comparisons', () => {
  const engine = engineFor(KIT)
  assert.equal(run(engine, 'and(gt(2, 1), gte(2, 2), lt(1, 2), lte(2, 2))'), true)
  assert.equal(run(engine, 'and(gt(1, 2), gt(boom, 1))'), false, 'and short-circuits')
  assert.equal(run(engine, 'or(gt(1, 2), gte(3, 3))'), true)
  assert.equal(run(engine, 'or(gt(2, 1), gt(boom, 1))'), true, 'or short-circuits')
  assert.equal(run(engine, 'or(lt(2, 1), gt(1, 2))'), false)
  assert.equal(run(engine, 'not(gt(1, 2))'), true)
  assert.equal(run(engine, 'not(eq(1, 1))'), false)
})

test('players, owned_by, where, first, contents, zone, round', () => {
  const engine = engineFor(KIT)
  engine.addEntity({ id: 'pawn_a', type: 'pawn', tags: [], props: {}, space: 'x', owner: 'a' })
  engine.addEntity({ id: 'pawn_b', type: 'pawn', tags: [], props: {}, space: 'y', owner: 'b' })
  engine.addEntity(card('c1', 'hand:a', { city: 'x' }, 'a'))
  assert.deepEqual((run(engine, 'players()') as Array<{ id: string }>).map((p) => p.id), ['a', 'b'])
  assert.deepEqual((run(engine, 'owned_by(a, pawn)') as Entity[]).map((e) => e.id), ['pawn_a'])
  assert.deepEqual((run(engine, 'owned_by(b, pawn)') as Entity[]).map((e) => e.id), ['pawn_b'])
  assert.equal(run(engine, 'where(pawn)'), 'x')
  assert.equal(run(engine, 'where(pawn, b)'), 'y')
  assert.equal(run(engine, 'where(ship)'), null)
  assert.equal((run(engine, 'first(owned_by(b, pawn))') as Entity).id, 'pawn_b')
  assert.equal(run(engine, 'first(owned_by(a, ship))'), null)
  assert.equal(run(engine, 'zone(hand, b)'), 'hand:b')
  assert.deepEqual((run(engine, 'contents(zone(hand, a))') as Entity[]).map((e) => e.id), ['c1'])
  assert.deepEqual(run(engine, 'contents(zone(hand, b))'), [])
  assert.equal(run(engine, 'round()'), 1)
})

test('prop reads entity props, board node data and a fallback', () => {
  const engine = engineFor(KIT)
  engine.addEntity(card('c1', 'deck', { color: 'red' }))
  assert.equal(run(engine, 'prop(c1, color)'), 'red')
  assert.equal(run(engine, 'prop(x, research)'), true)
  assert.equal(run(engine, 'prop(x, size)'), 3)
  assert.equal(run(engine, 'prop(y, research)'), null)
  assert.equal(run(engine, 'prop(y, size, 7)'), 7)
  assert.equal(run(engine, 'prop(c1, missing, 0)'), 0)
})

test('populate spawns table rows, copies and owners; log adds a game-log line', () => {
  const definition = load(KIT)
  definition.entityTemplates.push(
    { id: 'red_token', type: 'token', tags: ['t'], copies: 2, props: { color: 'red' } },
    { id: 'blue_token', type: 'token', tags: [], copies: 1, props: { color: 'blue' } },
    { id: 'tile', type: 'tile', tags: [], copies: 1, props: {} },
  )
  const engine = createEngine(definition)
  engine.startGame(SEATS.map((s) => ({ id: s.id, name: s.name })), 'pop')
  assert.equal(run(engine, 'populate(token, bag)'), 3)
  assert.deepEqual(engine.getState().spaces.get('bag')?.entities, ['red_token#1', 'red_token#2', 'blue_token'])
  assert.equal(engine.getState().entities.get('red_token#1')?.props['color'], 'red')
  run(engine, 'populate(tile, x, owner: b)')
  const owned = engine.getState().entities.get('tile:b')
  assert.equal(owned?.space, 'x')
  assert.equal(owned?.owner, 'b')
  assert.throws(() => engine.runEffect('populate(nothing, bag)', 'a'), /unknown entity type/)

  const result = engine.runEffect("log('{} meets {} at {}', a, b, x)", 'a')
  assert.equal(result.value, 'Ann meets Bo at x')
  assert.ok(result.events.some((e) => e.type === 'custom:log' && e.payload['text'] === 'Ann meets Bo at x'))
})

test('pay(only:) skips groups that are not allowed', () => {
  const engine = engineFor(KIT)
  for (const [i, color] of ['red', 'red', 'red', 'blue', 'blue', 'blue'].entries()) {
    engine.addEntity(card(`k${i}`, 'hand:a', { color }, 'a'))
  }
  engine.addEntity({ id: 'blue', type: 'disease', tags: [], props: {}, space: 'diseases', owner: null })

  // Both colors are payable, so an unrestricted pay asks which one.
  const asked = engine.runEffect('pay(3, zone(hand, a), matching: color, to: discard)', 'a')
  assert.deepEqual(asked.pendingDecision?.options?.map((o) => o.value).sort(), ['blue', 'red'])

  // `only` names the allowed values (entities count by id): no question, blue is paid.
  const paid = run(engine, 'pay(3, zone(hand, a), matching: color, to: discard, only: contents(diseases))')
  assert.deepEqual(paid, ['k3', 'k4', 'k5'])
  assert.equal(engine.getState().spaces.get('discard')?.entities.length, 3)
})
