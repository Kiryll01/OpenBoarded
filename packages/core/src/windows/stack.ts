/**
 * Window stack (DECISIONS.md D21): an MTG-style LIFO stack of open windows.
 *
 * Pure state helpers. They are generic — no genre knowledge — and are what the
 * window event strategies call. The top frame (highest `stackIndex`) is the
 * only one players can act in; inner frames resolve before outer ones.
 *
 * Rules implemented here:
 *   - acting in a frame resets that frame's pass count;
 *   - passing records the seat (a seat is counted once per run of passes);
 *   - priority rotates to the next eligible seat after every act or pass;
 *   - the frame is complete per its `closesWhen` rule (default: all eligible
 *     seats passed in a row).
 */

import type { WindowClose } from '../types/concepts.js'
import type { ActiveWindow, GameState } from '../types/state.js'

export interface PushWindowParams {
  name: string
  /** Seats that may act/pass, in priority order (first holds priority). */
  eligible: string[]
  closesWhen?: WindowClose
  /** Overrides the starting priority seat (default: first eligible). */
  priority?: string
}

/** Push a new frame on top of the stack. */
export function pushWindow(state: GameState, params: PushWindowParams): ActiveWindow {
  const frame: ActiveWindow = {
    windowId: params.name,
    openedAt: state.log.length,
    passCount: 0,
    passedPlayers: [],
    stackIndex: state.openWindows.length,
    eligible: [...params.eligible],
    priority: params.priority ?? params.eligible[0] ?? '',
    closesWhen: params.closesWhen ?? 'all_pass',
  }
  state.openWindows.push(frame)
  return frame
}

/** Top (innermost) frame, or undefined when no window is open. */
export function topWindow(state: Pick<GameState, 'openWindows'>): ActiveWindow | undefined {
  return state.openWindows[state.openWindows.length - 1]
}

/** Pop the top frame. When `name` is given it must match the top frame. */
export function popWindow(state: GameState, name?: string): ActiveWindow | undefined {
  const top = topWindow(state)
  if (!top) return undefined
  if (name !== undefined && top.windowId !== name) {
    throw new Error(`Cannot close window "${name}": top of stack is "${top.windowId}"`)
  }
  return state.openWindows.pop()
}

/** Seat after `seat` in the frame's priority order (wraps). */
export function nextEligible(frame: ActiveWindow, seat: string): string {
  const n = frame.eligible.length
  if (n === 0) return ''
  const i = frame.eligible.indexOf(seat)
  if (i < 0) return frame.eligible[0]!
  return frame.eligible[(i + 1) % n]!
}

/** `seat` passes on `frame`. Counts the seat once; priority moves on. */
export function recordPass(frame: ActiveWindow, seat: string): void {
  if (!frame.passedPlayers.includes(seat)) {
    frame.passedPlayers.push(seat)
    frame.passCount = frame.passedPlayers.length
  }
  frame.priority = nextEligible(frame, seat)
}

/** `seat` acts in `frame`: pass count resets (D21); priority moves on. */
export function recordAction(frame: ActiveWindow, seat: string): void {
  frame.passCount = 0
  frame.passedPlayers = []
  frame.priority = nextEligible(frame, seat)
}

/** Whether the frame's close rule is satisfied. */
export function isWindowComplete(frame: ActiveWindow): boolean {
  if (frame.eligible.length === 0) return true
  const rule = frame.closesWhen
  if (rule === 'one_pass') return frame.passCount >= 1
  if (typeof rule === 'object' && rule !== null && rule.type === 'after_n') {
    return frame.passCount >= rule.n
  }
  // all_pass (default, and the fallback for unknown rules)
  return frame.eligible.every((s) => frame.passedPlayers.includes(s))
}
