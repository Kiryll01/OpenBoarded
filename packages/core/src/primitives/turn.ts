/**
 * Programmatic helpers for turn-order mutations (BOO-155).
 * These directly mutate FlowState for use in tests and pack helpers.
 * YAML effects should use the registered primitives (skip, reverse, last_round).
 */

import type { FlowState } from '../types/state.js'

/** Add n pending skips to the next advanceTurn call (default 1). */
export function skip(flowState: FlowState, n = 1): void {
  flowState.skips += Math.max(0, Math.floor(n))
}

/** Flip the turn direction between +1 (clockwise) and -1 (counter-clockwise). */
export function reverse(flowState: FlowState): void {
  flowState.direction = flowState.direction === -1 ? 1 : -1
}

/** Start the last-round countdown: end the game after n more advanceTurn calls. */
export function lastRound(flowState: FlowState, n: number): void {
  flowState.remainingTurns = Math.max(0, Math.floor(n))
}
