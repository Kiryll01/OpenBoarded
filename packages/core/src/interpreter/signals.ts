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
