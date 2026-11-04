import type { GameDefinition, GameState, PlayerView, SpaceView } from '../types/state.js'
import { statValue } from '../interpreter/eval.js'
import { computeStat } from '../stats.js'
import { EventLog } from '../events/log.js'
import { SeededRng } from '../rng.js'

/**
 * Builds a per-player redacted view from space visibility declarations.
 * - 'public'  → all players see full props
 * - 'owner'   → space owner sees full props; others see count + type only
 * - 'hidden'  → everyone sees count + type only
 */
export function buildPlayerView(
  state: GameState,
  def: GameDefinition,
  playerId: string,
  /** `revealAll` skips redaction. Only a pack's `bot.view.reveal_hidden` opt-in uses it (D20). */
  opts: { revealAll?: boolean } = {},
): PlayerView {
  const spaces: Record<string, SpaceView> = {}
  // Derived stats (expression bases) are evaluated read-only against this state.
  const statEnv = {
    state,
    definition: def,
    actor: playerId,
    bindings: {},
    log: new EventLog(state),
    rng: new SeededRng(state.seed),
    recorded: [] as unknown[],
    askIndex: { n: 0 },
  }

  for (const [id, spaceState] of state.spaces) {
    const spaceDef = def.spaceDefinitions.find((s) => s.id === id)
    const visibility = spaceDef?.visibility ?? 'public'
    const hidden =
      opts.revealAll !== true &&
      (visibility === 'hidden' ||
        (visibility === 'owner' && spaceDef?.owner !== playerId))

    spaces[id] = {
      id,
      count: spaceState.entities.length,
      entities: spaceState.entities.map((eid) => {
        const entity = state.entities.get(eid)
        if (!entity) {
          return { id: eid, revealed: false, props: {}, type: 'unknown' }
        }
        return {
          id: eid,
          revealed: !hidden,
          props: hidden ? {} : { ...entity.props },
          type: entity.type,
        }
      }),
    }
  }

  return {
    forPlayer: playerId,
    players: state.players.map((p) => ({
      id: p.id,
      name: p.name,
      stats: Object.fromEntries(
        def.statDefinitions.map((stat) => [stat.id, viewStat(statEnv, p.id, stat.id)]),
      ),
    })),
    spaces,
    openWindows: state.openWindows.map((w) => w.windowId),
    pendingDecision:
      state.pendingDecision?.player === playerId ? state.pendingDecision : null,
    flowState: state.flowState,
    ended: state.ended,
    winner: state.winner,
  }
}

/** A view must never crash: a derived stat that cannot evaluate shows its plain value. */
function viewStat(env: Parameters<typeof statValue>[0], target: string, statId: string): number {
  try {
    return statValue(env, target, statId)
  } catch {
    return computeStat(env.state, target, statId)
  }
}
