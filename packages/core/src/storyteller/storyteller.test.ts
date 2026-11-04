/**
 * BOO-173: storyteller / npc actor (D23).
 * A storyteller draws an event each round without occupying a player seat.
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadGameYamlText } from '../flow/load.js'
import { FlowGame } from '../flow/game.js'
import { legalActionBot } from '../play/session.js'
import type { DecisionRequest } from '../types/decisions.js'
import { definePrimitive, getPrimitive } from '../primitives/registry.js'
import { playerWinner } from '../types/winner.js'
import type { PlayerView } from '../types/state.js'

// --- Test-only primitives (registered once) ---------------------------------

const picked: unknown[] = []

function ensurePrimitives(): void {
  if (!getPrimitive('st_seed_events')) {
    definePrimitive({
      name: 'st_seed_events',
      params: {},
      returns: { kind: 'any' },
      run(ctx) {
        for (let i = 1; i <= 8; i++) {
          ctx.emit({
            type: 'entity_created',
            payload: {
              entity: {
                id: `ev${i}`,
                type: 'event_card',
                tags: [],
                props: { n: i },
                space: 'event_deck',
                owner: null,
              },
            },
          })
        }
        return true
      },
    })
  }
  if (!getPrimitive('st_menu')) {
    definePrimitive({
      name: 'st_menu',
      params: {},
      returns: { kind: 'entityList' },
      run() {
        return ['alpha', 'beta', 'gamma']
      },
    })
  }
  if (!getPrimitive('st_record')) {
    definePrimitive({
      name: 'st_record',
      params: { value: { type: { kind: 'any' } } },
      returns: { kind: 'any' },
      run(_ctx, args) {
        picked.push(args['value'])
        return args['value']
      },
    })
  }
}

const SPACES = `
spaces:
  event_deck: { type: deck, visibility: hidden }
  event_discard: { type: pile }
`

const WITH_STORYTELLER = `
game: Storyteller Rounds
players: { min: 2, max: 2 }
${SPACES}
storyteller:
  id: weather
  name: The Weather
  flows:
    - on: round_started
      chance: 100
      do: "draw(event_deck, event_discard)"

flow:
  - phase: setup
    do: "st_seed_events()"
  - phase: main
    order: clockwise
    turn:
      - step: act
        options:
          - pass: null
`

const WITHOUT_STORYTELLER = WITH_STORYTELLER.replace(/storyteller:[\s\S]*?\nflow:/, 'flow:')

type Seat = { id: string; name: string; kind: 'bot' }
const SEATS: Seat[] = [
  { id: 'alice', name: 'Alice', kind: 'bot' },
  { id: 'bob', name: 'Bob', kind: 'bot' },
]

function makeGame(yaml: string, seed = 'st-1') {
  ensurePrimitives()
  const { definition } = loadGameYamlText(yaml, 'st.yaml')
  return new FlowGame({ definition, seed, players: SEATS })
}

/** Drive `n` player decisions; record who was asked and the view each saw. */
function play(game: FlowGame, n: number) {
  const askedPlayers: string[] = []
  const views: PlayerView[] = []
  let result = game.start()
  for (let i = 0; i < n; i++) {
    assert.ok(result.pendingDecision, `expected decision ${i + 1}`)
    const req: DecisionRequest = result.pendingDecision
    askedPlayers.push(req.player)
    views.push(structuredClone(game.view(req.player)))
    result = game.submit({
      type: 'answer',
      id: req.id,
      player: req.player,
      value: legalActionBot(null, req),
    })
  }
  return { askedPlayers, views, result }
}

test('storyteller section parses (storyteller and npc alias)', () => {
  const a = loadGameYamlText(WITH_STORYTELLER, 'a.yaml').definition.storyteller
  assert.equal(a?.id, 'weather')
  assert.equal(a?.name, 'The Weather')
  assert.equal(a?.policy.kind, 'random')
  assert.equal(a?.flows.length, 1)
  assert.equal(a?.flows[0]?.on, 'round_started')
  assert.equal(a?.flows[0]?.chance, 100)

  const npcYaml = WITH_STORYTELLER.replace('storyteller:', 'npc:')
  const b = loadGameYamlText(npcYaml, 'b.yaml').definition.storyteller
  assert.equal(b?.id, 'weather')

  assert.equal(loadGameYamlText(WITHOUT_STORYTELLER, 'c.yaml').definition.storyteller, undefined)
})

test('storyteller draws an event each round without taking a seat', () => {
  const game = makeGame(WITH_STORYTELLER)
  // 6 passes = 3 full rounds; round 4 has just begun.
  const { askedPlayers, views } = play(game, 6)

  const discard = game.engineRef.getState().spaces.get('event_discard')?.entities ?? []
  assert.deepEqual(discard, ['ev1', 'ev2', 'ev3', 'ev4'], 'one draw at the start of each of 4 rounds')

  // Seat order is untouched: only the two real players are ever asked.
  assert.deepEqual(askedPlayers, ['alice', 'bob', 'alice', 'bob', 'alice', 'bob'])
  assert.equal(game.engineRef.getState().players.length, 2)
  for (const v of views) {
    assert.deepEqual(v.players.map((p) => p.id), ['alice', 'bob'])
  }
  assert.match(game.log.join('\n'), /The Weather acts \(round_started\)/)
})

