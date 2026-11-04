import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createEngine } from '../engine.js'
import { emptyDefinition } from '../definition.js'
import type { Entity, Space } from '../types/concepts.js'

function space(
  id: string,
  type: Space['type'],
  extras: Partial<Space> = {},
): Space {
  return {
    id,
    type,
    capacity: 'unlimited',
    visibility: type === 'hand' ? 'owner' : type === 'deck' ? 'hidden' : 'public',
    accepts: null,
    owner: null,
    ...extras,
  }
}

function card(id: string, spaceId: string, owner: string | null = null): Entity {
  return {
    id,
    type: 'card',
    tags: [],
    props: { name: id },
    space: spaceId,
    owner,
  }
}

test('draw recycles via refill_from when the deck is empty', () => {
  const engine = createEngine(
    emptyDefinition({
      id: 'recycle-demo',
      spaceDefinitions: [
        space('deck', 'deck', { refillFrom: 'discard' }),
        space('discard', 'pile'),
        space('hand', 'hand', { owner: 'p1', visibility: 'owner' }),
      ],
    }),
  )
  engine.startGame([{ id: 'p1', name: 'You' }], 'recycle-seed')
  for (const e of [
    card('top', 'deck'),
    card('a', 'discard'),
    card('b', 'discard'),
    card('c', 'discard'),
  ]) {
    engine.addEntity(e)
  }

  engine.runEffect('draw(deck, hand, 2)', 'p1')

  const state = engine.getState()
  const hand = state.spaces.get('hand')?.entities ?? []
  assert.equal(hand.length, 2)
  assert.equal(hand[0], 'top')
  assert.ok(['a', 'b', 'c'].includes(hand[1]!))
  assert.equal(state.spaces.get('discard')?.entities.length, 0)
  assert.equal(state.spaces.get('deck')?.entities.length, 2)
  assert.ok(state.log.some((e) => e.type === 'deck_shuffled'))
  assert.equal(state.entities.get('top')?.owner, 'p1')
  assert.equal(state.entities.get(hand[1]!)?.owner, 'p1')
})

test('explicit recycle(from, to) reshuffles discard into deck', () => {
  const engine = createEngine(
    emptyDefinition({
      spaceDefinitions: [space('deck', 'deck'), space('discard', 'pile')],
    }),
  )
  engine.startGame([{ id: 'p1', name: 'You' }], 'explicit-recycle')
  engine.addEntity(card('x', 'discard'))
  engine.addEntity(card('y', 'discard'))

  engine.runEffect('recycle(discard, deck)', 'p1')

  const state = engine.getState()
  assert.equal(state.spaces.get('discard')?.entities.length, 0)
  assert.deepEqual(
    [...(state.spaces.get('deck')?.entities ?? [])].sort(),
    ['x', 'y'],
  )
  assert.ok(state.log.some((e) => e.type === 'deck_shuffled'))
})

test('reveal returns the top card without moving it', () => {
  const engine = createEngine(
    emptyDefinition({
      spaceDefinitions: [space('door_deck', 'deck')],
    }),
  )
  engine.startGame([{ id: 'p1', name: 'You' }], 'reveal')
  engine.addEntity(card('goblin', 'door_deck'))
  engine.addEntity(card('trap', 'door_deck'))

  engine.runEffect('reveal(door_deck)', 'p1')

  const state = engine.getState()
  assert.deepEqual(state.spaces.get('door_deck')?.entities, ['goblin', 'trap'])
  assert.ok(state.log.some((e) => e.type === 'entity_revealed'))
})
