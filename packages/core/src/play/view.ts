import type { GameDefinition, GameState, PlayerView, SpaceView } from '../types/state.js'
import { computeStat } from '../stats.js'
import { resolveSpace } from '../spaces.js'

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

  for (const [id, spaceState] of state.spaces) {
    // `hand:ada` is Ada's instance of the per-player `hand` space.
    const found = resolveSpace(def.spaceDefinitions, id)
    const visibility = found?.def.visibility ?? 'public'
    const hidden =
      opts.revealAll !== true &&
      (visibility === 'hidden' ||
        (visibility === 'owner' && found?.owner !== playerId))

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
        def.statDefinitions.map((stat) => [stat.id, computeStat(state, p.id, stat.id)]),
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
