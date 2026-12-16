/**
 * Node-only loaders that read from disk (BOO-336). The text loaders they wrap
 * (`loadGameYamlText`, `parseYamlTable`) are in the browser entry too.
 */

import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { loadGameYamlText, type LoadResult } from '../loader.js'
import { parseYamlTable, TableLoadError, type LoadTableOptions, type TableSchema } from '../table/load.js'
import type { EntityTemplate } from '../types/state.js'
import { nodeFiles } from './files.js'

/**
 * Load and validate a game from a directory path.
 *
 * Expects the directory to contain at least a `game.yaml` file.
 * Fills spaces, stats, rules, entity types/templates, setup, and end AST.
 */
export async function loadGameYaml(gameDir: string): Promise<LoadResult> {
  const file = path.join(gameDir, 'game.yaml')
  const text = await readFile(file, 'utf8')
  return loadGameYamlText(text, file, { gameDir, files: nodeFiles })
}

/** Sync variant for pack scripts that construct games in constructors. */
export function loadGameYamlSync(gameDir: string): LoadResult {
  const file = path.join(gameDir, 'game.yaml')
  const text = readFileSync(file, 'utf8')
  return loadGameYamlText(text, file, { gameDir, files: nodeFiles })
}

/**
 * Load a YAML list file into entity templates.
 */
export function loadYamlTable(
  file: string,
  schema: TableSchema,
  options: LoadTableOptions = {},
): EntityTemplate[] {
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    throw new TableLoadError(`Cannot read table ${file}: ${message}`)
  }
  return parseYamlTable(text, schema, { ...options, at: options.at ?? file })
}
