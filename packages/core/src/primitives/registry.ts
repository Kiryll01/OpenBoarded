/**
 * Primitive registry (DECISIONS.md D4).
 *
 * This is the ONLY place where real meaning lives. The engine is an
 * interpreter over these registered primitives. Game designers never
 * write primitives — they compose them in YAML.
 *
 * A primitive is a pure, named operation with:
 *   - A parameter schema (used by the checker at load time)
 *   - A run() function (called by the interpreter at runtime)
 *
 * The ~50 built-in primitives are registered in built-ins.ts.
 * Level-3 contributors register additional primitives here (D2, Level 3).
 */

import type { GameState, GameDefinition } from '../types/state.js'
import type { DecisionRequest, DecisionAnswer } from '../types/decisions.js'
import type { GameEvent } from '../types/events.js'

// ---------------------------------------------------------------------------
// Parameter type system (used by the checker)
// ---------------------------------------------------------------------------

export type ParamType =
  | { kind: 'number' }
  | { kind: 'string' }
  | { kind: 'boolean' }
  | { kind: 'entity' }
  | { kind: 'entityList' }
  | { kind: 'space' }
  | { kind: 'stat' }
  | { kind: 'player' }
  | { kind: 'playerList' }
  | { kind: 'any' }
  | { kind: 'list'; of: ParamType }
  | { kind: 'expr' }                  // unevaluated EffectNode (predicates / map keys)
  | { kind: 'infer'; from: string }   // infer return type from a sibling param

export interface ParamSchema {
  type: ParamType
  optional?: boolean
  default?: unknown
}

// ---------------------------------------------------------------------------
// Primitive definition
// ---------------------------------------------------------------------------

export interface PrimitiveDef {
  name: string
  params: Record<string, ParamSchema>
  returns: ParamType
  // Whether this primitive pauses and asks for player input (via ctx.ask()).
  // The checker uses this to flag effects that always pause.
  isPausePoint?: boolean
  // Accept arbitrary extra named arguments (`fire_trigger(outbreak, city: c)`);
  // the primitive reads them from `args` by name.
  openArgs?: boolean
  // True for definitions created with defineRule (BOO-184): the function is
  // read-only — it never emits events, asks decisions or fizzles, so it is
  // safe in `when:` conditions, filters and (later) the sandbox.
  pure?: boolean
  // The actual implementation, called by the interpreter.
  run(ctx: PrimitiveContext, args: Record<string, unknown>): unknown
}

// ---------------------------------------------------------------------------
// Context passed to every primitive at runtime
// ---------------------------------------------------------------------------

export interface PrimitiveContext {
  // Read-only access to the current authoritative state
  state: Readonly<GameState>
  definition: Readonly<GameDefinition>

  // Who is currently acting (the player whose turn / window action it is)
  actor: string

  // Emit a state-change event.
  // The engine applies the event AFTER the primitive returns.
  emit(event: Omit<GameEvent, 'id' | 'timestamp'>): void

  // Pause execution and request a decision.
  // Replay feeds recorded answers until the next unanswered ask() (DECISIONS.md D7).
  // If no recorded answer exists, throws PauseError; the engine restores a
  // pre-effect snapshot and returns the decision request to the host.
  ask(request: Omit<DecisionRequest, 'id'>): DecisionAnswer['value']

  // Access the current value of a named stat for a player.
  getStat(statId: string, playerId?: string): number

  // Access the current value of a named rule.
  getRule(ruleId: string, scopePlayerId?: string): import('../types/concepts.js').RuleValue

  // Terminate the current effect without error (e.g. `choose` with no options).
  fizzle(): never

  // Seeded RNG — always use this, never Math.random().
  random(): number
  randomInt(min: number, max: number): number  // inclusive range

  // Evaluate a sub-expression in this context (used by `if`, `forEach`, …).
  // Extra bindings shadow outer ones for the duration of the call (item lambdas).
  eval(
    expr: import('../types/concepts.js').Expression,
    bindings?: Record<string, unknown>,
  ): unknown
}

// ---------------------------------------------------------------------------
// Registry
// ---------------------------------------------------------------------------

const registry = new Map<string, PrimitiveDef>()

/**
 * Register a new primitive.
 *
 * Built-ins are registered in built-ins.ts at module load time.
 * Level-3 contributors call this to add custom primitives.
 *
 * @throws if a primitive with the same name is already registered.
 */
export function definePrimitive(def: PrimitiveDef): void {
  if (registry.has(def.name)) {
    throw new Error(
      `Primitive "${def.name}" is already registered. ` +
      `Use a namespaced name (e.g. "mypkg:customMove") to avoid conflicts.`
    )
  }
  registry.set(def.name, def)
}

/**
 * Look up a registered primitive by name.
 * Returns undefined if not found (the checker turns this into a user error).
 */
export function getPrimitive(name: string): PrimitiveDef | undefined {
  return registry.get(name)
}

/**
 * List all registered primitive names (used by the checker and explain command).
 */
export function listPrimitives(): string[] {
  return [...registry.keys()].sort()
}
