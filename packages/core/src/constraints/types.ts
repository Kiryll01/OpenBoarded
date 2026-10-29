/**
 * Constraint shapes (BOO-159).
 *
 * Action-level: must_play, source_gated (plus Action.when for location gates).
 * Game-level: deny a named operation when an expression is truthy.
 */

import type { Expression } from '../types/concepts.js'

export type ActionConstraint =
  | MustPlayConstraint
  | SourceGatedConstraint

export interface MustPlayConstraint {
  type: 'must_play'
  when: Expression
  message?: string
}

export interface SourceGatedConstraint {
  type: 'source_gated'
  source: string
  message?: string
}

export interface DenyConstraint {
  type: 'deny'
  target: string
  when: Expression
  message?: string
}

export type GameConstraint = DenyConstraint
