import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildPlayerView } from './view.js'
import type { GameState, GameDefinition } from '../types/state.js'
import type { Space, Entity } from '../types/concepts.js'

function makeState(overrides: Partial<GameState> = {}): GameState {
  return {
    gameId: 'test',
    definitionId: 'test',
    seed: '0',
    players: [
      { id: 'p1', name: 'Alice', kind: 'human' },
      { id: 'p2', name: 'Bob', kind: 'human' },
    ],
    entities: new Map(),
    spaces: new Map(),
    modifiers: [],
    ruleOverrides: [],
    flowState: {
      phase: 'main',
      round: 1,
      turn: 1,
      activePlayer: 'p1',
      stepIndex: 0,
      direction: 1,
      skips: 0,
      subflow: null,
    },
    openWindows: [],
    activeDeals: [],
    log: [],
    decisionLog: [],
    pendingDecision: null,
    ended: false,
    winner: null,
    ...overrides,
  }
}

function makeDefinition(spaces: Space[] = []): GameDefinition {
  return {
    id: 'test',
    name: 'Test',
    players: { min: 2, max: 2 },
    entityTypes: {},
    entityTemplates: [],
    spaceDefinitions: spaces,
    statDefinitions: [],
    ruleDefinitions: [],
    flow: { phases: [] },
    subflows: {},
    windowDefinitions: [],
    dealDefinitions: [],
    setup: { kind: 'sequence', steps: [] },
    endCondition: { kind: 'literal', value: false },
    winner: { kind: 'literal', value: null },
  }
}

function addEntity(state: GameState, entity: Entity): void {
  state.entities.set(entity.id, entity)
  const spaceState = state.spaces.get(entity.space)
  if (spaceState) spaceState.entities.push(entity.id)
}

function addSpace(state: GameState, id: string): void {
  state.spaces.set(id, { id, entities: [] })
}

test('owner sees full hand; opponent sees count and type only', () => {
  const hand1: Space = {
    id: 'hand_p1',
    type: 'hand',
    capacity: 'unlimited',
    visibility: 'owner',
    accepts: null,
    owner: 'p1',
  }

  const state = makeState()
  addSpace(state, 'hand_p1')
  addEntity(state, {
    id: 'c1',
    type: 'card',
    tags: [],
    props: { name: 'Fireball', cost: 3, damage: 5 },
    space: 'hand_p1',
    owner: 'p1',
  })

  const def = makeDefinition([hand1])

  // Owner sees full props
  const viewP1 = buildPlayerView(state, def, 'p1')
  const handP1 = viewP1.spaces['hand_p1']!
  assert.equal(handP1.count, 1)
  assert.equal(handP1.entities[0]!.revealed, true)
  assert.deepEqual(handP1.entities[0]!.props, { name: 'Fireball', cost: 3, damage: 5 })
  assert.equal(handP1.entities[0]!.type, 'card')

  // Opponent sees count and type only; no props
  const viewP2 = buildPlayerView(state, def, 'p2')
  const handP2 = viewP2.spaces['hand_p1']!
  assert.equal(handP2.count, 1)
  assert.equal(handP2.entities[0]!.revealed, false)
  assert.deepEqual(handP2.entities[0]!.props, {})
  assert.equal(handP2.entities[0]!.type, 'card')
})

test('public space is fully visible to all players', () => {
  const table: Space = {
    id: 'table',
    type: 'pile',
    capacity: 'unlimited',
    visibility: 'public',
    accepts: null,
    owner: null,
  }

  const state = makeState()
  addSpace(state, 'table')
  addEntity(state, {
    id: 'e1',
    type: 'token',
    tags: [],
    props: { value: 10 },
    space: 'table',
    owner: null,
  })

  const def = makeDefinition([table])

  for (const pid of ['p1', 'p2']) {
    const view = buildPlayerView(state, def, pid)
    const t = view.spaces['table']!
    assert.equal(t.count, 1)
    assert.equal(t.entities[0]!.revealed, true)
    assert.deepEqual(t.entities[0]!.props, { value: 10 })
  }
})

test('hidden space shows count and type but not props to any player', () => {
  const deck: Space = {
    id: 'deck',
    type: 'deck',
    capacity: 'unlimited',
    visibility: 'hidden',
    accepts: null,
    owner: null,
  }

  const state = makeState()
  addSpace(state, 'deck')
  addEntity(state, {
    id: 'c2',
    type: 'card',
    tags: [],
    props: { name: 'Secret', damage: 99 },
    space: 'deck',
    owner: null,
  })

  const def = makeDefinition([deck])

  for (const pid of ['p1', 'p2']) {
    const view = buildPlayerView(state, def, pid)
    const d = view.spaces['deck']!
    assert.equal(d.count, 1)
    assert.equal(d.entities[0]!.revealed, false)
    assert.deepEqual(d.entities[0]!.props, {})
    assert.equal(d.entities[0]!.type, 'card')
  }
})

test('forPlayer is set correctly', () => {
  const state = makeState()
  const def = makeDefinition()

  assert.equal(buildPlayerView(state, def, 'p1').forPlayer, 'p1')
  assert.equal(buildPlayerView(state, def, 'p2').forPlayer, 'p2')
})

test('pendingDecision is shown only to the deciding player', () => {
  const state = makeState({
    pendingDecision: {
      id: 'd1',
      player: 'p1',
      kind: 'chooseOne',
      prompt: 'Pick',
      options: [],
    },
  })
  const def = makeDefinition()

  assert.ok(buildPlayerView(state, def, 'p1').pendingDecision)
  assert.equal(buildPlayerView(state, def, 'p2').pendingDecision, null)
})

test('player stats are computed from statDefinitions', () => {
  const state = makeState()
  // Add a player entity with a stat prop
  state.entities.set('p1', {
    id: 'p1',
    type: 'player',
    tags: [],
    props: { hp: 20 },
    space: 'field',
    owner: 'p1',
  })

  const def = makeDefinition()
  def.statDefinitions = [{ id: 'hp', base: 0 }]

  const view = buildPlayerView(state, def, 'p1')
  const p1 = view.players.find((p) => p.id === 'p1')!
  assert.equal(p1.stats['hp'], 20)
})
