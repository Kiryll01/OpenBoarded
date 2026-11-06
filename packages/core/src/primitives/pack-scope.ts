/**
 * Per-pack function scope (BOO-183).
 *
 * Pack functions live in a Map owned by the GameDefinition — created fresh on
 * every pack load — instead of the global primitive registry. Scoping per pack
 * avoids name collisions between packs loaded in one process, leakage of one
 * pack's functions into another pack, and duplicate-registration errors when a
 * game is created repeatedly (sim).
 *
 * Name lookup order everywhere (checker and interpreter): the pack scope first,
 * then the global built-ins registered via definePrimitive().
 */

import { getPrimitive, listPrimitives, type PrimitiveDef } from './registry.js'

/** Functions that belong to one loaded pack, keyed by plain name. */
export type PackFunctionScope = Map<string, PrimitiveDef>

/** Create a fresh, empty pack scope. One scope per pack load. */
export function createPackFunctionScope(): PackFunctionScope {
  return new Map()
}

/**
 * Register a pack function into a scope.
 *
 * Accepts any PrimitiveDef (built-ins, pack functions, defineRule() entries —
 * no special-casing). Registering the same definition twice is a no-op, so a
 * re-run pack script does not fail; registering a *different* definition under
 * the same name throws.
 *
 * A name that collides with a global built-in is NOT rejected here: the checker
 * reports it as a load-time diagnostic (checkPackFunctions), so one bad pack
 * surfaces a proper error naming the function and the built-in it clashes with.
 */
export function registerPackFunction(scope: PackFunctionScope, def: PrimitiveDef): void {
  const existing = scope.get(def.name)
  if (existing === def) return
  if (existing !== undefined) {
    throw new Error(
      `Pack function "${def.name}" is already defined in this pack with a different implementation.`,
    )
  }
  scope.set(def.name, def)
}

/**
 * Resolve a callable name the way packs see it: pack scope first, then the
 * global built-ins. Returns undefined when the name is unknown (the checker
 * turns that into a user-facing error).
 */
export function resolvePrimitive(
  name: string,
  scope?: PackFunctionScope,
): PrimitiveDef | undefined {
  return scope?.get(name) ?? getPrimitive(name)
}

/**
 * All names visible from a pack — its own functions plus the built-ins.
 * Used by the checker's "did you mean" suggestions.
 */
export function listVisiblePrimitives(scope?: PackFunctionScope): string[] {
  if (!scope || scope.size === 0) return listPrimitives()
  const names = new Set(listPrimitives())
  for (const name of scope.keys()) names.add(name)
  return [...names].sort()
}
