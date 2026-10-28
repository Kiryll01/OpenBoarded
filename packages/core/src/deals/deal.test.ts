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
    visibility: type === 'hand' ? 'owner' : 'public',
    accepts: null,
    owner: null,
    ...extras,
  }
}

function piece(id: string, spaceId: string, owner: string | null = null): Entity {
  return {
    id,
    type: 'piece',
    tags: [],
    props: { name: id },
    space: spaceId,
    owner,
  }
}

test('give moves entity to target player hand space immediately', () => {
  const engine = createEngine(
    emptyDefinition({
      spaceDefinitions: [
        space('pile', 'pile'),
        space('hand:p2', 'hand', { owner: 'p2' }),
      ],
    }),
  )
  engine.startGame(
    [
      { id: 'p1', name: 'Alice' },
      { id: 'p2', name: 'Bob' },
    ],
    'give-seed',
  )
  engine.addEntity(piece('treasure', 'pile', 'p1'))

  engine.runEffect('give(treasure, p2)', 'p1')

  const state = engine.getState()
  assert.deepEqual(state.spaces.get('pile')?.entities, [])
  assert.deepEqual(state.spaces.get('hand:p2')?.entities, ['treasure'])
  assert.equal(state.entities.get('treasure')?.owner, 'p2')
  assert.ok(state.log.some((e) => e.type === 'entity_moved'))
})

test('give falls back to hand:{playerId} when no named hand space exists', () => {
  const engine = createEngine(
    emptyDefinition({
      spaceDefinitions: [space('pile', 'pile')],
    }),
  )
  engine.startGame([{ id: 'p1', name: 'Alice' }, { id: 'p2', name: 'Bob' }], 'give-fallback')
  engine.addEntity(piece('gem', 'pile', 'p1'))

  engine.runEffect('give(gem, p2)', 'p1')

  const state = engine.getState()
  assert.deepEqual(state.spaces.get('hand:p2')?.entities, ['gem'])
})

test('propose_deal accepted: deal enters activeDeals and can be settled', () => {
  const engine = createEngine(emptyDefinition())
  engine.startGame(
    [
      { id: 'p1', name: 'Hero' },
      { id: 'p2', name: 'Helper' },
    ],
    'deal-accept-seed',
  )
  engine.setBinding('deal_terms', ['first_pick'])

  const paused = engine.runEffect(
    'propose_deal(dungeon_help, p1, p2, deal_terms)',
    'p1',
  )

  assert.ok(paused.pendingDecision, 'should pause for recipient decision')
  assert.equal(paused.pendingDecision?.player, 'p2')
  assert.equal(paused.pendingDecision?.kind, 'confirm')
  assert.equal(engine.getState().activeDeals.length, 0, 'no deal yet while paused')

  const done = engine.submitAnswer({
    type: 'answer',
    id: paused.pendingDecision!.id,
    player: 'p2',
    value: true,
  })
  assert.equal(done.pendingDecision, null)

  const state = engine.getState()
  assert.equal(state.activeDeals.length, 1)
  const deal = state.activeDeals[0]!
  assert.equal(deal.dealId, 'dungeon_help')
  assert.equal(deal.from, 'p1')
  assert.equal(deal.to, 'p2')
  assert.deepEqual(deal.terms, ['first_pick'])
  assert.ok(state.log.some((e) => e.type === 'deal_proposed'))
  assert.ok(state.log.some((e) => e.type === 'deal_accepted'))

  engine.runEffect('settle_deals()', 'p1')

  const after = engine.getState()
  assert.equal(after.activeDeals.length, 0)
  assert.ok(after.log.some((e) => e.type === 'deal_settled'))
  const settled = after.log.find((e) => e.type === 'deal_settled')
  assert.equal(settled?.payload['dealId'], 'dungeon_help')
})

test('propose_deal rejected: deal is not added to activeDeals', () => {
  const engine = createEngine(emptyDefinition())
  engine.startGame(
    [
      { id: 'p1', name: 'Hero' },
      { id: 'p2', name: 'Helper' },
    ],
    'deal-reject-seed',
  )
  engine.setBinding('deal_terms', ['nothing'])

  const paused = engine.runEffect(
    'propose_deal(dungeon_help, p1, p2, deal_terms)',
    'p1',
  )
  assert.ok(paused.pendingDecision)

  engine.submitAnswer({
    type: 'answer',
    id: paused.pendingDecision!.id,
    player: 'p2',
    value: false,
  })

  const state = engine.getState()
  assert.equal(state.activeDeals.length, 0)
  assert.ok(state.log.some((e) => e.type === 'deal_proposed'))
  assert.ok(state.log.some((e) => e.type === 'deal_rejected'))
  assert.ok(!state.log.some((e) => e.type === 'deal_accepted'))
})
