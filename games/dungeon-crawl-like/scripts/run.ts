import type { DecisionRequest } from '@boardsmith/core'
import {
  BotController as GenericBot,
  drive,
  driveSync,
  driveUntil,
  type Controller as GenericController,
} from '@boardsmith/core'
import { botDecide } from './bots.js'
import { DungeonGame } from './game.js'
import type { ActionValue, DungeonView, GameOptions } from './types.js'

export type Controller = GenericController<DungeonView, ActionValue>

export class BotController extends GenericBot<DungeonView, ActionValue> {
  constructor() {
    super(botDecide)
  }
}

export function botGame(opts: Partial<GameOptions> & { seed: string }): DungeonGame {
  return new DungeonGame({
    seed: opts.seed,
    winLevel: opts.winLevel ?? 10,
    players: opts.players ?? [
      { id: 'you', name: 'You', kind: 'bot' },
      { id: 'scrap', name: 'Scrap', kind: 'bot' },
      { id: 'nib', name: 'Nib', kind: 'bot' },
    ],
    ...(opts.gameDir ? { gameDir: opts.gameDir } : {}),
    ...(opts.catalog ? { catalog: opts.catalog } : {}),
    ...(opts.doorDeckTop ? { doorDeckTop: opts.doorDeckTop } : {}),
    ...(opts.treasureDeckTop ? { treasureDeckTop: opts.treasureDeckTop } : {}),
    ...(opts.startingHands ? { startingHands: opts.startingHands } : {}),
    ...(opts.maxTurns ? { maxTurns: opts.maxTurns } : {}),
    ...(opts.fleeTarget ? { fleeTarget: opts.fleeTarget } : {}),
  })
}

export function allBots(game: DungeonGame): Record<string, Controller> {
  const out: Record<string, Controller> = {}
  for (const p of game.state.players) out[p.id] = new BotController()
  return out
}

export { drive, driveSync, driveUntil }
export type { DecisionRequest }
