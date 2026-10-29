/**
 * BOO-166: opt-in replay-based undo
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createSandbox } from '../engine.js'
import { loadGameYamlText } from '../loader.js'
import { isUndoable, undoLastAction } from './undo.js'
import type { Action } from '../types/concepts.js'

// ---------------------------------------------------------------------------
// isUndoable helper
// ---------------------------------------------------------------------------

test('isUndoable returns true for action with undoable: true', () => {
  const action: Action = { id: 'foo', timing: 'always', when: null, cost: null, effect: null, undoable: true }
  assert.ok(isUndoable(action))
})

test('isUndoable returns false for action without undoable field', () => {
  const action: Action = { id: 'bar', timing: 'always', when: null, cost: null, effect: null }
  assert.ok(!isUndoable(action))
})

// ---------------------------------------------------------------------------
// YAML parsing
// ---------------------------------------------------------------------------

test('parseAction parses undo: true from YAML', () => {
  const yaml = `
id: undo_game
name: Undo Game
players: { min: 1, max: 1 }
flow:
  - phase: main
    turn:
      - step: choose
        options:
          - action_a:
              undo: true
          - action_b: ~
`
  const { definition } = loadGameYamlText(yaml)
  const step = definition.flow.phases[0]!.steps[0]!
  const a = step.options.find((o) => o.id === 'action_a')!
  const b = step.options.find((o) => o.id === 'action_b')!
  assert.ok(a.undoable === true, 'action_a should be undoable')
  assert.ok(!b.undoable, 'action_b should not be undoable')
})

test('parseAction parses undoable: true from YAML', () => {
  const yaml = `
id: undo_game2
name: Undo Game 2
players: { min: 1, max: 1 }
flow:
  - phase: main
    turn:
      - step: choose
        options:
          - action_x:
              undoable: true
`
  const { definition } = loadGameYamlText(yaml)
  const step = definition.flow.phases[0]!.steps[0]!
  const x = step.options.find((o) => o.id === 'action_x')!
  assert.ok(x.undoable === true)
})

// ---------------------------------------------------------------------------
// Engine-level undo
// ---------------------------------------------------------------------------

function makeEngine() {
  const engine = createSandbox({
    id: 'undo_test',
    seed: '0',
    players: [{ id: 'p1', name: 'Player 1' }],
    entities: [
      {
        id: 'hero',
        type: 'hero',
        tags: [],
        props: { strength: 4 },
        space: 'field',
        owner: 'p1',
      },
    ],
  })
  engine.setBinding('hero', engine.getState().entities.get('hero'))
  return engine
}

test('undoLastAction reverts state after a marked undoable effect', () => {
  const engine = makeEngine()
  assert.equal(engine.getStat('hero', 'strength'), 4)

  engine.markNextEffectUndoable()
  engine.runEffect('gain(hero, strength, 5)', 'p1')
  assert.equal(engine.getStat('hero', 'strength'), 9, 'effect applied')

  undoLastAction(engine)
  assert.equal(engine.getStat('hero', 'strength'), 4, 'effect reverted')
})

test('undoLastAction throws when no undoable checkpoint exists', () => {
  const engine = makeEngine()

  // Run WITHOUT marking as undoable
  engine.runEffect('gain(hero, strength, 5)', 'p1')

  assert.throws(
    () => undoLastAction(engine),
    /No undoable action to undo/,
  )
})

test('undoLastAction is unavailable after a non-undoable effect follows', () => {
  const engine = makeEngine()

  engine.markNextEffectUndoable()
  engine.runEffect('gain(hero, strength, 5)', 'p1')

  // Another non-undoable effect clears the checkpoint
  engine.runEffect('gain(hero, strength, 1)', 'p1')

  assert.throws(
    () => undoLastAction(engine),
    /No undoable action to undo/,
  )
})

test('undo can be called again after marking a new undoable effect', () => {
  const engine = makeEngine()

  engine.markNextEffectUndoable()
  engine.runEffect('gain(hero, strength, 5)', 'p1')
  undoLastAction(engine)
  assert.equal(engine.getStat('hero', 'strength'), 4)

  // Second undoable action
  engine.markNextEffectUndoable()
  engine.runEffect('gain(hero, strength, 10)', 'p1')
  assert.equal(engine.getStat('hero', 'strength'), 14)
  undoLastAction(engine)
  assert.equal(engine.getStat('hero', 'strength'), 4)
})
