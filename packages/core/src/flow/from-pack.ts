/**
 * Build a FlowGame straight from a pack folder: read `<gameDir>/game.yaml`
 * (cards/ tables resolve relative to it) and hand the definition to the
 * flow interpreter. Packs whose rules are all YAML need nothing else.
 * Node-only (reads from disk); not part of the browser entry (BOO-336).
 */

import { readFileSync } from 'node:fs'
import path from 'node:path'
import type { GameDefinition } from '../types/state.js'
import type { Seat } from '../play/generator.js'
import { FlowGame, type FlowGameOptions } from './game.js'
import { loadGameYamlText } from './load.js'
import { nodeFiles } from '../node/files.js'

/** Parse `<gameDir>/game.yaml` (plus the tables it references) into a GameDefinition. */
export function loadPackDefinition(gameDir: string): GameDefinition {
  const file = path.join(gameDir, 'game.yaml')
  return loadGameYamlText(readFileSync(file, 'utf8'), file, { gameDir, files: nodeFiles }).definition
}

export interface CreateGameFromPackOptions extends Omit<FlowGameOptions, 'definition'> {
  /** Pack folder holding game.yaml (the CLI passes `pack.dir`). */
  gameDir: string
  /** Ignored; accepted so the CLI's `createGame` options can be passed through unchanged. */
  winLevel?: number
}

/** Load the pack's game.yaml and start a FlowGame for the first `players.max` seats. */
export function createGameFromPack(opts: CreateGameFromPackOptions): FlowGame {
  const { gameDir, winLevel: _winLevel, players, ...rest } = opts
  const definition = loadPackDefinition(gameDir)
  const seats: Seat[] = players.slice(0, definition.players.max)
  return new FlowGame({ ...rest, definition, players: seats })
}
