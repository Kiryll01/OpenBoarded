/**
 * Opt-in replay-based undo (DECISIONS.md D18).
 *
 * Actions that declare `undoable: true` in YAML can be reverted. The engine
 * takes a pre-action snapshot when the caller marks the effect as undoable.
 * Undoing restores that snapshot without serializing an interpreter stack.
 */

import type { Action } from '../types/concepts.js'
import type { Engine, EngineResult } from '../engine.js'

/** Returns true if the action has opted into undo. */
export function isUndoable(action: Action): boolean {
  return action.undoable === true
}

/**
 * Revert the last undoable action on `engine`.
 *
 * The engine must have been told to prepare a checkpoint before the action's
 * effect ran (via `engine.markNextEffectUndoable()`). Throws if no such
 * checkpoint exists — i.e. the last action was not marked undoable.
 */
export function undoLastAction(engine: Engine): EngineResult {
  return engine.undoLastAction()
}
