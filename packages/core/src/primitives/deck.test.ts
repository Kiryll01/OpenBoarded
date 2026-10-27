import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createEngine } from '../engine.js'
import { emptyDefinition } from '../definition.js'
import type { Entity, Space } from '../types/concepts.js'
import { createGame } from '../../../../games/hue-clash/scripts/game.js'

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

test('Hue Clash YAML setup deals a seeded opening hand matching TypeScript', () => {
  const seed = 'hue-open-1'
  const seats = [
    { id: 'you', name: 'You', kind: 'bot' as const },
    { id: 'scrap', name: 'Scrap', kind: 'bot' as const },
  ]

  const reference = createGame({ seed, players: seats })
  reference.start()
  const expectedHands = Object.fromEntries(
    seats.map((s) => [s.id, reference.hands.get(s.id)!.map((c) => c.id)]),
  )
  const expectedTop = reference.discard[reference.discard.length - 1]?.id
  const expectedDeck = reference.deck.map((c) => c.id)

  const COLORS = ['red', 'yellow', 'green', 'blue'] as const
  const ranks = ['0', '1', '2', '3', '4', '5'] as const
  const entities: Entity[] = []
  let nextId = 1
  const spawn = (color: string, rank: string) => {
    const id = `c${nextId++}`
    entities.push({
      id,
      type: 'card',
      tags: [],
      props: { color, rank, name: `${color} ${rank}` },
      space: 'deck',
      owner: null,
    })
  }
  for (const color of COLORS) {
    for (const rank of ranks) {
      spawn(color, rank)
      spawn(color, rank)
    }
    spawn(color, 'skip')
    spawn(color, 'reverse')
    spawn(color, 'plus2')
  }
  for (let i = 0; i < 4; i++) spawn('wild', 'wild')

  const handSpaces = seats.map((s) =>
    space(`hand:${s.id}`, 'hand', { owner: s.id, visibility: 'owner' }),
  )
  const engine = createEngine(
    emptyDefinition({
      id: 'hue-clash',
      name: 'Hue Clash',
      spaceDefinitions: [
        space('deck', 'deck', { refillFrom: 'discard' }),
        space('discard', 'pile'),
        ...handSpaces,
      ],
    }),
  )
  engine.startGame(
    seats.map((s) => ({ id: s.id, name: s.name })),
    seed,
  )
  for (const e of entities) engine.addEntity(e)
  engine.setBinding(
    'hands',
    handSpaces.map((h) => h.id),
  )

  // Setup snippet mirroring games/hue-clash/game.yaml (shuffle + deal + opener).
  engine.runEffect(
    `
- shuffle(deck)
- deal(deck, hands, 5)
- draw(deck, discard, 1)
`,
    seats[0]!.id,
  )

  const state = engine.getState()
  for (const s of seats) {
    assert.deepEqual(
      state.spaces.get(`hand:${s.id}`)?.entities,
      expectedHands[s.id],
      `hand for ${s.id}`,
    )
  }
  assert.deepEqual(state.spaces.get('discard')?.entities, [expectedTop])
  assert.deepEqual(state.spaces.get('deck')?.entities, expectedDeck)
})
