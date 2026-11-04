/**
 * Which actions are legal candidates inside a window: those whose `timing`
 * equals the window's name. `always` actions (ordinary turn options) never
 * appear in a window. `pass` is reserved — it is always available and offered
 * by the interpreter itself.
 */

import type { Action } from '../types/concepts.js'

export const PASS_ACTION_ID = 'pass'

/** An action that is only playable inside a named window. */
export function isWindowTimed(action: Action): boolean {
  return action.timing !== 'always' && action.timing !== ''
}

/** Actions from `pool` playable in window `windowName` (deduped by id). */
export function windowActions(pool: Action[], windowName: string): Action[] {
  const seen = new Set<string>()
  const out: Action[] = []
  for (const a of pool) {
    if (a.timing !== windowName) continue
    if (a.id === PASS_ACTION_ID) continue
    if (seen.has(a.id)) continue
    seen.add(a.id)
    out.push(a)
  }
  return out
}
