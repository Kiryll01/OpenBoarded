import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createSandbox } from './engine.js'
import { parseExpression } from './parser/index.js'
import { checkEffect } from './checker/index.js'
import './primitives/builtins.js'

function querySandbox() {
  const engine = createSandbox({
    id: 'queries',
    name: 'Query sandbox',
    seed: 'q',
    players: [
      { id: 'p1', name: 'Ada' },
      { id: 'p2', name: 'Bea' },
      { id: 'p3', name: 'Cid' },
    ],
    entities: [
      {
        id: 'sword',
        type: 'item',
        tags: ['item'],
        props: { name: 'Sword', value: 400, big: false },
        space: 'hand:p1',
        owner: 'p1',
      },
      {
        id: 'helm',
        type: 'item',
        tags: ['item'],
        props: { name: 'Helm', value: 600, big: true },
        space: 'hand:p1',
        owner: 'p1',
      },
      {
        id: 'curse',
        type: 'curse',
        tags: ['curse'],
        props: { name: 'Curse', value: 0, big: false },
        space: 'hand:p1',
        owner: 'p1',
      },
      {
        id: 'hero',
        type: 'hero',
        tags: ['hero'],
        props: { name: 'Hero', strength: 4 },
        space: 'field',
        owner: 'p1',
      },
      {
        id: 'helper',
        type: 'hero',
        tags: ['hero'],
        props: { name: 'Helper', strength: 2 },
        space: 'field',
        owner: 'p2',
      },
    ],
  })
  const hand = [
    engine.getState().entities.get('sword'),
    engine.getState().entities.get('helm'),
    engine.getState().entities.get('curse'),
  ]
  const heroes = [
    engine.getState().entities.get('hero'),
    engine.getState().entities.get('helper'),
  ]
  engine.setBinding('hand', hand)
  engine.setBinding('heroes', heroes)
  engine.setBinding('empty', [])
  engine.setBinding('others', [
    { id: 'p2', level: 3 },
    { id: 'p3', level: 1 },
    { id: 'p4', level: 1 },
  ])
  engine.setBinding('one', [{ id: 'only', level: 7, name: 'Solo' }])
  return engine
}

test('checker type-checks query primitives against collections', () => {
  const ok = [
    'count(hand)',
    'count(hand, c => eq(c.type, "item"))',
    'filter(hand, c => eq(c.type, "item"))',
    'sum(hand, c => c.props.value)',
    'any(hand, c => c.props.big)',
    'all(hand, c => eq(c.type, "item"))',
    'max_by(others, p => p.level)',
    'min_by(others, p => p.level)',
    'forEach(heroes, h => getStat(h, strength))',
    'chooseUpTo(2, from: hand)',
    'chooseMany(from: hand, min: 1, max: 2)',
  ]
  for (const src of ok) {
    const diagnostics = checkEffect(parseExpression(src))
    assert.deepEqual(diagnostics, [], src)
  }

  const bad = checkEffect(parseExpression('count(5)'))
  assert.ok(bad.some((d) => /expected list/.test(d.message)))
  assert.ok(bad.some((d) => /got number/.test(d.message)))

  const badFilter = checkEffect(parseExpression('filter(42, it)'))
  assert.ok(badFilter.some((d) => /expected list/.test(d.message)))
})

test('empty collections: count/filter/sum/any/all/max_by/min_by', () => {
  const engine = querySandbox()

  assert.equal(engine.runEffect('count(empty)', 'p1').value, 0)
  assert.deepEqual(engine.runEffect('filter(empty, it)', 'p1').value, [])
  assert.equal(engine.runEffect('sum(empty, it)', 'p1').value, 0)
  assert.equal(engine.runEffect('any(empty, it)', 'p1').value, false)
  assert.equal(engine.runEffect('all(empty, it)', 'p1').value, true)
  assert.equal(engine.runEffect('max_by(empty, it)', 'p1').value, null)
  assert.equal(engine.runEffect('min_by(empty, it)', 'p1').value, null)
  assert.equal(engine.runEffect('forEach(empty, it)', 'p1').value, undefined)
})

