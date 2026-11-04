import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  compileCardEffect,
  COMPILED_EFFECT_KEY,
} from './compile.js'
import type { PrimitiveCall, Sequence, Binding } from '../types/concepts.js'
import { listPrimitives } from '../primitives/registry.js'
import { createEngine } from '../engine.js'
import { emptyDefinition } from '../definition.js'

// ---------------------------------------------------------------------------
// compileCardEffect unit tests
// ---------------------------------------------------------------------------

test('compileCardEffect parses a string expression', () => {
  const e = compileCardEffect('roll(1d6)')
  assert.equal(e.kind, 'call')
  assert.equal((e as PrimitiveCall).name, 'roll')
})

test('compileCardEffect compiles null to empty sequence', () => {
  const e = compileCardEffect(null)
  assert.equal(e.kind, 'sequence')
  assert.equal((e as Sequence).steps.length, 0)
})

test('compileCardEffect compiles lose_levels to a gain call', () => {
  const e = compileCardEffect({ type: 'lose_levels', n: 2 })
  assert.equal(e.kind, 'call')
  assert.equal((e as PrimitiveCall).name, 'gain')
  const positional = (e as PrimitiveCall).positional
  assert.deepEqual(positional[2], { kind: 'literal', value: -2 })
})

test('compileCardEffect defaults lose_levels n to 1', () => {
  const e = compileCardEffect({ type: 'lose_levels' })
  assert.equal(e.kind, 'call')
  const positional = (e as PrimitiveCall).positional
  assert.deepEqual(positional[2], { kind: 'literal', value: -1 })
})

test('compileCardEffect compiles death to a sequence', () => {
  const e = compileCardEffect({ type: 'death' })
  assert.equal(e.kind, 'sequence')
  assert.ok((e as Sequence).steps.length > 0)
})

test('compileCardEffect compiles lose_item to a bind node', () => {
  const e = compileCardEffect({ type: 'lose_item', which: 'highest_value' })
  assert.equal(e.kind, 'bind')
  assert.equal((e as Binding).name, 'item')
  assert.equal((e as Binding).value.kind, 'call')
  assert.equal(((e as Binding).value as PrimitiveCall).name, 'max_by')
})

test('compileCardEffect compiles an array to a sequence', () => {
  const e = compileCardEffect([
    { type: 'lose_levels', n: 1 },
    { type: 'lose_levels', n: 1 },
  ])
  assert.equal(e.kind, 'sequence')
  assert.equal((e as Sequence).steps.length, 2)
  assert.equal((e as Sequence).steps[0]!.kind, 'call')
  assert.equal(((e as Sequence).steps[0]! as PrimitiveCall).name, 'gain')
})

test('compileCardEffect wraps single-item array without extra sequence', () => {
  const e = compileCardEffect([{ type: 'lose_levels', n: 1 }])
  assert.equal(e.kind, 'call')
  assert.equal((e as PrimitiveCall).name, 'gain')
})

test('compileCardEffect compiles unknown types to a literal', () => {
  const e = compileCardEffect({ type: 'future_effect' })
  assert.equal(e.kind, 'literal')
  assert.equal((e as { kind: 'literal'; value: unknown }).value, 'effect:future_effect')
})

// ---------------------------------------------------------------------------
// apply primitive registration
// ---------------------------------------------------------------------------

test('apply primitive is registered', () => {
  const names = listPrimitives()
  assert.ok(names.includes('apply'), 'apply primitive should be registered')
})

// ---------------------------------------------------------------------------
// apply primitive runs compiled effect end-to-end
// ---------------------------------------------------------------------------

test('apply runs the compiled effect stored on an entity template', () => {
  const compiledEffect = compileCardEffect('roll(1d6)')
  const definition = emptyDefinition({
    entityTemplates: [
      {
        id: 'test_card',
        type: 'card',
        tags: [],
        copies: 1,
        props: { [COMPILED_EFFECT_KEY]: compiledEffect },
      },
    ],
  })
  const engine = createEngine(definition)
  engine.startGame([{ id: 'p1', name: 'Player' }], 'seed42')
  const result = engine.runEffect('apply(test_card)', 'p1')
  assert.ok(!result.pendingDecision)
  assert.ok(typeof result.value === 'number', `expected number, got ${typeof result.value}`)
  assert.ok((result.value as number) >= 1 && (result.value as number) <= 6)
})

test('apply returns undefined for unknown entity template', () => {
  const definition = emptyDefinition({ entityTemplates: [] })
  const engine = createEngine(definition)
  engine.startGame([{ id: 'p1', name: 'Player' }])
  const result = engine.runEffect('apply(no_such_card)', 'p1')
  assert.ok(!result.pendingDecision)
  assert.equal(result.value, undefined)
})
