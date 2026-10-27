import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DungeonGame } from './game.js'
import type { GameOptions } from './types.js'

export function packRoot(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
}

export function createGame(opts: GameOptions): DungeonGame {
  return new DungeonGame({
    ...opts,
    gameDir: opts.gameDir ?? packRoot(),
  })
}
