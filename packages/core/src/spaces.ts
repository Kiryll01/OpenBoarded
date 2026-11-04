/**
 * Space addressing helpers.
 *
 * A space declared `per: player` exists once per seat. The runtime id of a
 * seat's copy is `<space>:<seatId>` (`hand:alice`). These helpers resolve such
 * an id back to its declaration so visibility, owner and capacity apply to
 * every seat's copy exactly as declared once in game.yaml.
 */

import type { Space } from './types/concepts.js'
import type { GameDefinition, GameState } from './types/state.js'

export interface ResolvedSpace {
  def: Space
  /** Seat that owns this space (per-player copies), else the declared owner. */
  owner: string | null
}

/** Runtime id of `seatId`'s copy of the per-player space `space`. */
export function seatSpaceId(space: string, seatId: string): string {
  return `${space}:${seatId}`
}

/** Find the declaration behind a runtime space id (exact id first, then per-player). */
export function resolveSpace(
  definition: Pick<GameDefinition, 'spaceDefinitions'>,
  id: string,
): ResolvedSpace | undefined {
  const exact = definition.spaceDefinitions.find((s) => s.id === id)
  if (exact) return { def: exact, owner: exact.owner }
  const at = id.indexOf(':')
  if (at <= 0) return undefined
  const base = definition.spaceDefinitions.find((s) => s.id === id.slice(0, at))
  if (base?.per === 'player') return { def: base, owner: id.slice(at + 1) }
  return undefined
}

/** True when `spaceId` can take one more entity (declared `capacity` not reached). */
export function spaceHasRoom(
  definition: Pick<GameDefinition, 'spaceDefinitions'>,
  state: Pick<GameState, 'spaces'>,
  spaceId: string,
): boolean {
  const capacity = resolveSpace(definition, spaceId)?.def.capacity
  if (capacity === undefined || capacity === 'unlimited') return true
  return (state.spaces.get(spaceId)?.entities.length ?? 0) < capacity
}
