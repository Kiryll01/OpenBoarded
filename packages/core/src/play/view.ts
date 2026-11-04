import type { GameDefinition, GameState, PlayerView, RevealedView, SpaceView } from '../types/state.js'
import { computeStat } from '../stats.js'
import { resolveSpaceDef } from '../primitives/seat-spaces.js'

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
    // `hand:you` resolves to the per-player `hand` declaration owned by `you`.
    const resolved = resolveSpaceDef(def.spaceDefinitions, id)
    const visibility = resolved?.def.visibility ?? 'public'
    const hidden =
      opts.revealAll !== true &&
      (visibility === 'hidden' ||
        (visibility === 'owner' && resolved?.owner !== playerId))

    spaces[id] = {
      id,
      count: spaceState.entities.length,
      entities: spaceState.entities.map((eid) => {
        const entity = state.entities.get(eid)
        if (!entity) {
          return { id: eid, revealed: false, props: {}, type: 'unknown', owner: null }
        }
        return {
          id: eid,
          revealed: !hidden,
          props: hidden ? {} : { ...entity.props },
          type: entity.type,
          owner: entity.owner,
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
    revealed: revealedTo(state, playerId),
    openWindows: state.openWindows.map((w) => w.windowId),
    pendingDecision:
      state.pendingDecision?.player === playerId ? state.pendingDecision : null,
    flowState: state.flowState,
    ended: state.ended,
    winner: state.winner,
  }
}

/**
 * What this player has been shown by `reveal(..., to: seat)` (or by a public
 * `reveal(...)`): a snapshot taken at reveal time, like a card a player saw and
 * remembers. Reveals addressed to other seats are never included.
 */
function revealedTo(state: GameState, playerId: string): RevealedView[] {
  const out: RevealedView[] = []
  for (const ev of state.log) {
    if (ev.type !== 'entity_revealed') continue
    const to = ev.payload['to']
    if (typeof to === 'string' && to !== playerId) continue
    const props = ev.payload['props']
    out.push({
      entity: String(ev.payload['entity']),
      space: String(ev.payload['space']),
      type: String(ev.payload['entityType'] ?? 'unknown'),
      props: props && typeof props === 'object' ? { ...(props as Record<string, unknown>) } : {},
      turn: typeof ev.payload['turn'] === 'number' ? ev.payload['turn'] : 0,
    })
  }
  return out
}
