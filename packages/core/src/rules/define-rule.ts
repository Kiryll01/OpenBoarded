/**
 * `defineRule` (BOO-184) — declare a pure, named rule function in TypeScript.
 *
 * A rule is plain data in, plain data out: `run` receives a read-only
 * {@link RuleContext} (state, definition, actor, stat/rule reads — no emit,
 * no ask, no fizzle, no RNG) plus its evaluated arguments, and returns a
 * plain value. The returned definition is a `PrimitiveDef` marked
 * `pure: true`, so it can be registered globally with `definePrimitive`
 * (tests, transitional use) or into a pack's function scope (BOO-183).
 *
 * Because the context is constructible from plain data alone, the same
 * function runs unmodified in unit tests (`createRuleContext` + a state
 * fixture) and later inside the QuickJS sandbox (BOO-185).
 */

import type { ParamSchema, ParamType, PrimitiveDef } from '../primitives/registry.js'
import { createRuleContext, type RuleContext } from './context.js'

/**
 * A pure rule definition. Structurally a {@link PrimitiveDef}, so the
 * existing registry, checker and interpreter accept it unchanged; the
 * `pure` marker tells hosts the function is safe in `when:` conditions,
 * filters and the sandbox.
 */
export interface RuleDefinition extends PrimitiveDef {
  readonly pure: true
  /**
   * Call the rule directly on a read-only context built from plain data —
   * the shape unit tests (and later the sandbox host, BOO-185) use; no
   * interpreter, engine or running game needed.
   */
  readonly call: (ctx: RuleContext, args: Record<string, unknown>) => unknown
}

/** Options for {@link defineRule}. */
export interface RuleOptions<A extends Record<string, unknown>> {
  /** Registry name; pick something unique to avoid conflicts. */
  name: string
  /** Parameter schema (same shape the checker uses for primitives). */
  params?: Record<string, ParamSchema>
  /** Return type, used by the checker. */
  returns: ParamType
  /**
   * The rule itself. Synchronous, pure, and self-contained: everything it
   * needs comes through `ctx` and `args` — never close over live engine
   * internals.
   */
  run(ctx: RuleContext, args: A): unknown
}

/**
 * Declare a pure rule function. The returned definition is NOT registered —
 * hand it to `definePrimitive` (global) or a pack scope (BOO-183).
 *
 * The interpreter context handed to `run` at call time is projected into a
 * read-only {@link RuleContext}: even if the rule is invoked from an effect
 * (where emitting would be legal), a rule has no access to effectful
 * operations.
 */
export function defineRule<A extends Record<string, unknown> = Record<string, unknown>>(
  options: RuleOptions<A>,
): RuleDefinition {
  return {
    name: options.name,
    params: options.params ?? {},
    returns: options.returns,
    pure: true,
    call: (ctx, args) => options.run(ctx, args as A),
    run(primitiveCtx, args) {
      const ctx = createRuleContext({
        state: primitiveCtx.state,
        definition: primitiveCtx.definition,
        actor: primitiveCtx.actor,
        getStat: (statId, playerId) => primitiveCtx.getStat(statId, playerId),
        getRule: (ruleId, scopePlayerId) => primitiveCtx.getRule(ruleId, scopePlayerId),
      })
      return options.run(ctx, args as A)
    },
  }
}
