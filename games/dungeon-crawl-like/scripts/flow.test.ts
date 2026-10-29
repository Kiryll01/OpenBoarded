/**
 * BOO-169: YAML flow for prep/kick/charity steps and dungeon_deal_each.
 * Integration and unit tests for the dungeon-primitives pack.
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createSandbox, FlowGame, loadFlowGameYamlText } from '@boardsmith/core'
import { registerDungeonPrimitives } from './dungeon-primitives.js'
import type { DecisionRequest } from '@boardsmith/core'

// Register primitives once (they guard against double-registration).
registerDungeonPrimitives({ winLevel: 10 })

// ---------------------------------------------------------------------------
// Minimal YAML — no entity tables, just the four flow steps.
// ---------------------------------------------------------------------------
const FLOW_YAML = `
game: Dungeon Flow Test
players: { min: 2, max: 2 }

flow:
  - phase: setup
    do:
      - dungeon_deal_each(door_deck, 2)

  - phase: main
    order: clockwise
    turn:
      - step: prep
        do: dungeon_prep()
      - step: kick_door
        do: dungeon_kick_door()
      - step: after_door
        do: dungeon_after_door()
      - step: charity
        do: dungeon_charity()
`

function makePlayers() {
  return [
    { id: 'alice', name: 'Alice', kind: 'bot' as const },
    { id: 'bob', name: 'Bob', kind: 'bot' as const },
  ]
}

// ---------------------------------------------------------------------------
// Test 1: integration — four steps are driven and logged in order
// ---------------------------------------------------------------------------
test('flow drives prep → kick_door → after_door → charity and logs them', () => {
  const { definition } = loadFlowGameYamlText(FLOW_YAML, 'flow_test.yaml')
  const game = new FlowGame({ definition, seed: 'flow-1', players: makePlayers() })

  let result = game.start()

  // Pump until game ends or we exceed a generous max-steps guard.
  for (let i = 0; i < 30 && result.pendingDecision; i++) {
    const dec = result.pendingDecision as DecisionRequest
    const options = dec.options ?? []
    // Pick first non-disabled option; default to 'done' / 'pass' / first value.
    const pick =
      options.find((o) => !o.disabled && String(o.value) === 'done') ??
      options.find((o) => !o.disabled && String(o.value) === 'pass') ??
      options.find((o) => !o.disabled)
    result = game.submit(pick?.value ?? 'pass')
  }

  const log = game.log.join('\n')
  assert.match(log, /Step prep/, 'prep step logged')
  assert.match(log, /Step kick_door/, 'kick_door step logged')
  assert.match(log, /Step after_door/, 'after_door step logged')
  assert.match(log, /Step charity/, 'charity step logged')
  // After a full turn, "Turn 2" or the second player's turn should appear.
  const hasTurn2 = /Turn 2:/.test(log) || /Phase main; bob/.test(log)
  assert.ok(hasTurn2, `expected turn progression in log:\n${log}`)
})

// ---------------------------------------------------------------------------
// Test 2: dungeon_deal_each distributes cards round-robin to each player
// ---------------------------------------------------------------------------
test('dungeon_deal_each deals N cards per-player from a deck', () => {
  const engine = createSandbox({
    seed: 'deal-1',
    players: [
      { id: 'alice', name: 'Alice' },
      { id: 'bob', name: 'Bob' },
    ],
    entities: [
      { id: 'c1', type: 'card', tags: [], props: {}, space: 'door_deck', owner: null },
      { id: 'c2', type: 'card', tags: [], props: {}, space: 'door_deck', owner: null },
      { id: 'c3', type: 'card', tags: [], props: {}, space: 'door_deck', owner: null },
      { id: 'c4', type: 'card', tags: [], props: {}, space: 'door_deck', owner: null },
    ],
  })

  const result = engine.runEffect('dungeon_deal_each(door_deck, 2)', 'alice')
  assert.ok(!result.pendingDecision, 'deal_each should not pause')

  const aliceHand = engine.getState().spaces.get('hand:alice')?.entities ?? []
  const bobHand = engine.getState().spaces.get('hand:bob')?.entities ?? []
  const deck = engine.getState().spaces.get('door_deck')?.entities ?? []

  assert.equal(aliceHand.length, 2, 'alice gets 2 cards')
  assert.equal(bobHand.length, 2, 'bob gets 2 cards')
  assert.equal(deck.length, 0, 'deck is empty')
})

// ---------------------------------------------------------------------------
// Test 3: combat kill at non-win level grants levels, no game_ended
// ---------------------------------------------------------------------------
test('combat: hero beats weak monster, gains a level, does not win at level 4', () => {
  const engine = createSandbox({
    seed: 'combat-1',
    players: [
      { id: 'alice', name: 'Alice' },
      { id: 'bob', name: 'Bob' },
    ],
    entities: [
      // Player state entity: level 3
      { id: 'pstate:alice', type: 'pstate', tags: [], props: { level: 3 }, space: 'pstate', owner: 'alice' },
      { id: 'pstate:bob', type: 'pstate', tags: [], props: { level: 1 }, space: 'pstate', owner: 'bob' },
      // Monster: level 1, rewards 1 treasure and 1 level
      { id: 'm1', type: 'monster', tags: ['monster'], props: { level: 1, levels: 1, treasures: 0 }, space: 'door_deck', owner: null },
    ],
  })

  // Start the combat effect — will pause for bob's interference choice.
  let result = engine.runEffect('combat(alice, m1)', 'alice')
  assert.ok(result.pendingDecision, 'should pause for interference')
  assert.equal(result.pendingDecision?.player, 'bob')

  // Bob passes on interference.
  result = engine.submitAnswer({
    type: 'answer',
    id: result.pendingDecision!.id,
    player: 'bob',
    value: 'pass',
  })
  assert.ok(!result.pendingDecision, 'no more pauses')
  assert.equal(result.ended, false, 'game should NOT end at level 4')

  // Alice's level should now be 4 (3 base + 1 kill modifier).
  const aliceLevel = engine.getStat('pstate:alice', 'level')
  assert.equal(aliceLevel, 4, 'alice levelled up after kill')
})

// ---------------------------------------------------------------------------
// Test 4: kill-only constraint — combat at level 9 ends the game
// ---------------------------------------------------------------------------
test('combat: hero at level 9 kills monster, reaches 10, game ends', () => {
  const engine = createSandbox({
    seed: 'combat-win',
    players: [
      { id: 'alice', name: 'Alice' },
      { id: 'bob', name: 'Bob' },
    ],
    entities: [
      { id: 'pstate:alice', type: 'pstate', tags: [], props: { level: 9 }, space: 'pstate', owner: 'alice' },
      { id: 'pstate:bob', type: 'pstate', tags: [], props: { level: 2 }, space: 'pstate', owner: 'bob' },
      // Monster with level 1 — hero at level 9 easily wins, gains 1 level → 10 = WIN_LEVEL.
      { id: 'm_boss', type: 'monster', tags: ['monster'], props: { level: 1, levels: 1, treasures: 0 }, space: 'door_deck', owner: null },
    ],
  })

  let result = engine.runEffect('combat(alice, m_boss)', 'alice')
  assert.ok(result.pendingDecision, 'pauses for bob interference')
  assert.equal(result.pendingDecision?.player, 'bob')

  result = engine.submitAnswer({
    type: 'answer',
    id: result.pendingDecision!.id,
    player: 'bob',
    value: 'pass',
  })

  assert.ok(!result.pendingDecision, 'no more pauses after win')
  assert.equal(result.ended, true, 'game should end when hero reaches level 10')
})
