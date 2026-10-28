/**
 * End-condition evaluator tests (BOO-152).
 *
 * Covers: threshold win, empty-hand win, draw (tie),
 * cooperative / shared loss, and check_end primitive.
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createEngine } from '../engine.js'
import { emptyDefinition } from '../definition.js'
import '../primitives/builtins.js'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const TRUE_EXPR = { kind: 'literal' as const, value: true }
const FALSE_EXPR = { kind: 'literal' as const, value: false }
const litStr = (s: string) => ({ kind: 'literal' as const, value: s })
const noOp = { kind: 'sequence' as const, steps: [] }

// ---------------------------------------------------------------------------
// Threshold win
// ---------------------------------------------------------------------------

test('threshold win: endCondition = true, winner = player id → player wins', () => {
  const engine = createEngine(emptyDefinition({
    endCondition: TRUE_EXPR,
    winner: litStr('p1'),
  }))
  engine.startGame([{ id: 'p1', name: 'Alice' }, { id: 'p2', name: 'Bob' }])
  assert.equal(engine.getState().ended, false)

  const result = engine.runEffect(noOp, 'p1')
  assert.equal(result.ended, true)
  assert.deepEqual(result.winner, { kind: 'player', ids: ['p1'] })
  assert.equal(engine.getState().winner?.kind, 'player')
})

// ---------------------------------------------------------------------------
// Empty-hand win (using count via direct AST)
// ---------------------------------------------------------------------------

test('empty-hand win: endCondition checks count of a hand binding, ends when 0', () => {
  // endCondition: eq(count(hand), 0)
  // "hand" is a binding that holds the list of cards in the player's hand.
  const endCondition = {
    kind: 'call' as const,
    name: 'eq',
    positional: [
      {
        kind: 'call' as const,
        name: 'count',
        positional: [{ kind: 'ident' as const, path: ['hand'] }],
        args: {},
      },
      { kind: 'literal' as const, value: 0 },
    ],
    args: {},
  }

  const engine = createEngine(emptyDefinition({
    endCondition,
    winner: litStr('p1'),
  }))
  engine.startGame([{ id: 'p1', name: 'Alice' }])
  // Bind "hand" to an empty list — simulates player with no cards
  engine.setBinding('hand', [])

  const result = engine.runEffect(noOp, 'p1')
  assert.equal(result.ended, true)
  assert.deepEqual(result.winner, { kind: 'player', ids: ['p1'] })
})

// ---------------------------------------------------------------------------
// Draw (tie)
// ---------------------------------------------------------------------------

test('draw: winner = "draw" → draw outcome', () => {
  const engine = createEngine(emptyDefinition({
    endCondition: TRUE_EXPR,
    winner: litStr('draw'),
  }))
  engine.startGame([{ id: 'p1', name: 'Alice' }, { id: 'p2', name: 'Bob' }])
  const result = engine.runEffect(noOp, 'p1')
  assert.equal(result.ended, true)
  assert.deepEqual(result.winner, { kind: 'draw' })
})

// ---------------------------------------------------------------------------
// Cooperative / shared loss
// ---------------------------------------------------------------------------

test('shared loss: winner = false → game ends with no winner', () => {
  const engine = createEngine(emptyDefinition({
    endCondition: TRUE_EXPR,
    winner: FALSE_EXPR,
  }))
  engine.startGame([{ id: 'p1', name: 'Alice' }, { id: 'p2', name: 'Bob' }])
  const result = engine.runEffect(noOp, 'p1')
  assert.equal(result.ended, true)
  assert.equal(result.winner, null)
})

// ---------------------------------------------------------------------------
// endCondition = false → game never auto-ends
// ---------------------------------------------------------------------------

test('no end condition: game continues indefinitely', () => {
  const engine = createEngine(emptyDefinition({
    endCondition: FALSE_EXPR,
    winner: litStr('p1'),
  }))
  engine.startGame([{ id: 'p1', name: 'Alice' }])
  const result = engine.runEffect(noOp, 'p1')
  assert.equal(result.ended, false)
  assert.equal(result.winner, null)
})

// ---------------------------------------------------------------------------
// check_end primitive forces evaluation
// ---------------------------------------------------------------------------

test('check_end primitive: triggers end when endCondition is true', () => {
  // We set endCondition = true so check_end should end the game
  const engine = createEngine(emptyDefinition({
    endCondition: TRUE_EXPR,
    winner: litStr('all'),
  }))
  engine.startGame([{ id: 'p1', name: 'Alice' }])

  // check_end() as an effect — parse it as an AST call node
  const checkEndEffect = {
    kind: 'call' as const,
    name: 'check_end',
    positional: [],
    args: {},
  }
  const result = engine.runEffect(checkEndEffect, 'p1')
  assert.equal(result.ended, true)
  assert.deepEqual(result.winner, { kind: 'all' })
})

test('check_end primitive: no-op when endCondition is false', () => {
  const engine = createEngine(emptyDefinition({
    endCondition: FALSE_EXPR,
    winner: litStr('p1'),
  }))
  engine.startGame([{ id: 'p1', name: 'Alice' }])

  const checkEndEffect = {
    kind: 'call' as const,
    name: 'check_end',
    positional: [],
    args: {},
  }
  const result = engine.runEffect(checkEndEffect, 'p1')
  assert.equal(result.ended, false)
})

// ---------------------------------------------------------------------------
// All-players win ("cooperative win")
// ---------------------------------------------------------------------------

test('cooperative win: winner = "all" → all-players outcome', () => {
  const engine = createEngine(emptyDefinition({
    endCondition: TRUE_EXPR,
    winner: litStr('all'),
  }))
  engine.startGame([{ id: 'p1', name: 'Alice' }, { id: 'p2', name: 'Bob' }])
  const result = engine.runEffect(noOp, 'p1')
  assert.equal(result.ended, true)
  assert.deepEqual(result.winner, { kind: 'all' })
})

// ---------------------------------------------------------------------------
// Winner resolves to entity → extracts entity id
// ---------------------------------------------------------------------------

test('winner as entity: extracts id from entity object', () => {
  // endCondition = true, winner = ident resolving to an entity
  const engine = createEngine(emptyDefinition({
    endCondition: TRUE_EXPR,
    // winner reads the binding "winner_entity" which holds an entity object
    winner: { kind: 'ident' as const, path: ['winner_entity'] },
  }))
  engine.startGame([{ id: 'p1', name: 'Alice' }])
  engine.setBinding('winner_entity', { id: 'p1', type: 'player', tags: [], props: {}, space: '', owner: null })

  const result = engine.runEffect(noOp, 'p1')
  assert.equal(result.ended, true)
  assert.deepEqual(result.winner, { kind: 'player', ids: ['p1'] })
})
