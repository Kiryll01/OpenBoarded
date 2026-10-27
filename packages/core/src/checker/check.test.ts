import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseExpression } from '../parser/index.js'
import { checkEffect } from './index.js'
import '../primitives/builtins.js'

test('Rage Potion effect type-checks', () => {
  const ast = parseExpression(
    'modify(choose(combat.sides), strength, +5, until: combat_end)',
  )
  const diagnostics = checkEffect(ast)
  assert.deepEqual(diagnostics, [])
  assert.equal(ast.kind, 'call')
  if (ast.kind !== 'call') return
  assert.ok(ast.args['target'])
  assert.ok(ast.args['stat'])
  assert.ok(ast.args['value'])
  assert.ok(ast.args['until'])
})

test('unknown primitive suggests a nearby name', () => {
  const ast = parseExpression('modfy(hero, strength, 1)')
  const diagnostics = checkEffect(ast)
  assert.equal(diagnostics.length, 1)
  assert.equal(diagnostics[0]?.severity, 'error')
  assert.match(diagnostics[0]?.message ?? '', /Unknown primitive "modfy"/)
  assert.equal(diagnostics[0]?.suggestion, 'did you mean `modify`?')
})

test('missing required argument is an error', () => {
  const ast = parseExpression('roll()')
  const diagnostics = checkEffect(ast)
  assert.ok(diagnostics.some((d) => /Missing argument "spec"/.test(d.message)))
})

test('count rejects a non-collection argument', () => {
  const diagnostics = checkEffect(parseExpression('count(true)'))
  assert.ok(diagnostics.some((d) => /Argument "collection" of "count"/.test(d.message)))
  assert.ok(diagnostics.some((d) => /expected list/.test(d.message)))
})

test('filter / sum / max_by type-check when collection is a list binding', () => {
  for (const src of [
    'filter(hand, c => eq(c.type, "item"))',
    'sum(hand, c => c.props.value)',
    'max_by(hand, c => c.props.value)',
  ]) {
    assert.deepEqual(checkEffect(parseExpression(src)), [])
  }
})
