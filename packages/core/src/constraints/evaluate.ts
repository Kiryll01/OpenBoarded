/**
 * Constraint evaluator (BOO-159).
 *
 * evaluateCandidateActions — after building candidate step options.
 * evaluateAfterGain — after a gain / gain_level attempt.
 *
 * Constraint kinds register strategies; no central switch/case.
 */

import type { Action, Expression } from '../types/concepts.js'
import type { DecisionOption } from '../types/decisions.js'
import { option } from '../play/generator.js'
import type {
  ActionConstraint,
  DenyConstraint,
  GameConstraint,
  MustPlayConstraint,
  SourceGatedConstraint,
} from './types.js'

export interface ConstraintEvalCtx {
  bindings: Record<string, unknown>
  evalExpr: (expr: Expression) => unknown
}

export interface CandidateActionResult {
  action: Action
  disabled: boolean
  reason?: string
}

export interface GainCheckCtx extends ConstraintEvalCtx {
  /** Operation names this gain attempt counts as (e.g. gain, gain_level). */
  targets: string[]
}

export interface GainCheckResult {
  allowed: boolean
  message?: string
}

type OwnChecker = (
  constraint: ActionConstraint,
  ctx: ConstraintEvalCtx,
) => { ok: boolean; reason?: string }

type GlobalApplier = (
  constraint: ActionConstraint,
  ownerId: string,
  results: CandidateActionResult[],
  ctx: ConstraintEvalCtx,
) => void

type DenyChecker = (
  constraint: DenyConstraint,
  ctx: GainCheckCtx,
) => GainCheckResult | null

const ownCheckers = new Map<string, OwnChecker>()
const globalAppliers = new Map<string, GlobalApplier>()
const denyCheckers = new Map<string, DenyChecker>()

export function registerActionConstraintKind(
  type: string,
  handlers: { checkOwn?: OwnChecker; applyGlobal?: GlobalApplier },
): void {
  if (handlers.checkOwn) {
    if (ownCheckers.has(type)) {
      throw new Error(`Action constraint own-checker "${type}" is already registered`)
    }
    ownCheckers.set(type, handlers.checkOwn)
  }
  if (handlers.applyGlobal) {
    if (globalAppliers.has(type)) {
      throw new Error(`Action constraint global-applier "${type}" is already registered`)
    }
    globalAppliers.set(type, handlers.applyGlobal)
  }
}

export function registerDenyConstraintKind(type: string, checker: DenyChecker): void {
  if (denyCheckers.has(type)) {
    throw new Error(`Deny constraint checker "${type}" is already registered`)
  }
  denyCheckers.set(type, checker)
}

function isTruthy(value: unknown): boolean {
  return value !== false && value !== 0 && value !== '' && value !== null && value !== undefined
}

function asMustPlay(c: ActionConstraint): MustPlayConstraint | null {
  return c.type === 'must_play' ? c : null
}

function asSourceGated(c: ActionConstraint): SourceGatedConstraint | null {
  return c.type === 'source_gated' ? c : null
}

registerActionConstraintKind('must_play', {
  checkOwn() {
    return { ok: true }
  },
  applyGlobal(constraint, ownerId, results, ctx) {
    const mp = asMustPlay(constraint)
    if (!mp) return
    if (!isTruthy(ctx.evalExpr(mp.when))) return
    const reason = mp.message ?? `Must play ${ownerId}`
    for (const result of results) {
      if (result.action.id === ownerId) continue
      result.disabled = true
      result.reason = reason
    }
  },
})

registerActionConstraintKind('source_gated', {
  checkOwn(constraint, ctx) {
    const sg = asSourceGated(constraint)
    if (!sg) return { ok: true }
    const actual = ctx.bindings['source']
    if (actual === sg.source) return { ok: true }
    return {
      ok: false,
      reason: sg.message ?? `Requires source: ${sg.source}`,
    }
  },
})

registerDenyConstraintKind('deny', (constraint, ctx) => {
  if (!ctx.targets.includes(constraint.target)) return null
  if (!isTruthy(ctx.evalExpr(constraint.when))) return { allowed: true }
  return {
    allowed: false,
    message: constraint.message ?? `Denied: ${constraint.target}`,
  }
})

/**
 * Evaluate constraints after candidate actions are known.
 * Location gates use Action.when; must_play / source_gated use Action.constraints.
 * Disabled options keep DecisionOption reason shape.
 */
export function evaluateCandidateActions(
  actions: Action[],
  ctx: ConstraintEvalCtx,
): CandidateActionResult[] {
  const results: CandidateActionResult[] = actions.map((action): CandidateActionResult => {
    if (action.when && !isTruthy(ctx.evalExpr(action.when))) {
      return {
        action,
        disabled: true,
        reason: 'Not available here',
      }
    }

    let disabled = false
    let reason: string | undefined
    for (const constraint of action.constraints ?? []) {
      const checker = ownCheckers.get(constraint.type)
      if (!checker) continue
      const verdict = checker(constraint, ctx)
      if (!verdict.ok) {
        disabled = true
        reason = verdict.reason
      }
    }
    return reason !== undefined ? { action, disabled, reason } : { action, disabled }
  })

  for (const action of actions) {
    for (const constraint of action.constraints ?? []) {
      const applier = globalAppliers.get(constraint.type)
      if (!applier) continue
      applier(constraint, action.id, results, ctx)
    }
  }

  return results
}

/** Map candidate results to DecisionOption list (disabled + reason preserved). */
export function toDecisionOptions(
  results: CandidateActionResult[],
  /** Evaluates an action's `bot.weight` expression (D20); omitted = no hints. */
  evalWeight?: (expr: Expression) => unknown,
): DecisionOption[] {
  return results.map((r) => {
    const weight = evalWeight && r.action.bot ? toWeight(evalWeight(r.action.bot.weight)) : undefined
    return option(r.action.id, r.action.id, r.disabled, r.reason, weight)
  })
}

/** Weights are finite and non-negative; anything else means "no hint". */
function toWeight(value: unknown): number | undefined {
  const n = typeof value === 'number' ? value : typeof value === 'boolean' ? Number(value) : NaN
  return Number.isFinite(n) ? Math.max(0, n) : undefined
}

/**
 * Evaluate game-level deny constraints after a gain attempt.
 * Bindings should include source / result_level as needed by when-expressions.
 */
export function evaluateAfterGain(
  constraints: GameConstraint[],
  ctx: GainCheckCtx,
): GainCheckResult {
  for (const constraint of constraints) {
    const checker = denyCheckers.get(constraint.type)
    if (!checker) continue
    const verdict = checker(constraint, ctx)
    if (verdict && !verdict.allowed) return verdict
  }
  return { allowed: true }
}
