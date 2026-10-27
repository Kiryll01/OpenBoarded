import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseEffect, parseExpression, ParseError } from './index.js'
import type { PrimitiveCall } from '../types/concepts.js'

test('parses the Rage Potion expression', () => {
  const ast = parseExpression(
    'modify(choose(combat.sides), strength, +5, until: combat_end)',
  )
  assert.equal(ast.kind, 'call')
  const call = ast as PrimitiveCall
  assert.equal(call.name, 'modify')
  assert.equal(call.positional.length, 3)
  assert.equal(call.positional[0]?.kind, 'call')
  assert.equal((call.positional[0] as PrimitiveCall).name, 'choose')
  assert.deepEqual(call.positional[1], { kind: 'ident', path: ['strength'] })
  assert.deepEqual(call.positional[2], { kind: 'literal', value: 5 })
  assert.deepEqual(call.args['until'], { kind: 'ident', path: ['combat_end'] })
})

test('parses nested member paths', () => {
  const ast = parseExpression('choose(combat.sides)')
  assert.equal(ast.kind, 'call')
  const call = ast as PrimitiveCall
  assert.deepEqual(call.positional[0], { kind: 'ident', path: ['combat', 'sides'] })
})

test('parses dice literals', () => {
  const ast = parseExpression('roll(2d6)')
  assert.equal(ast.kind, 'call')
  const call = ast as PrimitiveCall
  assert.deepEqual(call.positional[0], { kind: 'literal', value: '2d6' })
})

test('parses YAML sequences of expressions', () => {
  const ast = parseEffect(`
- roll(1d6)
- fizzle()
`)
  assert.equal(ast.kind, 'sequence')
  if (ast.kind !== 'sequence') return
  assert.equal(ast.steps.length, 2)
  assert.equal(ast.steps[0]?.kind, 'call')
  assert.equal(ast.steps[1]?.kind, 'call')
})

test('parses YAML bind', () => {
  const ast = parseEffect(`
bind: n
from: roll(1d6)
then: gain(hero, strength, n)
`)
  assert.equal(ast.kind, 'bind')
  if (ast.kind !== 'bind') return
  assert.equal(ast.name, 'n')
  assert.equal(ast.value.kind, 'call')
  assert.equal(ast.then.kind, 'call')
})

test('rejects leftover input', () => {
  assert.throws(() => parseExpression('roll(1d6) leftover'), ParseError)
})

test('parses lambdas for query predicates', () => {
  const ast = parseExpression('filter(hand, c => eq(c.type, "item"))')
  assert.equal(ast.kind, 'call')
  if (ast.kind !== 'call') return
  assert.equal(ast.name, 'filter')
  const pred = ast.positional[1]
  assert.equal(pred?.kind, 'lambda')
  if (pred?.kind !== 'lambda') return
  assert.deepEqual(pred.params, ['c'])
  assert.equal(pred.body.kind, 'call')
})
