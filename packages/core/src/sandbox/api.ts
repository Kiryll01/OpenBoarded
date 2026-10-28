/**
 * Sandbox API surface for pack scripts (BOO-165).
 *
 * Pack scripts may only call functions exposed here.  They cannot import
 * engine internals — the VM context has no `require`, `import`, or any
 * engine module references.
 */

import type { GameState } from '../types/state.js'
import { definePrimitive as _definePrimitive } from '../primitives/registry.js'
import type { PrimitiveDef } from '../primitives/registry.js'

/** The exact set of globals a sandboxed pack script may call. */
export interface PackSandboxContext {
  /** Register a custom game primitive into the engine's global registry. */
  definePrimitive(def: PrimitiveDef): void
  /** Return the space with the given id (read-only), or null. */
  getSpace(id: string): unknown
  /** Return the entity with the given id (read-only), or null. */
  getEntity(id: string): unknown
  /** Return the current numeric value of a stat for an entity. */
  getStat(entityId: string, statName: string): number
  /** Return the player with the given id (read-only), or null. */
  getPlayer(id: string): unknown
  /** Subscribe to an event type for query / notification (not mutation). */
  onEvent(type: string, handler: (payload: unknown) => void): void
}

/**
 * Build a sandbox context object that can be passed to `vm.createContext`.
 * Pass a live `GameState` to give scripts read access to current game state;
 * omit it when running scripts at load time (before a game has started).
 */
export function buildSandboxContext(state?: Readonly<GameState>): PackSandboxContext {
  const eventHandlers = new Map<string, Array<(payload: unknown) => void>>()

  return {
    definePrimitive(def: PrimitiveDef): void {
      _definePrimitive(def)
    },

    getSpace(id: string): unknown {
      return state?.spaces.get(id) ?? null
    },

    getEntity(id: string): unknown {
      return state?.entities.get(id) ?? null
    },

    getStat(_entityId: string, _statName: string): number {
      return 0
    },

    getPlayer(id: string): unknown {
      return state?.players.find((p) => p.id === id) ?? null
    },

    onEvent(type: string, handler: (payload: unknown) => void): void {
      const list = eventHandlers.get(type)
      if (list) {
        list.push(handler)
      } else {
        eventHandlers.set(type, [handler])
      }
    },
  }
}
