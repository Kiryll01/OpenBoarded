import type { DecisionRequest } from '../types/decisions.js'

/** Thrown by ctx.ask() when no recorded answer exists yet. */
export class PauseError extends Error {
  readonly request: DecisionRequest

  constructor(request: DecisionRequest) {
    super(`Paused: ${request.prompt}`)
    this.name = 'PauseError'
    this.request = request
  }
}

/** Thrown by ctx.fizzle() — terminate the current effect without error. */
export class FizzleSignal extends Error {
  constructor() {
    super('fizzle')
    this.name = 'FizzleSignal'
  }
}

/**
 * Thrown when a primitive tries to emit, ask or fizzle while evaluating a
 * read-only context (`when:` conditions, filters — BOO-184, epic decision 6).
 * The flow interpreter catches this like any other condition error and treats
 * the condition as false; the event log and state stay untouched.
 */
export class PurityError extends Error {
  /** The forbidden operation that was attempted: `emit`, `ask` or `fizzle`. */
  readonly operation: 'emit' | 'ask' | 'fizzle'

  constructor(operation: 'emit' | 'ask' | 'fizzle') {
    super(
      `Cannot ${operation} from a read-only context ` +
        `(when: conditions and filters must be pure — move side effects into the effect)`,
    )
    this.name = 'PurityError'
    this.operation = operation
  }
}
