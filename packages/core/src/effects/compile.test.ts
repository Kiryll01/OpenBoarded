import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import {
  compileCardEffect,
  COMPILED_EFFECT_KEY,
  COMPILED_BAD_STUFF_KEY,
} from './compile.js'
import type { PrimitiveCall, Sequence, Binding } from '../types/concepts.js'
import { listPrimitives } from '../primitives/registry.js'
import { createEngine } from '../engine.js'
import { emptyDefinition } from '../definition.js'
import { loadGameYamlSync } from '../loader.js'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../')
const dungeonDir = path.join(repoRoot, 'games', 'dungeon-crawl-like')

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

// ---------------------------------------------------------------------------
// Load-time compilation of dungeon-crawl-like templates
// ---------------------------------------------------------------------------

test('dungeon monster templates have compiled bad_stuff', () => {
  const { definition } = loadGameYamlSync(dungeonDir)
  const slime = definition.entityTemplates.find((t) => t.id === 'cave_slime')
  assert.ok(slime, 'cave_slime template should exist')
  assert.ok(
    slime!.props[COMPILED_BAD_STUFF_KEY] !== undefined,
    'cave_slime should have _compiled_bad_stuff',
  )
  const effect = slime!.props[COMPILED_BAD_STUFF_KEY]
  assert.equal((effect as { kind: string }).kind, 'call')
  assert.equal((effect as PrimitiveCall).name, 'gain')
})

test('dungeon curse templates have compiled effect', () => {
  const { definition } = loadGameYamlSync(dungeonDir)
  const cursedRust = definition.entityTemplates.find((t) => t.id === 'cursed_rust')
  assert.ok(cursedRust, 'cursed_rust template should exist')
  assert.ok(
    cursedRust!.props[COMPILED_EFFECT_KEY] !== undefined,
    'cursed_rust should have _compiled_effect',
  )
})

test('dungeon dragon bad_stuff compiles to death sequence', () => {
  const { definition } = loadGameYamlSync(dungeonDir)
  const dragon = definition.entityTemplates.find((t) => t.id === 'mild_dragon')
  assert.ok(dragon, 'mild_dragon template should exist')
  const effect = dragon!.props[COMPILED_BAD_STUFF_KEY]
  assert.ok(effect !== undefined, 'mild_dragon should have _compiled_bad_stuff')
  assert.equal((effect as { kind: string }).kind, 'sequence')
})
