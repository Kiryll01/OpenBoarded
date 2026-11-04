import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createEngine } from '../engine.js'
import { emptyDefinition } from '../definition.js'
import type { Entity, Space } from '../types/concepts.js'

function space(id: string, type: Space['type'], extras: Partial<Space> = {}): Space {
  return {
    id,
    type,
    capacity: 'unlimited',
    visibility: 'public',
    accepts: null,
    owner: null,
    ...extras,
  }
}

function card(
  id: string,
  spaceId: string,
  color: string,
  tags: string[] = [],
): Entity {
  return {
    id,
    type: 'card',
    tags,
    props: { color, name: id },
    space: spaceId,
    owner: null,
  }
}

test('pay exact match — three same-color cards move to discard', () => {
  const engine = createEngine(
    emptyDefinition({
      spaceDefinitions: [space('hand', 'hand'), space('discard', 'pile')],
    }),
  )
  engine.startGame([{ id: 'p1', name: 'You' }], 'pay-exact')
  engine.addEntity(card('r1', 'hand', 'red'))
  engine.addEntity(card('r2', 'hand', 'red'))
  engine.addEntity(card('r3', 'hand', 'red'))
  engine.addEntity(card('b1', 'hand', 'blue'))

  engine.runEffect("pay(3, hand, 'color', to: discard)", 'p1')

  const state = engine.getState()
  assert.deepEqual(
    state.spaces.get('discard')?.entities.sort(),
    ['r1', 'r2', 'r3'],
    'three red cards moved to discard',
  )
  assert.deepEqual(
    state.spaces.get('hand')?.entities,
    ['b1'],
    'blue card stays in hand',
  )
  assert.ok(
    state.log.some((e) => e.type === 'custom:cost_paid'),
    'cost_paid event emitted',
  )
})

test('pay with wilds — wild cards fill the missing slots', () => {
  const engine = createEngine(
    emptyDefinition({
      spaceDefinitions: [space('hand', 'hand'), space('discard', 'pile')],
    }),
  )
  engine.startGame([{ id: 'p1', name: 'You' }], 'pay-wilds')
  engine.addEntity(card('r1', 'hand', 'red'))
  engine.addEntity(card('r2', 'hand', 'red'))
  engine.addEntity(card('w1', 'hand', 'wild', ['wild']))
  engine.addEntity(card('b1', 'hand', 'blue'))

  engine.runEffect("pay(3, hand, 'color', wilds: 'wild', to: discard)", 'p1')

  const state = engine.getState()
  const discardIds = state.spaces.get('discard')?.entities.sort() ?? []
  assert.equal(discardIds.length, 3, 'three cards paid')
  assert.ok(discardIds.includes('r1'), 'red 1 paid')
  assert.ok(discardIds.includes('r2'), 'red 2 paid')
  assert.ok(discardIds.includes('w1'), 'wild used as fill')
  assert.deepEqual(state.spaces.get('hand')?.entities, ['b1'])
  const costEvent = state.log.find((e) => e.type === 'custom:cost_paid')
  assert.ok(costEvent, 'cost_paid event emitted')
  assert.equal((costEvent!.payload as Record<string, unknown>)['paidValue'], 'red')
})

test('pay fizzles when no valid group exists', () => {
  const engine = createEngine(
    emptyDefinition({
      spaceDefinitions: [space('hand', 'hand'), space('discard', 'pile')],
    }),
  )
  engine.startGame([{ id: 'p1', name: 'You' }], 'pay-fizzle')
  engine.addEntity(card('r1', 'hand', 'red'))
  engine.addEntity(card('b1', 'hand', 'blue'))
  engine.addEntity(card('g1', 'hand', 'green'))

  // Need 2 of the same color, but have only 1 of each.
  engine.runEffect("pay(2, hand, 'color', to: discard)", 'p1')

  const state = engine.getState()
  // Nothing paid — hand unchanged, no cost_paid event.
  assert.deepEqual(
    state.spaces.get('hand')?.entities.sort(),
    ['b1', 'g1', 'r1'],
    'hand unchanged after fizzle',
  )
  assert.ok(
    !state.log.some((e) => e.type === 'custom:cost_paid'),
    'no cost_paid event on fizzle',
  )
})

test('pay wilds-only group when no typed cards exist', () => {
  const engine = createEngine(
    emptyDefinition({
      spaceDefinitions: [space('hand', 'hand'), space('discard', 'pile')],
    }),
  )
  engine.startGame([{ id: 'p1', name: 'You' }], 'pay-wilds-only')
  engine.addEntity(card('w1', 'hand', 'wild', ['wild']))
  engine.addEntity(card('w2', 'hand', 'wild', ['wild']))

  engine.runEffect("pay(2, hand, 'color', wilds: 'wild', to: discard)", 'p1')

  const state = engine.getState()
  assert.deepEqual(
    state.spaces.get('discard')?.entities.sort(),
    ['w1', 'w2'],
    'two wilds paid',
  )
  assert.ok(state.spaces.get('hand')?.entities.length === 0)
})

test('pay only: restricts payment to one value; wilds still help', () => {
  const engine = createEngine(
    emptyDefinition({
      spaceDefinitions: [space('hand', 'hand'), space('discard', 'pile')],
    }),
  )
  engine.startGame([{ id: 'p1', name: 'You' }], 'pay-only')
  engine.addEntity(card('r1', 'hand', 'red'))
  engine.addEntity(card('r2', 'hand', 'red'))
  engine.addEntity(card('b1', 'hand', 'blue'))
  engine.addEntity(card('w1', 'hand', 'wild', ['wild']))

  const run = (src: string) => engine.runEffect(src, 'p1').value
  assert.equal(run("can_pay(2, hand, 'color', wilds: 'wild', only: 'red')"), true)
  assert.equal(run("can_pay(3, hand, 'color', wilds: 'wild', only: 'red')"), true, 'two reds + the wild')
  assert.equal(run("can_pay(3, hand, 'color', wilds: 'wild', only: 'blue')"), false, 'one blue + one wild is short')
  assert.equal(run("can_pay(2, hand, 'color', wilds: 'wild', only: 'green')"), false, 'no green at all')
  assert.equal(run("can_pay(2, hand, 'color', wilds: 'wild', only: false)"), true, 'falsy only means any single color')

  // Paying blue (1 blue + wild) leaves the reds alone.
  engine.runEffect("pay(2, hand, 'color', wilds: 'wild', to: discard, only: 'blue')", 'p1')
  const state = engine.getState()
  assert.deepEqual(state.spaces.get('discard')?.entities.sort(), ['b1', 'w1'])
  assert.deepEqual(state.spaces.get('hand')?.entities.sort(), ['r1', 'r2'])
})

test('pay clears the payer as owner of the spent cards', () => {
  const engine = createEngine(
    emptyDefinition({
      spaceDefinitions: [space('hand', 'hand', { per: 'player', visibility: 'owner' }), space('discard', 'pile')],
    }),
  )
  engine.startGame([{ id: 'p1', name: 'You' }], 'pay-owner')
  engine.addEntity({ ...card('r1', 'hand:p1', 'red'), owner: 'p1' })
  engine.addEntity({ ...card('r2', 'hand:p1', 'red'), owner: 'p1' })
  engine.runEffect("pay(2, 'hand:p1', 'color', to: discard)", 'p1')
  assert.equal(engine.getState().entities.get('r1')?.owner, null)
})
