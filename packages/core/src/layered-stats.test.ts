import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getStat, applyEntityModifiers, removeEntityModifiers } from './stats.js'
import type { GameState } from './types/state.js'
import type { Entity } from './types/concepts.js'

function makeState(overrides?: Partial<GameState>): GameState {
  return {
    gameId: 'test',
    definitionId: 'test',
    seed: 'seed',
    players: [],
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

function makeEntity(id: string, props: Record<string, unknown> = {}, space = 'field'): Entity {
  return { id, type: 'unit', tags: [], props, space, owner: null }
}

test('getStat returns base prop value when no modifiers', () => {
  const state = makeState()
  state.entities.set('hero', makeEntity('hero', { strength: 5 }))
  assert.equal(getStat(state, 'hero', 'strength'), 5)
})

test('getStat returns 0 for missing stat', () => {
  const state = makeState()
  state.entities.set('hero', makeEntity('hero', {}))
  assert.equal(getStat(state, 'hero', 'strength'), 0)
})

test('getStat applies permanent add modifier', () => {
  const state = makeState()
  state.entities.set('hero', makeEntity('hero', { strength: 4 }))
  state.modifiers.push({
    id: 'm1',
    statId: 'strength',
    target: 'hero',
    layer: 'add',
    value: 3,
    source: 'item1',
    scope: { type: 'permanent' },
  })
  assert.equal(getStat(state, 'hero', 'strength'), 7)
})

test('getStat applies permanent set modifier then add', () => {
  const state = makeState()
  state.entities.set('hero', makeEntity('hero', { strength: 4 }))
  state.modifiers.push({
    id: 'm1',
    statId: 'strength',
    target: 'hero',
    layer: 'set',
    value: 10,
    source: 'item1',
    scope: { type: 'permanent' },
  })
  state.modifiers.push({
    id: 'm2',
    statId: 'strength',
    target: 'hero',
    layer: 'add',
    value: 2,
    source: 'item2',
    scope: { type: 'permanent' },
  })
  assert.equal(getStat(state, 'hero', 'strength'), 12)
})

test('getStat applies scoped (until_event) modifier while in state', () => {
  const state = makeState()
  state.entities.set('hero', makeEntity('hero', { strength: 4 }))
  state.modifiers.push({
    id: 'rage',
    statId: 'strength',
    target: 'hero',
    layer: 'add',
    value: 5,
    source: 'rage_card',
    scope: { type: 'until_event', event: 'combat_end' },
  })
  assert.equal(getStat(state, 'hero', 'strength'), 9)
})

test('getStat no longer applies scoped modifier after manual removal from state', () => {
  const state = makeState()
  state.entities.set('hero', makeEntity('hero', { strength: 4 }))
  state.modifiers.push({
    id: 'rage',
    statId: 'strength',
    target: 'hero',
    layer: 'add',
    value: 5,
    source: 'rage_card',
    scope: { type: 'until_event', event: 'combat_end' },
  })
  // Simulate combat_end event removing the modifier
  state.modifiers = state.modifiers.filter((m) => m.id !== 'rage')
  assert.equal(getStat(state, 'hero', 'strength'), 4)
})

test('getStat applies multiply and clamp layers', () => {
  const state = makeState()
  state.entities.set('hero', makeEntity('hero', { strength: 4 }))
  state.modifiers.push({
    id: 'm1',
    statId: 'strength',
    target: 'hero',
    layer: 'multiply',
    value: 2,
    source: 'buff',
    scope: { type: 'permanent' },
  })
  state.modifiers.push({
    id: 'm2',
    statId: 'strength',
    target: 'hero',
    layer: 'clamp',
    value: 6,
    source: 'cap',
    scope: { type: 'permanent' },
  })
  assert.equal(getStat(state, 'hero', 'strength'), 6) // 4*2=8, clamped to 6
})

test('applyEntityModifiers pushes entity modifiers into state', () => {
  const state = makeState()
  state.entities.set('hero', makeEntity('hero', { strength: 3 }))
  state.entities.set('amulet', makeEntity('amulet', {
    modifiers: [
      { id: 'amulet_str', statId: 'strength', target: 'hero', layer: 'add', value: 4, scope: { type: 'permanent' } },
    ],
  }))
  applyEntityModifiers(state, 'amulet')
  assert.equal(getStat(state, 'hero', 'strength'), 7)
})

test('applyEntityModifiers sets source to entityId', () => {
  const state = makeState()
  state.entities.set('hero', makeEntity('hero', { strength: 3 }))
  state.entities.set('amulet', makeEntity('amulet', {
    modifiers: [
      { id: 'amulet_str', statId: 'strength', target: 'hero', layer: 'add', value: 4, scope: { type: 'permanent' } },
    ],
  }))
  applyEntityModifiers(state, 'amulet')
  assert.equal(state.modifiers[0]?.source, 'amulet')
})

test('applyEntityModifiers is idempotent — does not double-apply', () => {
  const state = makeState()
  state.entities.set('hero', makeEntity('hero', { strength: 3 }))
  state.entities.set('amulet', makeEntity('amulet', {
    modifiers: [
      { id: 'amulet_str', statId: 'strength', target: 'hero', layer: 'add', value: 4, scope: { type: 'permanent' } },
    ],
  }))
  applyEntityModifiers(state, 'amulet')
  applyEntityModifiers(state, 'amulet')
  assert.equal(state.modifiers.length, 1)
  assert.equal(getStat(state, 'hero', 'strength'), 7)
})

test('removeEntityModifiers removes entity modifiers from state', () => {
  const state = makeState()
  state.entities.set('hero', makeEntity('hero', { strength: 3 }))
  state.entities.set('amulet', makeEntity('amulet', {
    modifiers: [
      { id: 'amulet_str', statId: 'strength', target: 'hero', layer: 'add', value: 4, scope: { type: 'permanent' } },
    ],
  }))
  applyEntityModifiers(state, 'amulet')
  assert.equal(getStat(state, 'hero', 'strength'), 7)

  removeEntityModifiers(state, 'amulet')
  assert.equal(getStat(state, 'hero', 'strength'), 3)
  assert.equal(state.modifiers.length, 0)
})

test('removeEntityModifiers keeps modifiers with persistIfSourceDestroyed', () => {
  const state = makeState()
  state.entities.set('hero', makeEntity('hero', { strength: 3 }))
  state.modifiers.push({
    id: 'curse',
    statId: 'strength',
    target: 'hero',
    layer: 'add',
    value: -2,
    source: 'curse_card',
    scope: { type: 'permanent' },
    persistIfSourceDestroyed: true,
  })
  removeEntityModifiers(state, 'curse_card')
  assert.equal(state.modifiers.length, 1)
  assert.equal(getStat(state, 'hero', 'strength'), 1)
})

test('entity modifier active while in play, removed when leaving', () => {
  const state = makeState()
  state.entities.set('hero', makeEntity('hero', { strength: 3 }))
  state.entities.set('dungeon_card', makeEntity('dungeon_card', {
    modifiers: [
      { id: 'dc_str', statId: 'strength', target: 'hero', layer: 'add', value: 6, scope: { type: 'permanent' } },
    ],
  }, 'in_play'))

  // Entity enters play
  applyEntityModifiers(state, 'dungeon_card')
  assert.equal(getStat(state, 'hero', 'strength'), 9)

  // Entity leaves play
  removeEntityModifiers(state, 'dungeon_card')
  assert.equal(getStat(state, 'hero', 'strength'), 3)
})

test('getStat permanent modifiers apply before scoped within the same layer', () => {
  // Two 'set' modifiers: permanent sets to 10, scoped sets to 20.
  // Permanent applies first (value=10), then scoped overrides (value=20).
  const state = makeState()
  state.entities.set('hero', makeEntity('hero', { strength: 5 }))
  state.modifiers.push({
    id: 'm_perm',
    statId: 'strength',
    target: 'hero',
    layer: 'set',
    value: 10,
    source: 's1',
    scope: { type: 'permanent' },
  })
  state.modifiers.push({
    id: 'm_scoped',
    statId: 'strength',
    target: 'hero',
    layer: 'set',
    value: 20,
    source: 's2',
    scope: { type: 'until_event', event: 'round_end' },
  })
  assert.equal(getStat(state, 'hero', 'strength'), 20)
})
