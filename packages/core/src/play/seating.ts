import type { GameState } from '../types/state.js'

/**
 * Returns the id of the sole remaining active player, or null if more than
 * one active player remains (or none). Game designers use this in their
 * endCondition to trigger last-player-standing elimination wins.
 */
export function lastAlive(state: GameState): string | null {
  const active = state.players.filter((p) => p.status === 'active')
  if (active.length === 1) return active[0]!.id
  return null
}
