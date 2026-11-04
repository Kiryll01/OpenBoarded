/**
 * BOO-155: skip, reverse, and last_round turn-order primitives.
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import './primitives.js'
import { loadGameYamlText } from './load.js'
import { FlowGame } from './game.js'

// ---------------------------------------------------------------------------
// Shared YAML templates
// ---------------------------------------------------------------------------

/** 3-player game where each turn offers skip_next or pass. */
const SKIP1_YAML = `
game: Skip1
players: { min: 3, max: 3 }
flow:
  - phase: main
    order: clockwise
    turn:
      - step: act
        options:
          - skip_next:
              do: "skip()"
          - pass:
              do: "end_game(null)"
`

/** 4-player game where first option skips 2, second ends. */
const SKIP2_YAML = `
game: Skip2
players: { min: 4, max: 4 }
flow:
  - phase: main
    order: clockwise
    turn:
      - step: act
        options:
          - skip2:
              do: "skip(2)"
          - pass:
              do: "end_game(null)"
`

/** 3-player game where first option reverses direction, second ends. */
const REVERSE_YAML = `
game: Reverse
players: { min: 3, max: 3 }
flow:
  - phase: main
    order: clockwise
    turn:
      - step: act
        options:
          - reverse_dir:
              do: "reverse()"
          - pass:
              do: "end_game(null)"
`

/** 3-player game where first option triggers last_round(2), second does nothing. */
const LAST_ROUND_YAML = `
game: LastRound
players: { min: 3, max: 3 }
flow:
  - phase: main
    order: clockwise
    turn:
      - step: act
        options:
          - trigger_last:
              do: "last_round(2)"
          - noop:
              do: "end_game(null)"
`

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

test('skip(1): next seat is skipped', () => {
  const { definition } = loadGameYamlText(SKIP1_YAML, 'skip1.yaml')
  const game = new FlowGame({
    definition,
    seed: 'skip1',
    players: [
      { id: 'alice', name: 'Alice', kind: 'bot' },
      { id: 'bob', name: 'Bob', kind: 'bot' },
      { id: 'carol', name: 'Carol', kind: 'bot' },
    ],
  })

  // Alice's turn — she chooses skip_next
  const r0 = game.start()
  assert.equal(r0.pendingDecision?.player, 'alice')
  assert.equal(game.flowState.skips, 0)

  // After skip, next player should be carol (bob is skipped)
  const r1 = game.submit('skip_next')
  assert.equal(r1.pendingDecision?.player, 'carol', 'bob should be skipped')
  assert.equal(game.flowState.activePlayer, 'carol')
  assert.equal(game.flowState.skips, 0, 'skips consumed by advance')

  // Carol ends the game
  const r2 = game.submit('pass')
  assert.equal(r2.ended, true)
})

test('skip(2): next two seats are skipped', () => {
  const { definition } = loadGameYamlText(SKIP2_YAML, 'skip2.yaml')
  const game = new FlowGame({
    definition,
    seed: 'skip2',
    players: [
      { id: 'alice', name: 'Alice', kind: 'bot' },
      { id: 'bob', name: 'Bob', kind: 'bot' },
      { id: 'carol', name: 'Carol', kind: 'bot' },
      { id: 'dave', name: 'Dave', kind: 'bot' },
    ],
  })

  // Alice skips 2
  const r0 = game.start()
  assert.equal(r0.pendingDecision?.player, 'alice')

  const r1 = game.submit('skip2')
  // bob and carol skipped; dave goes next
  assert.equal(r1.pendingDecision?.player, 'dave', 'bob and carol should be skipped')
  assert.equal(game.flowState.activePlayer, 'dave')

  const r2 = game.submit('pass')
  assert.equal(r2.ended, true)
})

test('reverse(): turn direction flips to counter-clockwise', () => {
  const { definition } = loadGameYamlText(REVERSE_YAML, 'reverse.yaml')
  const game = new FlowGame({
    definition,
    seed: 'rev1',
    players: [
      { id: 'alice', name: 'Alice', kind: 'bot' },
      { id: 'bob', name: 'Bob', kind: 'bot' },
      { id: 'carol', name: 'Carol', kind: 'bot' },
    ],
  })

  assert.equal(game.start().pendingDecision?.player, 'alice')
  assert.equal(game.flowState.direction, 1)

  // Alice reverses; clockwise becomes counter-clockwise
  const r1 = game.submit('reverse_dir')
  assert.equal(game.flowState.direction, -1)
  // With direction -1, from alice(0): (0 + (-1)) % 3 = -1 → +3 → 2 = carol
  assert.equal(r1.pendingDecision?.player, 'carol', 'direction reversed: carol before bob')
  assert.equal(game.flowState.activePlayer, 'carol')

  game.submit('pass')
})

