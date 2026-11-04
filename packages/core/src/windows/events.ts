/**
 * Event strategies for the window stack. Wired through `events/apply.ts`.
 * State only changes through these (D8).
 */

import type { WindowClose } from '../types/concepts.js'
import type { EventPayload } from '../types/events.js'
import type { GameState } from '../types/state.js'
import { popWindow, pushWindow, recordAction, recordPass, topWindow } from './stack.js'

export function applyWindowOpened(state: GameState, payload: EventPayload): void {
  const name = String(payload['name'] ?? '')
  const eligible = Array.isArray(payload['eligible'])
    ? (payload['eligible'] as unknown[]).map(String)
    : state.players.filter((p) => p.status === 'active').map((p) => p.id)
  pushWindow(state, {
    name,
    eligible,
    closesWhen: (payload['closesWhen'] as WindowClose | undefined) ?? 'all_pass',
    ...(typeof payload['priority'] === 'string' ? { priority: payload['priority'] } : {}),
  })
}

export function applyWindowClosed(state: GameState, payload: EventPayload): void {
  const name = typeof payload['name'] === 'string' ? payload['name'] : undefined
  popWindow(state, name)
}

export function applyWindowPassed(state: GameState, payload: EventPayload): void {
  const top = topWindow(state)
  if (!top) throw new Error('window_passed with no open window')
  recordPass(top, String(payload['seat'] ?? ''))
}

export function applyWindowActed(state: GameState, payload: EventPayload): void {
  const top = topWindow(state)
  if (!top) throw new Error('window_acted with no open window')
  recordAction(top, String(payload['seat'] ?? ''))
}