test('player count, turn order and views match a game with no storyteller', () => {
  const withSt = play(makeGame(WITH_STORYTELLER), 5)
  const without = play(makeGame(WITHOUT_STORYTELLER), 5)

  assert.deepEqual(withSt.askedPlayers, without.askedPlayers)
  for (let i = 0; i < withSt.views.length; i++) {
    const a = withSt.views[i]!
    const b = without.views[i]!
    assert.deepEqual(a.players, b.players)
    assert.equal(a.flowState.turn, b.flowState.turn)
    assert.equal(a.flowState.round, b.flowState.round)
    assert.equal(a.flowState.activePlayer, b.flowState.activePlayer)
    assert.equal(a.pendingDecision?.player, b.pendingDecision?.player)
    // Hidden event deck stays hidden from players.
    assert.equal(a.spaces['event_deck']?.entities.every((e) => !e.revealed), true)
  }
})

test('storyteller does not win unless the pack says so', () => {
  const noWin = makeGame(WITH_STORYTELLER)
  const r = play(noWin, 4).result
  assert.equal(r.ended, false)
  assert.equal(r.winner, null)

  const winYaml = WITH_STORYTELLER.replace(
    'do: "draw(event_deck, event_discard)"',
    'do: "end_game(weather)"',
  )
  const game = makeGame(winYaml)
  const res = game.start()
  assert.equal(res.ended, true)
  assert.deepEqual(res.winner, playerWinner('weather'))
  assert.match(res.log.join('\n'), /weather wins\./)
  // Still not a seat.
  assert.equal(game.engineRef.getState().players.some((p) => p.id === 'weather'), false)
})

test('chance gates a flow deterministically per seed', () => {
  const yaml = WITH_STORYTELLER.replace('chance: 100', 'chance: 50')
  const counts = (seed: string) => {
    const g = makeGame(yaml, seed)
    play(g, 20)
    return g.engineRef.getState().spaces.get('event_discard')?.entities.length ?? 0
  }
  const a = counts('chance-a')
  assert.equal(counts('chance-a'), a, 'same seed, same draws')
  assert.ok(a > 0 && a < 11, `50% over 11 rounds should be partial, got ${a}`)

  const zero = makeGame(WITH_STORYTELLER.replace('chance: 100', 'chance: 0'))
  play(zero, 6)
  assert.equal(zero.engineRef.getState().spaces.get('event_discard')?.entities.length ?? 0, 0)
})

test('flows can fire a custom trigger that another flow answers', () => {
  const yaml = `
game: Chain
players: { min: 2, max: 2 }
${SPACES}
storyteller:
  id: weather
  flows:
    - on: turn_ended
      do: "fire_trigger(storm)"
    - on: storm
      do: "draw(event_deck, event_discard)"
flow:
  - phase: setup
    do: "st_seed_events()"
  - phase: main
    turn:
      - step: act
        options:
          - pass: null
`
  const game = makeGame(yaml)
  play(game, 3)
  const discard = game.engineRef.getState().spaces.get('event_discard')?.entities ?? []
  assert.equal(discard.length, 3, 'each turn end fired storm, which drew once')
})

test('random policy answers storyteller choices; scripted policy follows its script', () => {
  const base = (policy: string) => `
game: Choices
players: { min: 2, max: 2 }
storyteller:
  id: fate
${policy}
  flows:
    - on: turn_started
      do:
        - bind: pick
          from: "choose(st_menu())"
          then: "st_record(pick)"
flow:
  - phase: main
    turn:
      - step: act
        options:
          - pass: null
`
  // random: deterministic for a seed, never asks a seated player
  picked.length = 0
  const r1 = makeGame(base('  policy: random'), 'fate-1')
  const { askedPlayers } = play(r1, 6)
  assert.ok(askedPlayers.every((p) => p === 'alice' || p === 'bob'))
  const first = [...picked]
  assert.ok(first.length >= 6)
  picked.length = 0
  play(makeGame(base('  policy: random'), 'fate-1'), 6)
  assert.deepEqual(picked, first)
  assert.ok(first.every((v) => ['alpha', 'beta', 'gamma'].includes(String(v))))

  // scripted: answers in order, then falls back to the first option
  picked.length = 0
  play(makeGame(base('  policy: scripted\n  script: [gamma, beta, nope]'), 'fate-2'), 5)
  assert.deepEqual(picked.slice(0, 5), ['gamma', 'beta', 'alpha', 'alpha', 'alpha'])
})

test('weighted table picks per firing, deterministic per seed', () => {
  const yaml = `
game: Table
players: { min: 2, max: 2 }
storyteller:
  id: fate
  flows:
    - on: turn_started
      table:
        - { weight: 1, do: "st_record(rare)" }
        - { weight: 0, do: "st_record(never)" }
        - { weight: 9, do: "st_record(common)" }
flow:
  - phase: main
    turn:
      - step: act
        options:
          - pass: null
`
  picked.length = 0
  play(makeGame(yaml, 't-1'), 30)
  assert.ok(!picked.includes('never'))
  const common = picked.filter((v) => v === 'common').length
  const rare = picked.filter((v) => v === 'rare').length
  assert.ok(common > rare, `weights bias picks (common ${common}, rare ${rare})`)
  const again = [...picked]
  picked.length = 0
  play(makeGame(yaml, 't-1'), 30)
  assert.deepEqual(picked, again)
})

test('a self-feeding flow does not loop forever', () => {
  const yaml = `
game: Loop
players: { min: 2, max: 2 }
${SPACES}
storyteller:
  id: weather
  flows:
    - on: ping
      do: "fire_trigger(ping)"
    - on: turn_started
      do: "fire_trigger(ping)"
flow:
  - phase: main
    turn:
      - step: act
        options:
          - pass: null
`
  const game = makeGame(yaml)
  const res = game.start()
  assert.ok(res.pendingDecision)
})