test('last_round(n): remainingTurns is set and decremented on advance', () => {
  const { definition } = loadGameYamlText(LAST_ROUND_YAML, 'lastround.yaml')
  const game = new FlowGame({
    definition,
    seed: 'lr1',
    players: [
      { id: 'alice', name: 'Alice', kind: 'bot' },
      { id: 'bob', name: 'Bob', kind: 'bot' },
      { id: 'carol', name: 'Carol', kind: 'bot' },
    ],
  })

  // Alice triggers last_round(2)
  const r0 = game.start()
  assert.equal(r0.pendingDecision?.player, 'alice')
  assert.equal(game.flowState.remainingTurns, undefined)

  // Alice triggers last_round(2); advanceTurn decrements to 1 as it advances to bob
  const r1 = game.submit('trigger_last')
  assert.equal(r1.pendingDecision?.player, 'bob')
  assert.equal(game.flowState.activePlayer, 'bob')
  assert.equal(game.flowState.remainingTurns, 1, 'decremented once when advancing from alice to bob')
  assert.equal(r1.ended, false)
})

test('last_round countdown: game ends after the countdown reaches zero', () => {
  // Use LAST_ROUND_YAML but test with a game that has a "safe noop" option
  const YAML = `
game: LRFull
players: { min: 3, max: 3 }
flow:
  - phase: main
    order: clockwise
    turn:
      - step: act
        options:
          - trigger_last:
              do: "last_round(2)"
          - safe_noop:
              do: "skip(0)"
`
  const { definition } = loadGameYamlText(YAML, 'lrfull.yaml')
  const game = new FlowGame({
    definition,
    seed: 'lr2',
    players: [
      { id: 'alice', name: 'Alice', kind: 'bot' },
      { id: 'bob', name: 'Bob', kind: 'bot' },
      { id: 'carol', name: 'Carol', kind: 'bot' },
    ],
  })

  // Alice triggers last_round(2)
  game.start()
  game.submit('trigger_last')  // alice → remainingTurns = 2, advance to bob (remainingTurns → 1)

  assert.equal(game.flowState.activePlayer, 'bob')
  assert.equal(game.flowState.remainingTurns, 1)

  game.submit('safe_noop')     // bob → advance to carol (remainingTurns → 0)
  assert.equal(game.flowState.activePlayer, 'carol')
  assert.equal(game.flowState.remainingTurns, 0)
  assert.equal(game.flowState.skips, 0)

  // Carol's turn runs. After carol's act step, advanceTurn fires:
  // remainingTurns = 0 <= 0 → ended = true
  const r = game.submit('safe_noop')
  assert.equal(r.ended, true, 'game ends after last-round countdown reaches zero')
})

test('last_round never lengthens a countdown already running', () => {
  const YAML = `
game: LRMin
players: { min: 3, max: 3 }
flow:
  - phase: main
    order: clockwise
    turn:
      - step: act
        options:
          - long:
              do: "last_round(5)"
          - short:
              do: "last_round(1)"
          - again:
              do: "last_round(4)"
`
  const { definition } = loadGameYamlText(YAML, 'lrmin.yaml')
  const game = new FlowGame({
    definition,
    seed: 'lr-min',
    players: [
      { id: 'alice', name: 'Alice', kind: 'bot' },
      { id: 'bob', name: 'Bob', kind: 'bot' },
      { id: 'carol', name: 'Carol', kind: 'bot' },
    ],
  })
  game.start()
  game.submit('long') // 5, decremented to 4 on advance
  assert.equal(game.flowState.remainingTurns, 4)
  game.submit('again') // last_round(4) is not shorter than 4 (set to 4 before the advance): stays
  assert.equal(game.flowState.remainingTurns, 3)
  game.submit('short') // shortens to 1, then advance decrements to 0
  assert.equal(game.flowState.remainingTurns, 0)
})

test('last-round end fires custom:last_round_over, then names the winner from end.winner', () => {
  const YAML = `
game: LRScore
players: { min: 2, max: 2 }
stats:
  points: {}
triggers:
  - id: final_bonus
    on: custom:last_round_over
    effect: gain(bob, points, 3)
flow:
  - phase: main
    order: clockwise
    turn:
      - step: act
        options:
          - trigger_last:
              do: "last_round(1)"
          - bank:
              do: "gain(alice, points, 1)"
end:
  winner: max_by(players(), p => getStat(p, points))
`
  const { definition } = loadGameYamlText(YAML, 'lrscore.yaml')
  const game = new FlowGame({
    definition,
    seed: 'lr-score',
    players: [
      { id: 'alice', name: 'Alice', kind: 'bot' },
      { id: 'bob', name: 'Bob', kind: 'bot' },
    ],
  })
  game.start()
  game.submit('trigger_last') // alice; countdown 1 -> 0 when bob's turn starts
  const r = game.submit('bank') // bob's turn (his bank gains nothing for bob); then the round is over
  assert.equal(r.ended, true)
  // alice has 0, bob got +3 from the final-scoring trigger, so bob wins.
  assert.deepEqual(r.winner, { kind: 'player', ids: ['bob'] })
})
