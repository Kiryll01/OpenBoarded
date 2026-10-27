import type { GameEvent } from '../types/events.js'
import type { GameState } from '../types/state.js'
import { applyEvent } from './apply.js'

/**
 * Append-only event log bound to a GameState.
 * emit() assigns id + logical clock, applies the event, and records it.
 */
export class EventLog {
  private buffer: GameEvent[] = []

  constructor(private state: GameState) {}

  rebind(state: GameState): void {
    this.state = state
  }

  emit(partial: Omit<GameEvent, 'id' | 'timestamp'>): GameEvent {
    const event: GameEvent = {
      id: `e${this.state.log.length + 1}`,
      timestamp: this.state.log.length + 1,
      type: partial.type,
      payload: partial.payload,
    }
    applyEvent(this.state, event)
    this.state.log.push(event)
    this.buffer.push(event)
    return event
  }

  /** Events produced since the last drain (for EngineResult). */
  drain(): GameEvent[] {
    const out = this.buffer
    this.buffer = []
    return out
  }
}
