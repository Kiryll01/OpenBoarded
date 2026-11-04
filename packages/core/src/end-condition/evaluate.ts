/**
 * End-condition evaluator (BOO-152).
 *
 * evaluateEndCondition() is called after each engine effect completes.
 * If definition.endCondition is truthy it evaluates definition.winner,
 * emits game_ended, and returns true.
 */

import type { GameDefinition, GameState } from '../types/state.js'
import { evalEffect } from '../interpreter/eval.js'
import { EventLog } from '../events/log.js'
import { SeededRng } from '../rng.js'

export interface EndConditionCtx {
  state: GameState
  definition: GameDefinition
  actor: string
  bindings: Record<string, unknown>
  log: EventLog
  rng: SeededRng
}

export function evaluateEndCondition(ctx: EndConditionCtx): boolean {
  const { state, definition, actor, bindings, log, rng } = ctx
  if (state.ended) return false

  const cond = definition.endCondition
  if (cond.kind === 'literal' && !cond.value) return false

  const env = {
    state,
    definition,
    actor,
    bindings,
    log,
    rng,
    recorded: [] as unknown[],
    askIndex: { n: 0 },
  }

  let ended: unknown
  try {
    ended = evalEffect(cond, env)
  } catch {
    return false
  }
  if (!isTruthy(ended)) return false

  let winnerRaw: unknown = null
  try {
    winnerRaw = evalEffect(definition.winner, env)
  } catch {
    winnerRaw = null
  }

  log.emit({
    type: 'game_ended',
    payload: { winner: normalizeWinner(winnerRaw) },
  })
  return true
}

/**
 * Coerce a winner expression result to the payload format that
 * applyGameEnded / parseWinnerPayload understands.
 */
export function normalizeWinner(val: unknown): unknown {
  if (val == null || val === false) return null
  if (typeof val === 'string') return val
  if (Array.isArray(val)) {
    // A list of seats (or entities with an id): none = no winner, one = that
    // seat, several = a shared win (e.g. a tie the rules leave standing).
    const ids = val
      .map((v) => (typeof v === 'string' ? v : normalizeWinner(v)))
      .filter((v): v is string => typeof v === 'string')
    if (ids.length === 0) return null
    if (ids.length === 1) return ids[0]
    return { kind: 'player', ids }
  }
  if (typeof val === 'object' && val !== null) {
    const o = val as Record<string, unknown>
    if (typeof o['kind'] === 'string') return val
    if (typeof o['id'] === 'string') return o['id']
  }
  return null
}

function isTruthy(value: unknown): boolean {
  return value !== false && value !== 0 && value !== '' && value !== null && value !== undefined
}
