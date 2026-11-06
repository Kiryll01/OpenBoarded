/**
 * Load game.yaml and always attach parsed `flow` / `subflows`.
 * Wraps the base loader so packs get a flow AST even if the base path
 * only filled spaces/stats/entities.
 */

import { parse as parseYaml } from 'yaml'
import {
  loadGameYamlText as baseLoadGameYamlText,
  type LoadGameOptions,
  type LoadResult,
} from '../loader.js'
import type { LoadDiagnostic } from '../types/diagnostics.js'
import { parseFlowSection, parseSubflowsSection } from './parse.js'
import { parseWindowsSection } from '../windows/parse.js'

export type { LoadGameOptions, LoadResult }

export function loadGameYamlText(
  text: string,
  file = '<yaml>',
  options: LoadGameOptions = {},
): LoadResult {
  const result = baseLoadGameYamlText(text, file, options)
  return attachFlow(result, text, file)
}

/** Merge flow/subflows from the same YAML text into an already-loaded result. */
export function attachFlow(result: LoadResult, text: string, file = '<yaml>'): LoadResult {
  let raw: unknown
  try {
    raw = parseYaml(text)
  } catch {
    return result
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return result
  const doc = raw as Record<string, unknown>
  const diagnostics: LoadDiagnostic[] = []
  const packFunctions = result.definition.packFunctions
  const flow = parseFlowSection(doc['flow'], file, diagnostics, packFunctions)
  const subflows = parseSubflowsSection(doc['subflows'], file, diagnostics, packFunctions)
  result.definition.flow = flow
  result.definition.subflows = subflows
  result.definition.windowDefinitions = parseWindowsSection(doc['windows'], file, diagnostics)
  const warnings = [
    ...result.warnings,
    ...diagnostics.filter((d) => d.severity === 'warning'),
  ]
  const errors = diagnostics.filter((d) => d.severity === 'error')
  if (errors.length > 0) {
    const err = new Error(errors.map((e) => e.message).join('\n')) as Error & {
      errors: LoadDiagnostic[]
    }
    err.errors = errors
    throw err
  }
  return { definition: result.definition, warnings }
}
