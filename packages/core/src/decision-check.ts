/**
 * Answer validation (BOO-334). An answer is accepted only when it is one of the
 * offered, enabled options (and, for multiple choices, the right number of them).
 * A refused answer throws `AnswerRefusedError` before anything is recorded, so
 * the state, the random sequence and the open question are left untouched.
 */

import type { DecisionOption, DecisionRequest } from './types/decisions.js'

export class AnswerRefusedError extends Error {
  readonly code = 'answer_refused'
  constructor(
    readonly reason: string,
    readonly decisionId: string,
  ) {
    super(`Answer refused for decision "${decisionId}": ${reason}`)
    this.name = 'AnswerRefusedError'
  }
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    return JSON.stringify(a) === JSON.stringify(b)
  }
  return false
}

function findOffered(options: DecisionOption[], value: unknown): DecisionOption | undefined {
  return options.find((o) => sameValue(o.value, value))
}

function checkOne(request: DecisionRequest, options: DecisionOption[], value: unknown): void {
  const offered = findOffered(options, value)
  if (!offered) {
    throw new AnswerRefusedError(`${JSON.stringify(value)} was not offered`, request.id)
  }
  if (offered.disabled) {
    const why = offered.reason ? `: ${offered.reason}` : ''
    throw new AnswerRefusedError(`${JSON.stringify(value)} is not available${why}`, request.id)
  }
}

/** Throws AnswerRefusedError when `value` is not a valid answer to `request`. */
export function checkAnswer(request: DecisionRequest, value: unknown): void {
  const options = request.options
  if (!options) return
  if (request.kind === 'chooseOne') {
    checkOne(request, options, value)
    return
  }
  if (request.kind === 'chooseMany') {
    const picked = Array.isArray(value) ? value : [value]
    const min = request.min ?? 0
    const max = request.max ?? options.length
    if (picked.length < min || picked.length > max) {
      const want = min === max ? `${min}` : `${min} to ${max}`
      throw new AnswerRefusedError(`expected ${want} selections, got ${picked.length}`, request.id)
    }
    const seen: unknown[] = []
    for (const v of picked) {
      checkOne(request, options, v)
      if (seen.some((s) => sameValue(s, v))) {
        throw new AnswerRefusedError(`${JSON.stringify(v)} was selected more than once`, request.id)
      }
      seen.push(v)
    }
  }
}

/** Reason text for a flow-game option answer that matched no enabled option. */
export function refuseOptionAnswer(request: DecisionRequest, raw: unknown): never {
  const options = request.options ?? []
  const disabled = options.find(
    (o) => o.disabled && (sameValue(o.value, raw) || o.label === raw),
  )
  if (disabled) {
    const why = disabled.reason ? `: ${disabled.reason}` : ''
    throw new AnswerRefusedError(`${JSON.stringify(raw)} is not available${why}`, request.id)
  }
  throw new AnswerRefusedError(`${JSON.stringify(raw)} was not offered`, request.id)
}
