/**
 * Read-only rule context (BOO-184).
 *
 * A `RuleContext` is everything a pure rule function (see `defineRule`) may
 * see: a read-only state snapshot, the game definition, the acting seat, and
 * stat / rule reads. There is deliberately no `emit`, `ask`, `fizzle` or RNG
 * here — a rule is plain data in, plain data out, so the same function can
 * later run inside the sandbox (BOO-185) without changing pack code.
 *
 * The context is constructible from plain data alone (`createRuleContext`),
 * which is also how unit tests call rule functions without a running game.
 */

import type { GameDefinition, GameState } from '../types/state.js'
import type { RuleValue } from '../types/concepts.js'
import { computeStat } from '../stats.js'

export { PurityError } from '../interpreter/signals.js'

/**
 * The read-only data every rule helper works on. Both the interpreter's
 * `PrimitiveContext` and the authoring `RuleContext` satisfy this shape, so
 * helpers have a single implementation shared by primitives and `defineRule`.
 */
export interface RuleView {
  /** Read-only access to the current authoritative state. */
  readonly state: Readonly<GameState>
  /** The validated game definition (spaces, board, stats, rules, ...). */
  readonly definition: Readonly<GameDefinition>
  /** The seat currently acting (the player whose turn / window action it is). */
  readonly actor: string
}

/**
 * The context handed to a `defineRule` function. Read-only by construction:
 * it carries no `emit`, `ask`, `fizzle` or randomness.
 */
export interface RuleContext extends RuleView {
  /** Current value of a named stat for a player (defaults to the actor). */
  getStat(statId: string, playerId?: string): number
  /** Current value of a named rule declared under `rules:` in game.yaml. */
  getRule(ruleId: string, scopePlayerId?: string): RuleValue
}

/** Inputs for `createRuleContext` — plain data, no engine handles. */
export interface RuleContextInput {
  readonly state: Readonly<GameState>
  readonly definition: Readonly<GameDefinition>
  readonly actor: string
  /**
   * Override the default stat reader. The default handles stats with a plain
   * numeric base (entity prop + modifiers); stats declared with an expression
   * base need the engine's evaluator and throw here.
   */
  getStat?(statId: string, playerId?: string): number
  /** Override the default rule reader (default: the declared `rules:` default). */
  getRule?(ruleId: string, scopePlayerId?: string): RuleValue
}

/**
 * Build a `RuleContext` from plain data. Used by `defineRule` to wrap the
 * interpreter context, and directly by tests (and later the sandbox host) to
 * call a rule function against a state fixture — no running game needed.
 */
export function createRuleContext(input: RuleContextInput): RuleContext {
  const { state, definition, actor } = input
  return {
    state,
    definition,
    actor,
    getStat:
      input.getStat ??
      ((statId, playerId) => defaultStat(state, definition, playerId ?? actor, statId)),
    getRule:
      input.getRule ??
      ((ruleId) => definition.ruleDefinitions.find((r) => r.id === ruleId)?.default ?? 0),
  }
}

/** Plain-data stat read: entity-prop base + modifiers (see `computeStat`). */
function defaultStat(
  state: Readonly<GameState>,
  definition: Readonly<GameDefinition>,
  target: string,
  statId: string,
): number {
  const def = definition.statDefinitions.find((s) => s.id === statId)
  if (def && typeof def.base === 'object') {
    throw new Error(
      `Stat "${statId}" has a derived (expression) base and needs the engine evaluator. ` +
        `Pass a getStat to createRuleContext, or evaluate through the engine.`,
    )
  }
  return computeStat(state as GameState, target, statId, undefined, def)
}