test('max_by on a one-item list returns that item', () => {
  const engine = querySandbox()
  const result = engine.runEffect('max_by(one, p => p.level)', 'p1')
  assert.deepEqual(result.value, { id: 'only', level: 7, name: 'Solo' })
})

test('count, filter, sum, any, all, min_by over a hand', () => {
  const engine = querySandbox()

  assert.equal(engine.runEffect('count(hand)', 'p1').value, 3)
  assert.equal(
    engine.runEffect('count(hand, c => eq(c.type, "item"))', 'p1').value,
    2,
  )

  const items = engine.runEffect('filter(hand, c => eq(c.type, "item"))', 'p1').value as { id: string }[]
  assert.deepEqual(items.map((c) => c.id), ['sword', 'helm'])

  // sell-for-level: sum(value) of items
  assert.equal(
    engine.runEffect('sum(filter(hand, c => eq(c.type, "item")), c => c.props.value)', 'p1').value,
    1000,
  )

  assert.equal(engine.runEffect('any(hand, c => c.props.big)', 'p1').value, true)
  assert.equal(engine.runEffect('all(hand, c => eq(c.type, "item"))', 'p1').value, false)
  assert.equal(engine.runEffect('all(filter(hand, c => eq(c.type, "item")), c => eq(c.type, "item"))', 'p1').value, true)

  const lowest = engine.runEffect('min_by(others, p => p.level)', 'p1').value as { id: string; level: number }
  assert.equal(lowest.level, 1)
  assert.ok(lowest.id === 'p3' || lowest.id === 'p4')
})

test('dungeon-shaped queries as expressions (combat strength, charity, empty hand)', () => {
  const engine = querySandbox()
  engine.setBinding('hero', engine.getState().entities.get('hero'))
  engine.runEffect('gain(hero, strength, 3)', 'p1')

  // combat strength ≈ sum(heroes, h => getStat(h, strength))
  assert.equal(
    engine.runEffect('sum(heroes, h => getStat(h, strength))', 'p1').value,
    9, // hero 4+3, helper 2
  )

  // charity: seats at the lowest level among others
  const lowestLevel = (engine.runEffect('min_by(others, p => p.level)', 'p1').value as { level: number }).level
  engine.setBinding('lowest_level', lowestLevel)
  const charity = engine.runEffect(
    'filter(others, p => eq(p.level, lowest_level))',
    'p1',
  ).value as { id: string }[]
  assert.deepEqual(charity.map((p) => p.id).sort(), ['p3', 'p4'])

  // empty-hand win: count(hand) == 0
  engine.setBinding('empty_hand', [])
  assert.equal(engine.runEffect('count(empty_hand)', 'p1').value, 0)
})

test('chooseUpTo pauses and returns the selected subset', () => {
  const engine = querySandbox()
  const paused = engine.runEffect('chooseUpTo(2, from: hand)', 'p1')
  assert.ok(paused.pendingDecision)
  assert.equal(paused.pendingDecision?.kind, 'chooseMany')
  assert.equal(paused.pendingDecision?.min, 0)
  assert.equal(paused.pendingDecision?.max, 2)

  const done = engine.submitAnswer({
    type: 'answer',
    id: paused.pendingDecision!.id,
    player: 'p1',
    value: ['sword', 'curse'],
  })
  const picked = done.value as { id: string }[]
  assert.deepEqual(picked.map((c) => c.id), ['sword', 'curse'])
})

test('chooseMany respects min and fizzles on empty when min > 0', () => {
  const engine = querySandbox()
  const fizzled = engine.runEffect('chooseMany(from: empty, min: 1)', 'p1')
  assert.equal(fizzled.fizzled, true)

  const paused = engine.runEffect('chooseMany(from: hand, min: 1, max: 1)', 'p1')
  assert.equal(paused.pendingDecision?.kind, 'chooseMany')
  const done = engine.submitAnswer({
    type: 'answer',
    id: paused.pendingDecision!.id,
    player: 'p1',
    value: ['helm'],
  })
  assert.equal((done.value as { id: string }[])[0]?.id, 'helm')
})
