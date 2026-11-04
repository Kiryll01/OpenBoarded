import type { Entity, Modifier, ModifierScope } from '../types/concepts.js'
import type { EventPayload, EventType, GameEvent } from '../types/events.js'
import type { ActiveDeal, GameState, Winner } from '../types/state.js'
import { applyWindowActed, applyWindowClosed, applyWindowOpened, applyWindowPassed } from '../windows/events.js'

/**
 * Apply one event to GameState. This is the only place that mutates
 * authoritative state (DECISIONS.md D8). The caller appends the event
 * to the log after (or the EventLog helper does both).
 *
 * Each known event type is a strategy. Call `registerEventStrategy` to
 * handle a new type, including an exact `custom:…` name. Unregistered
 * `custom:` events still expire `until_event` modifiers.
 */

export type EventStrategy = (state: GameState, payload: EventPayload) => void

const eventStrategies = new Map<string, EventStrategy>()

export function registerEventStrategy(type: string, strategy: EventStrategy): void {
  if (eventStrategies.has(type)) {
    throw new Error(
      `Event strategy "${type}" is already registered. ` +
        'Use a distinct type name to extend the engine.',
    )
  }
  eventStrategies.set(type, strategy)
}

type KnownEventType = Exclude<EventType, `custom:${string}`>

const ignoreEvent: EventStrategy = () => {}

const knownEventStrategies: Record<KnownEventType, EventStrategy> = {
  entity_created: applyEntityCreated,
  entity_destroyed: applyEntityDestroyed,
  entity_moved: applyEntityMoved,
  deck_shuffled: applyDeckShuffled,
  stat_modified: applyStatModified,
  game_ended: applyGameEnded,
  player_eliminated: applyPlayerEliminated,
  game_started: ignoreEvent,
  dice_rolled: ignoreEvent,
  decision_requested: ignoreEvent,
  decision_answered: ignoreEvent,
  entity_revealed: ignoreEvent,
  rule_overridden: ignoreEvent,
  deal_proposed: ignoreEvent,
  deal_accepted: applyDealAccepted,
  deal_rejected: ignoreEvent,
  deal_settled: applyDealSettled,
  phase_started: ignoreEvent,
  phase_ended: ignoreEvent,
  turn_started: applyTurnStarted,
  turn_ended: ignoreEvent,
  step_started: ignoreEvent,
  step_ended: ignoreEvent,
  subflow_started: applySubflowStarted,
  subflow_ended: applySubflowEnded,
  window_opened: applyWindowOpened,
  window_closed: applyWindowClosed,
  window_acted: applyWindowActed,
  window_passed: applyWindowPassed,
}

for (const [type, strategy] of Object.entries(knownEventStrategies) as [KnownEventType, EventStrategy][]) {
  registerEventStrategy(type, strategy)
}

export function applyEvent(state: GameState, event: GameEvent): void {
  const strategy = eventStrategies.get(event.type)
  if (strategy) {
    strategy(state, event.payload)
    return
  }
  if (event.type.startsWith('custom:')) {
    expireModifiers(state, event.type.slice('custom:'.length))
  }
}

function applyEntityCreated(state: GameState, payload: EventPayload): void {
  const entity = payload['entity'] as Entity
  state.entities.set(entity.id, entity)
  const space = ensureSpace(state, entity.space)
  if (!space.entities.includes(entity.id)) space.entities.push(entity.id)
}

function applyEntityDestroyed(state: GameState, payload: EventPayload): void {
  const id = String(payload['entity'])
  const entity = state.entities.get(id)
  if (!entity) return
  removeFromSpace(state, entity.space, id)
  state.entities.delete(id)
  state.modifiers = state.modifiers.filter((m) => {
    if (m.target === id && m.persistOnZoneChange !== true) return false
    if (m.source === id && m.persistIfSourceDestroyed !== true) return false
    return true
  })
}

function applyEntityMoved(state: GameState, payload: EventPayload): void {
  const id = String(payload['entity'])
  const to = String(payload['to'])
  const entity = state.entities.get(id)
  if (!entity) return
  const from = typeof payload['from'] === 'string' ? payload['from'] : entity.space
  removeFromSpace(state, from, id)
  entity.space = to
  if (Object.prototype.hasOwnProperty.call(payload, 'owner')) {
    entity.owner = (payload['owner'] as string | null) ?? null
  }
  const dest = ensureSpace(state, to)
  if (!dest.entities.includes(id)) dest.entities.push(id)
}

function applyDeckShuffled(state: GameState, payload: EventPayload): void {
  const spaceId = String(payload['space'])
  const order = payload['order']
  if (!Array.isArray(order)) return
  const space = ensureSpace(state, spaceId)
  space.entities = order.map(String)
  for (const id of space.entities) {
    const entity = state.entities.get(id)
    if (entity) entity.space = spaceId
  }
}

function applyStatModified(state: GameState, payload: EventPayload): void {
  const modifier = payload['modifier'] as Modifier
  state.modifiers.push(modifier)
}

function applyGameEnded(state: GameState, payload: EventPayload): void {
  state.ended = true
  state.winner = parseWinnerPayload(payload['winner'])
}

function applyDealAccepted(state: GameState, payload: EventPayload): void {
  const deal = payload['deal'] as ActiveDeal | undefined
  if (deal && typeof deal.dealId === 'string') {
    state.activeDeals.push(deal)
  }
}

function applyDealSettled(state: GameState, payload: EventPayload): void {
  const dealId = String(payload['dealId'])
  state.activeDeals = state.activeDeals.filter((d) => d.dealId !== dealId)
}

/**
 * `modify(..., until: next_own_turn)` lasts until the target seat's next turn
 * starts: FlowGame emits `turn_started { player }` at the start of every turn.
 */
function applyTurnStarted(state: GameState, payload: EventPayload): void {
  const player = payload['player']
  if (typeof player !== 'string') return
  state.modifiers = state.modifiers.filter(
    (m) => !(m.target === player && m.scope.type === 'until_event' && m.scope.event === 'next_own_turn'),
  )
}

function applyPlayerEliminated(state: GameState, payload: EventPayload): void {
  const id = String(payload['player'])
  const player = state.players.find((p) => p.id === id)
  if (player) player.status = 'eliminated'
}

function applySubflowStarted(state: GameState, payload: EventPayload): void {
  const name = String(payload['name'] ?? '')
  const args = (payload['args'] as Record<string, unknown> | undefined) ?? {}
  const resumeStepIndex =
    typeof payload['resumeStepIndex'] === 'number' ? payload['resumeStepIndex'] : 0
  state.flowState.subflow = {
    id: name,
    args: { ...args },
    stepIndex: 0,
    resumeStepIndex,
  }
}

function applySubflowEnded(state: GameState, _payload: EventPayload): void {
  state.flowState.subflow = null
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

function parseWinnerPayload(raw: unknown): Winner | null {
  if (raw == null) return null
  if (typeof raw === 'string') {
    if (raw === 'all') return { kind: 'all' }
    if (raw === 'draw') return { kind: 'draw' }
    return { kind: 'player', ids: [raw] }
  }
  if (typeof raw !== 'object') return null
  const o = raw as { kind?: unknown; ids?: unknown }
  const kind = o.kind
  if (kind === 'all') return { kind: 'all' }
  if (kind === 'draw') return { kind: 'draw' }
  if (kind === 'player' || kind === 'team') {
    const ids = Array.isArray(o.ids) ? o.ids.map(String) : []
    return { kind, ids }
  }
  return null
}
