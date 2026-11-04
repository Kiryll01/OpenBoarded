/**
 * Pack constants — the `constants:` section of game.yaml.
 *
 * Rule numbers, label tables, thresholds and display strings that belong to
 * a game's content live in YAML, not in pack scripts. The section is an
 * arbitrary (nested) mapping kept verbatim on `GameDefinition.constants`;
 * scripts read it with `constantAt`, YAML expressions with `constants.a.b`.
 */

import type { GameDefinition } from './types/state.js'
import type { LoadDiagnostic } from './types/diagnostics.js'

export class ConstantError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ConstantError'
  }
}

/** Parse the raw `constants:` value (must be a mapping if present). */
export function parseConstants(
  raw: unknown,
  file: string,
  diagnostics: LoadDiagnostic[],
): Record<string, unknown> | undefined {
  if (raw === undefined || raw === null) return undefined
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    diagnostics.push({ severity: 'error', file, message: 'constants must be a mapping' })
    return undefined
  }
  return raw as Record<string, unknown>
}

/**
 * Read a dotted path (`"board.width"`) from a definition's constants.
 * Throws ConstantError when the path is absent: a rule number missing from
 * the YAML is a content bug, never silently defaulted in code.
 */
export function constantAt<T = unknown>(
  definition: Pick<GameDefinition, 'constants'>,
  dotted: string,
): T {
  let cur: unknown = definition.constants
  for (const key of dotted.split('.')) {
    if (cur === null || typeof cur !== 'object' || !(key in (cur as Record<string, unknown>))) {
      throw new ConstantError(`constants.${dotted} is not defined in game.yaml`)
    }
    cur = (cur as Record<string, unknown>)[key]
  }
  return cur as T
}
