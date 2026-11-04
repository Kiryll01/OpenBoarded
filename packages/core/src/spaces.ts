/**
 * Space instances.
 *
 * `game.yaml` declares a space once. A space declared `per: player` exists once
 * per seat and its runtime id is `<name>:<playerId>` (`hand:ada`, the shape
 * `give` / `deal` / `draw` move cards into). Any other declared space may also
 * be used as a family of piles by appending an arbitrary key (`supply:<card>`):
 * the key is then just part of the name and the instances share the family's
 * declaration (type, visibility, capacity) but have no owner.
 *
 * Pure helpers, no engine state: shared by the deck primitives, `zone`,
 * capacity checks and the per-player view.
 */

import type { Space } from './types/concepts.js'
import type { GameState } from './types/state.js'

export interface ResolvedSpace {
  /** The declaration this id belongs to. */
  def: Space
  /** Seat that owns this instance (`per: player` families, or the declared owner), else null. */
  owner: string | null
  /** The part after the first `:`, or null for the bare declared id. */
  key: string | null
}

/** Runtime id of a space instance: `zoneId('hand', 'ada')` is `hand:ada`. */
export function zoneId(name: string, key: string): string {
  return `${name}:${key}`
}

/**
 * Find the declaration for a runtime space id. An exact match wins (so spaces
 * declared with a colon in their id keep working); otherwise the part before
 * the first `:` names the family.
 */
export function resolveSpace(defs: readonly Space[], id: string): ResolvedSpace | undefined {
  const exact = defs.find((s) => s.id === id)
  if (exact) return { def: exact, owner: exact.owner, key: null }
  const cut = id.indexOf(':')
  if (cut <= 0) return undefined
  const family = defs.find((s) => s.id === id.slice(0, cut))
  if (!family) return undefined
  const key = id.slice(cut + 1)
  return { def: family, owner: family.per === 'player' ? key : null, key }
}

/**
 * Where a deck refills from when it runs dry, as a runtime id. A per-player
 * deck refills from the same seat's pile (`deck:ada` from `discard:ada`).
 */
export function refillSource(defs: readonly Space[], id: string): string | null {
  const found = resolveSpace(defs, id)
  const from = found?.def.refillFrom
  if (!from) return null
  return found.key !== null && found.def.per === 'player' ? zoneId(from, found.key) : from
}

/**
 * Owner a card takes on when it enters `id`: the seat for a per-player
 * instance, null for a shared space, undefined when `id` is not declared
 * (callers then leave the card's owner untouched).
 */
export function ownerOfSpace(defs: readonly Space[], id: string): string | null | undefined {
  const found = resolveSpace(defs, id)
  return found ? found.owner : undefined
}

/** True when `spaceId` can take one more entity (declared `capacity` not reached). */
export function spaceHasRoom(defs: readonly Space[], state: Pick<GameState, 'spaces'>, spaceId: string): boolean {
  const capacity = resolveSpace(defs, spaceId)?.def.capacity
  if (capacity === undefined || capacity === 'unlimited') return true
  return (state.spaces.get(spaceId)?.entities.length ?? 0) < capacity
}
