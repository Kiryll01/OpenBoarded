import type { Entity, Modifier, ModifierScope } from '../types/concepts.js'
import type { GameEvent } from '../types/events.js'
import type { GameState } from '../types/state.js'

/**
 * Apply one event to GameState. This is the only place that mutates
 * authoritative state (DECISIONS.md D8). The caller appends the event
 * to the log after (or the EventLog helper does both).
 */

// TODO : remove switch, make extendable (strategy pattern)
export function applyEvent(state: GameState, event: GameEvent): void {
  const p = event.payload

  switch (event.type) {
    case 'entity_created': {
      const entity = p['entity'] as Entity
      state.entities.set(entity.id, entity)
      const space = ensureSpace(state, entity.space)
      if (!space.entities.includes(entity.id)) space.entities.push(entity.id)
      break
    }
    case 'entity_destroyed': {
      const id = String(p['entity'])
      const entity = state.entities.get(id)
      if (entity) {
        removeFromSpace(state, entity.space, id)
        state.entities.delete(id)
        state.modifiers = state.modifiers.filter((m) => {
          if (m.target === id && m.persistOnZoneChange !== true) return false
          if (m.source === id && m.persistIfSourceDestroyed !== true) return false
          return true
        })
      }
      break
    }
    case 'entity_moved': {
      const id = String(p['entity'])
      const to = String(p['to'])
      const entity = state.entities.get(id)
      if (!entity) break
      const from = typeof p['from'] === 'string' ? p['from'] : entity.space
      removeFromSpace(state, from, id)
      entity.space = to
      if (Object.prototype.hasOwnProperty.call(p, 'owner')) {
        entity.owner = (p['owner'] as string | null) ?? null
      }
      const dest = ensureSpace(state, to)
      if (!dest.entities.includes(id)) dest.entities.push(id)
      break
    }
    case 'deck_shuffled': {
      const spaceId = String(p['space'])
      const order = p['order']
      if (!Array.isArray(order)) break
      const space = ensureSpace(state, spaceId)
      space.entities = order.map(String)
      for (const id of space.entities) {
        const entity = state.entities.get(id)
        if (entity) entity.space = spaceId
      }
      break
    }
    case 'stat_modified': {
      const modifier = p['modifier'] as Modifier
      state.modifiers.push(modifier)
      break
    }
    case 'game_ended': {
      state.ended = true
      state.winner = typeof p['winner'] === 'string' ? p['winner'] : null
      break
    }
    case 'game_started':
    case 'dice_rolled':
    case 'decision_requested':
    case 'decision_answered':
    case 'entity_revealed':
    case 'rule_overridden':
    case 'deal_proposed':
    case 'deal_accepted':
    case 'deal_rejected':
    case 'deal_settled':
    case 'phase_started':
    case 'phase_ended':
    case 'turn_started':
    case 'turn_ended':
    case 'step_started':
    case 'step_ended':
    case 'subflow_started':
    case 'subflow_ended':
    case 'window_opened':
    case 'window_closed':
      // Informational — recorded in the log, no extra state change.
      break
    default: {
      if (event.type.startsWith('custom:')) {
        const name = event.type.slice('custom:'.length)
        expireModifiers(state, name)
      }
    }
  }
}

function expireModifiers(state: GameState, eventName: string): void {
  state.modifiers = state.modifiers.filter((m) => !expiresOn(m.scope, eventName))
}

function expiresOn(scope: ModifierScope, eventName: string): boolean {
  return scope.type === 'until_event' && scope.event === eventName
}

function ensureSpace(state: GameState, id: string): { id: string; entities: string[] } {
  let space = state.spaces.get(id)
  if (!space) {
    space = { id, entities: [] }
    state.spaces.set(id, space)
  }
  return space
}

function removeFromSpace(state: GameState, spaceId: string, entityId: string): void {
  const space = state.spaces.get(spaceId)
  if (!space) return
  space.entities = space.entities.filter((id) => id !== entityId)
}
