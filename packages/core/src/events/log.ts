import type { GameEvent } from '../types/events.js'
import type { GameState } from '../types/state.js'
import { applyEvent } from './apply.js'

/**
 * Called by the EventLog for every emitted event.
 * The implementation decides whether to call `applyFn` (which applies the
 * event to state and appends it to the log).  For `instead` triggers, the
 * implementation runs the replacement effect without calling `applyFn`.
 */
export type TriggerDispatch = (event: GameEvent, applyFn: () => void) => void

/**
 * Append-only event log bound to a GameState.
 * emit() assigns id + logical clock, applies the event, and records it.
 */
export class EventLog {
  private buffer: GameEvent[] = []
  private triggerDispatch: TriggerDispatch | null = null

  constructor(private state: GameState) {}

  rebind(state: GameState): void {
    this.state = state
  }

  setTriggerDispatch(dispatch: TriggerDispatch): void {
    this.triggerDispatch = dispatch
  }

  emit(partial: Omit<GameEvent, 'id' | 'timestamp'>): GameEvent {
    const event: GameEvent = {
      id: `e${this.state.log.length + 1}`,
      timestamp: this.state.log.length + 1,
      type: partial.type,
      payload: partial.payload,
    }

    const applyFn = (): void => {
      applyEvent(this.state, event)
      this.state.log.push(event)
      this.buffer.push(event)
    }

    if (this.triggerDispatch) {
      this.triggerDispatch(event, applyFn)
    } else {
      applyFn()
    }

    return event
  }

  /** Events produced since the last drain (for EngineResult). */
  drain(): GameEvent[] {
    const out = this.buffer
    this.buffer = []
    return out
  }
}
