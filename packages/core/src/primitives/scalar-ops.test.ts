import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkEffect } from '../checker/index.js'
import { createSandbox } from '../engine.js'
import { parseExpression } from '../parser/index.js'
import './builtins.js'

function engine() {
  return createSandbox({ seed: 's', players: [{ id: 'p1', name: 'Ada' }] })
}

const run = (src: string) => engine().runEffect(src, 'p1').value

test('comparisons and arithmetic', () => {
  assert.equal(run('lt(1, 2)'), true)
  assert.equal(run('lte(2, 2)'), true)
  assert.equal(run('gt(1, 2)'), false)
  assert.equal(run('gte(2, 3)'), false)
  assert.equal(run('add(2, 3)'), 5)
  assert.equal(run('sub(2, 3)'), -1)
  assert.equal(run('mul(4, -1)'), -4)
})

test('not, and, or', () => {
  assert.equal(run('not(false)'), true)
  assert.equal(run('not(1)'), false)
  assert.equal(run('and(true, 1, "x")'), true)
  assert.equal(run('and(true, 0)'), false)
  assert.equal(run('or(false, 0)'), false)
  assert.equal(run('or(false, 3)'), true)
})

test('and / or / if are lazy: the branch not taken never runs', () => {
  // fizzle() would end the whole effect if it were evaluated.
  const e = engine()
  assert.equal(e.runEffect('and(false, fizzle())', 'p1').fizzled, undefined)
  assert.equal(e.runEffect('or(true, fizzle())', 'p1').value, true)
  assert.equal(e.runEffect('if(true, 1, fizzle())', 'p1').value, 1)
  assert.equal(e.runEffect('if(false, fizzle(), 2)', 'p1').value, 2)
  assert.equal(e.runEffect('if(false, 1)', 'p1').value, undefined)
  assert.equal(e.runEffect('and(true, fizzle())', 'p1').fizzled, true)
})

test('checker accepts the operators', () => {
  for (const src of ['lte(add(1, 2), 3)', 'if(not(false), gain(p1, x, 1), gain(p1, x, mul(2, -1)))']) {
    assert.deepEqual(checkEffect(parseExpression(src)), [], src)
  }
})
