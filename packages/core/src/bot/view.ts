/**
 * Optional richer bot view (D20).
 *
 * By default a bot sees exactly its player's redacted `PlayerView`, plus the
 * legal-action list. A pack may widen that in `game.yaml`:
 *
 *   bot:
 *     view:
 *       fields:                     # extra values, evaluated per bot seat
 *         my_gold: getStat(current_player, gold)
 *       reveal_hidden: true         # opt in to seeing hidden spaces
 *
 * Nothing hidden is added unless the pack opts in.
 */

import { evalEffect } from '../interpreter/eval.js'
import { EventLog } from '../events/log.js'
import { SeededRng } from '../rng.js'
import { cloneState } from '../state/clone.js'
import { buildPlayerView } from '../play/view.js'
import type { DecisionOption, DecisionRequest } from '../types/decisions.js'
import type { GameDefinition, GameState, PlayerView } from '../types/state.js'

export interface BotView extends PlayerView {
  /** Enabled options of the decision this bot is answering (empty if none). */
  legalActions: DecisionOption[]
  /** Pack-declared extra fields (`bot.view.fields`). Empty when none. */
  info: Record<string, unknown>
}

export interface BotViewEnv {
  state: GameState
  definition: GameDefinition
  bindings?: Record<string, unknown>
}

/**
 * Build a bot's view of the game. `request` is the decision the bot is about
 * to answer (flow-level option decisions live outside engine state, so the
 * caller passes it in).
 */
export function buildBotView(
  env: BotViewEnv,
  playerId: string,
  request: DecisionRequest | null = null,
): BotView {
  const spec = env.definition.botInfo
  const base = buildPlayerView(env.state, env.definition, playerId, {
    revealAll: spec?.revealHidden === true,
  })
  const mine = request && request.player === playerId ? request : null
  return {
    ...base,
    pendingDecision: mine ?? base.pendingDecision,
    legalActions: (mine?.options ?? []).filter((o) => !o.disabled),
    info: evalFields(env, playerId),
  }
}

function evalFields(env: BotViewEnv, playerId: string): Record<string, unknown> {
  const fields = env.definition.botInfo?.fields
  if (!fields) return {}
  const names = Object.keys(fields)
  if (names.length === 0) return {}
  // Evaluate on a throwaway copy: a field expression can never change the game.
  const state = cloneState(env.state)
  const out: Record<string, unknown> = {}
  for (const name of names) {
    try {
      out[name] = evalEffect(fields[name]!, {
        state,
        definition: env.definition,
        actor: playerId,
        bindings: { ...(env.bindings ?? {}), current_player: playerId },
        log: new EventLog(state),
        rng: new SeededRng(state.seed),
        recorded: [],
        askIndex: { n: 0 },
      })
    } catch {
      out[name] = null
    }
  }
  return out
}
