/**
 * Per-player spaces (`hand: { per: player }`) exist once per seat. The
 * instance for seat `you` is named `hand:you`, the id `give`, `deal` and
 * `draw` already move cards into.
 */

import type { Space } from '../types/concepts.js'

/** Id of one seat's instance of a per-player space. */
export function seatSpaceId(space: string, player: string): string {
  return `${space}:${player}`
}

/**
 * The declaration behind a space id, and who owns that space instance.
 * `hand:you` resolves to the `hand` declaration (when it is `per: player`)
 * owned by `you`; a plain id resolves to its own declaration and owner.
 */
export function resolveSpaceDef(
  defs: readonly Space[],
  id: string,
): { def: Space; owner: string | null } | undefined {
  const exact = defs.find((s) => s.id === id)
  if (exact) return { def: exact, owner: exact.owner }
  const cut = id.indexOf(':')
  if (cut <= 0) return undefined
  const base = defs.find((s) => s.id === id.slice(0, cut))
  if (base && base.per === 'player') return { def: base, owner: id.slice(cut + 1) }
  return undefined
}
