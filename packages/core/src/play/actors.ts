/**
 * Deciders and the capabilities a game can offer beyond `Playable`.
 *
 * `Playable` stays minimal (start / submit / view). A game that ships its own
 * bot, or that runs a non-seated storyteller, says so through the small
 * interfaces below; hosts probe them with the guards instead of widening
 * `Playable` for every implementer.
 */

import type { DecisionRequest } from '../types/decisions.js'
import type { GameState } from '../types/state.js'
import type { Seat, SessionState } from './generator.js'
import { BotController, type Controller } from './session.js'
import { weightedBot } from '../bot/weighted.js'

/** Anything that answers a decision synchronously. */
export interface Decider<TView = unknown, TValue = unknown> {
  decide(view: TView, request: DecisionRequest): TValue
}

/** A decider that plays a seat. Sees that seat's (redacted) view. */
export interface Bot<TView = unknown> extends Decider<TView, unknown> {
  /** Ask the game for its richer bot view (`botView`) instead of the plain player view. */
  readonly richView?: boolean
}

/**
 * The brain of a non-seated storyteller / npc. Runs inside the engine, so it
 * sees the full game state (never a player view) and must answer synchronously.
 * Replaces the YAML `policy:` when given.
 */
export type StorytellerBrain = Decider<GameState, unknown>

/** Session info hosts read before and after play. */
export interface Seated {
  readonly players: Seat[]
  readonly state: SessionState | { players: Seat[]; winner: unknown; ended: boolean }
}

/** The game brings its own bot for the seats not played by a human. */
export interface HasBot<TView = unknown> {
  readonly bot?: Bot<TView>
}

/** The game runs a non-seated actor; hosts may show who acts. */
export interface HasStoryteller {
  readonly storytellerInfo: { id: string; name: string } | null
}

export function hasBot(game: unknown): game is HasBot & { bot: Bot } {
  return typeof game === 'object' && game !== null && typeof (game as HasBot).bot?.decide === 'function'
}

export function hasStoryteller(game: unknown): game is HasStoryteller {
  return typeof game === 'object' && game !== null && 'storytellerInfo' in game
}

/**
 * The bot a host should use for `game`: the game's own, else `fallback`
 * (a pack's legacy `botDecide` export), else a hint-weighted default.
 */
export function botFor(
  game: unknown,
  fallback?: (view: unknown, request: DecisionRequest) => unknown,
  seed = 'bot',
): Bot {
  if (hasBot(game)) return game.bot
  return { decide: fallback ?? weightedBot({ seed }) }
}

/** A `Controller` that plays with `bot` (richView follows the bot). */
export function controllerFor(bot: Bot): Controller {
  return new BotController(bot)
}
