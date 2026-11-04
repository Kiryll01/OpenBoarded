/**
 * Game events (DECISIONS.md D8).
 *
 * Every state change goes through an event. Primitives emit events;
 * the engine applies them, notifies triggers, and recomputes stats.
 * The append-only event log IS the state — the god-view is a fold over it.
 */

export interface GameEvent {
  id: string               // monotonically increasing within a game
  timestamp: number        // logical clock tick (not wall time)
  type: EventType
  payload: EventPayload
}

// Every event type the engine or a primitive can emit.
// Game-specific events (e.g. 'combat_end') are added via emit() primitive.
export type EventType =
  // Entity lifecycle
  | 'entity_created'
  | 'entity_destroyed'
  // Movement
  | 'entity_moved'          // entity changed space
  // Resources / stats
  | 'stat_modified'         // a modifier was added, removed, or changed
  | 'rule_overridden'       // a rule override was applied or removed
  // Randomness
  | 'dice_rolled'
  | 'deck_shuffled'
  // Visibility (kick-door / glance — reveal without moving)
  | 'entity_revealed'
  // Player interaction
  | 'decision_requested'
  | 'decision_answered'
  | 'deal_proposed'
  | 'deal_accepted'
  | 'deal_rejected'
  | 'deal_settled'
  // Flow
  | 'phase_started'
  | 'phase_ended'
  | 'turn_started'
  | 'turn_ended'
  | 'step_started'
  | 'step_ended'
  | 'subflow_started'
  | 'subflow_ended'
  | 'window_opened'
  | 'window_closed'
  | 'window_acted'          // a seat played an action into the top window frame (resets passes)
  | 'window_passed'         // a seat passed on the top window frame
  // Player seat lifecycle
  | 'player_eliminated'
  // Game lifecycle
  | 'game_started'
  | 'game_ended'
  // Custom (emitted by the `emit` primitive in card effects)
  | `custom:${string}`

// Payload is a discriminated union; the type field narrows which fields exist.
// For brevity, using a loose type here — a real implementation would narrow each.
export type EventPayload = Record<string, unknown>

// ---------------------------------------------------------------------------
// Decision log entry — part of the append-only log but distinct from events.
// The replay mechanism uses this to re-feed answers (see DECISIONS.md D7).
// ---------------------------------------------------------------------------

export interface DecisionLogEntry {
  decisionId: string
  player: string
  answer: unknown
  tick: number       // the logical clock tick when the answer was received
}
