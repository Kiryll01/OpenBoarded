/**
 * BOO-159: Constraint system tests.
 *
 * Three constraint types:
 *   1. must_play  — if the constraint's `when` is truthy, only that action is legal.
 *   2. location_gated — action `when` expression gates on actor location (uses existing `when` field).
 *   3. source_gated — action only legal when `source` binding matches required value.
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadGameYamlText } from '../flow/load.js'
import { FlowGame } from '../flow/game.js'
import { definePrimitive, getPrimitive } from '../primitives/registry.js'

// ---------------------------------------------------------------------------
// Shared mutable state for test primitives (same pattern as flow.test.ts)
// ---------------------------------------------------------------------------

const ctx = {
  courtCautionInHand: false,
  atLab: false,
}

function ensurePrimitives(): void {
  if (!getPrimitive('court_caution_in_hand')) {
    definePrimitive({
      name: 'court_caution_in_hand',
      params: {},
      returns: { kind: 'boolean' },
      run() {
        return ctx.courtCautionInHand
      },
    })
  }
  if (!getPrimitive('at_lab')) {
    definePrimitive({
      name: 'at_lab',
      params: {},
      returns: { kind: 'boolean' },
      run() {
        return ctx.atLab
      },
    })
  }
}

// ---------------------------------------------------------------------------
// YAML game definitions
// ---------------------------------------------------------------------------

const MUST_PLAY_YAML = `
game: Court Caution Test
players: { min: 1, max: 1 }

flow:
  - phase: main
    order: clockwise
    turn:
      - step: act
        options:
          - play_court_caution:
              constraints:
                - type: must_play
                  when: "court_caution_in_hand()"
              do: "end_game(current_player)"
          - normal_play:
              do: "end_game(current_player)"
          - pass:
              do: "end_game(false)"
`

const LOCATION_GATED_YAML = `
game: Location Gated Test
players: { min: 1, max: 1 }

flow:
  - phase: main
    order: clockwise
    turn:
      - step: act
        options:
          - cure:
              when: "at_lab()"
              do: "end_game(current_player)"
          - move:
              do: "end_game(false)"
`

const SOURCE_GATED_YAML = `
game: Source Gated Test
players: { min: 1, max: 1 }

flow:
  - phase: main
    order: clockwise
    turn:
      - step: gain_step
        options:
          - gain_level:
              constraints:
                - type: source_gated
                  source: kill
              do: "end_game(current_player)"
          - skip:
              do: "end_game(false)"
`

// ---------------------------------------------------------------------------
// 1. must_play tests
// ---------------------------------------------------------------------------

test('must_play: all options available when no must-play card in hand', () => {
  ensurePrimitives()
  ctx.courtCautionInHand = false

  const { definition } = loadGameYamlText(MUST_PLAY_YAML, 'must-play.yaml')
  const game = new FlowGame({
    definition,
    seed: 'mp-1',
    players: [{ id: 'alice', name: 'Alice', kind: 'human' }],
  })

  const result = game.start()
  assert.ok(result.pendingDecision, 'should have a pending decision')
  const ids = (result.pendingDecision.options ?? []).map((o) => o.value)
  assert.ok(ids.includes('play_court_caution'), 'play_court_caution should be offered')
  assert.ok(ids.includes('normal_play'), 'normal_play should be offered')
  assert.ok(ids.includes('pass'), 'pass should be offered')
})

test('must_play: only must-play action offered when card is in hand', () => {
  ensurePrimitives()
  ctx.courtCautionInHand = true

  const { definition } = loadGameYamlText(MUST_PLAY_YAML, 'must-play.yaml')
  const game = new FlowGame({
    definition,
    seed: 'mp-2',
    players: [{ id: 'alice', name: 'Alice', kind: 'human' }],
  })

  const result = game.start()
  assert.ok(result.pendingDecision, 'should have a pending decision')
  const ids = (result.pendingDecision.options ?? []).filter((o) => !o.disabled).map((o) => o.value)
  assert.deepEqual(ids, ['play_court_caution'], 'only play_court_caution should be offered')
})

test('must_play: choosing the must-play action wins the game', () => {
  ensurePrimitives()
  ctx.courtCautionInHand = true

  const { definition } = loadGameYamlText(MUST_PLAY_YAML, 'must-play.yaml')
  const game = new FlowGame({
    definition,
    seed: 'mp-3',
    players: [{ id: 'alice', name: 'Alice', kind: 'human' }],
  })

  game.start()
  const result = game.submit('play_court_caution')
  assert.equal(result.ended, true)
  assert.ok(result.winner && 'ids' in result.winner && result.winner.ids.includes('alice'))
})

// ---------------------------------------------------------------------------
// 2. location_gated tests (uses existing `when` expression on Action)
// ---------------------------------------------------------------------------

test('location_gated: cure not offered when not at lab', () => {
  ensurePrimitives()
  ctx.atLab = false

  const { definition } = loadGameYamlText(LOCATION_GATED_YAML, 'location.yaml')
  const game = new FlowGame({
    definition,
    seed: 'lg-1',
    players: [{ id: 'alice', name: 'Alice', kind: 'human' }],
  })

  const result = game.start()
  assert.ok(result.pendingDecision)
  const ids = (result.pendingDecision.options ?? []).filter((o) => !o.disabled).map((o) => o.value)
  assert.ok(!ids.includes('cure'), 'cure should not be offered outside lab')
  assert.ok(ids.includes('move'), 'move should be offered')
})

test('location_gated: cure offered when at lab', () => {
  ensurePrimitives()
  ctx.atLab = true

  const { definition } = loadGameYamlText(LOCATION_GATED_YAML, 'location.yaml')
  const game = new FlowGame({
    definition,
    seed: 'lg-2',
    players: [{ id: 'alice', name: 'Alice', kind: 'human' }],
  })

  const result = game.start()
  assert.ok(result.pendingDecision)
  const ids = (result.pendingDecision.options ?? []).map((o) => o.value)
  assert.ok(ids.includes('cure'), 'cure should be offered at lab')
  assert.ok(ids.includes('move'), 'move should also be offered')
})

// ---------------------------------------------------------------------------
// 3. source_gated tests
// ---------------------------------------------------------------------------

test('source_gated: gain_level not offered when source is not kill', () => {
  ensurePrimitives()

  const { definition } = loadGameYamlText(SOURCE_GATED_YAML, 'source.yaml')
  const game = new FlowGame({
    definition,
    seed: 'sg-1',
    players: [{ id: 'alice', name: 'Alice', kind: 'human' }],
    bindings: { source: 'explore' },
  })

  const result = game.start()
  assert.ok(result.pendingDecision)
  const ids = (result.pendingDecision.options ?? []).filter((o) => !o.disabled).map((o) => o.value)
  assert.ok(!ids.includes('gain_level'), 'gain_level should not be offered when source is not kill')
  assert.ok(ids.includes('skip'), 'skip should be offered')
})

test('source_gated: gain_level offered when source is kill', () => {
  ensurePrimitives()

  const { definition } = loadGameYamlText(SOURCE_GATED_YAML, 'source.yaml')
  const game = new FlowGame({
    definition,
    seed: 'sg-2',
    players: [{ id: 'alice', name: 'Alice', kind: 'human' }],
    bindings: { source: 'kill' },
  })

  const result = game.start()
  assert.ok(result.pendingDecision)
  const ids = (result.pendingDecision.options ?? []).map((o) => o.value)
  assert.ok(ids.includes('gain_level'), 'gain_level should be offered when source is kill')
  assert.ok(ids.includes('skip'), 'skip should also be offered')
})

test('source_gated: gain_level not offered when source binding is absent', () => {
  ensurePrimitives()

  const { definition } = loadGameYamlText(SOURCE_GATED_YAML, 'source.yaml')
  const game = new FlowGame({
    definition,
    seed: 'sg-3',
    players: [{ id: 'alice', name: 'Alice', kind: 'human' }],
  })
  // No source binding set — should default to not matching

  const result = game.start()
  assert.ok(result.pendingDecision)
  const ids = (result.pendingDecision.options ?? []).filter((o) => !o.disabled).map((o) => o.value)
  assert.ok(!ids.includes('gain_level'), 'gain_level should not be offered when source is unset')
})
