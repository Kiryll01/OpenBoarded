import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Entity, Modifier } from '../types/concepts.js'
import type { GameState } from '../types/state.js'
import { applyEvent, registerEventStrategy } from './apply.js'
import { EventLog } from './log.js'

function blank(): GameState {
  return {
    gameId: 't',
    definitionId: 't',
    seed: 's',
    players: [],
    entities: new Map(),
    spaces: new Map(),
    modifiers: [],
    ruleOverrides: [],
    flowState: { phase: 'main', turn: 1, activePlayer: '', stepIndex: 0, subflow: null },
    openWindows: [],
    activeDeals: [],
    log: [],
    decisionLog: [],
    pendingDecision: null,
    ended: false,
    winner: null,
  }
}

const hero: Entity = {
  id: 'hero',
  type: 'hero',
  tags: [],
  props: { strength: 4 },
  space: 'field',
  owner: 'p1',
}

test('entity_created and entity_moved update spaces', () => {
  const state = blank()
  const log = new EventLog(state)
  log.emit({ type: 'entity_created', payload: { entity: { ...hero } } })
  log.emit({ type: 'entity_moved', payload: { entity: 'hero', from: 'field', to: 'discard' } })
  assert.equal(state.entities.get('hero')?.space, 'discard')
  assert.deepEqual(state.spaces.get('field')?.entities, [])
  assert.deepEqual(state.spaces.get('discard')?.entities, ['hero'])
  assert.equal(state.log.length, 2)
  assert.equal(state.log[0]?.id, 'e1')
})

test('custom:combat_end expires until-event modifiers', () => {
  const state = blank()
  const modifier: Modifier = {
    id: 'm1',
    statId: 'strength',
    target: 'hero',
    layer: 'add',
    value: 5,
    source: 'potion',
    scope: { type: 'until_event', event: 'combat_end' },
  }
  applyEvent(state, {
    id: 'e1',
    timestamp: 1,
    type: 'stat_modified',
    payload: { modifier },
  })
  assert.equal(state.modifiers.length, 1)
  applyEvent(state, {
    id: 'e2',
    timestamp: 2,
    type: 'custom:combat_end',
    payload: {},
  })
  assert.equal(state.modifiers.length, 0)
})

test('registered custom event strategy replaces the default expiry', () => {
  const state = blank()
  state.modifiers.push({
    id: 'm1',
    statId: 'strength',
    target: 'hero',
    layer: 'add',
    value: 1,
    source: 'probe',
    scope: { type: 'until_event', event: 'strategy_probe' },
  })
  registerEventStrategy('custom:strategy_probe', (s) => {
    s.winner = 'extension'
  })
  applyEvent(state, {
    id: 'e1',
    timestamp: 1,
    type: 'custom:strategy_probe',
    payload: {},
  })
  assert.equal(state.winner, 'extension')
  assert.equal(state.modifiers.length, 1)
})

test('registerEventStrategy rejects a duplicate type', () => {
  assert.throws(() => registerEventStrategy('game_ended', () => {}), /already registered/)
})
