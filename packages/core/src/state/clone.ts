import type { GameState } from '../types/state.js'
import type { DecisionRequest } from '../types/decisions.js'

/**
 * Deep clone of GameState for effect-replay snapshots (DECISIONS.md D7).
 * Maps and nested objects are copied; the clone does not share mutable refs.
 */
export function cloneState(state: GameState): GameState {
  return {
    gameId: state.gameId,
    definitionId: state.definitionId,
    seed: state.seed,
    players: state.players.map((p) => ({ ...p })),
    entities: new Map(
      [...state.entities].map(([id, entity]) => [
        id,
        {
          ...entity,
          tags: [...entity.tags],
          props: { ...entity.props },
        },
      ]),
    ),
    spaces: new Map(
      [...state.spaces].map(([id, space]) => [
        id,
        { id: space.id, entities: [...space.entities] },
      ]),
    ),
    modifiers: state.modifiers.map((m) => ({ ...m, scope: { ...m.scope } })),
    ruleOverrides: state.ruleOverrides.map((r) => ({ ...r })),
    flowState: {
      phase: state.flowState.phase,
      round: state.flowState.round,
      turn: state.flowState.turn,
      activePlayer: state.flowState.activePlayer,
      stepIndex: state.flowState.stepIndex,
      direction: state.flowState.direction,
      skips: state.flowState.skips,
      ...(state.flowState.remainingTurns !== undefined
        ? { remainingTurns: state.flowState.remainingTurns }
        : {}),
      ...(state.flowState.stepRepeat !== undefined
        ? { stepRepeat: state.flowState.stepRepeat }
        : {}),
      subflow: state.flowState.subflow === null
        ? null
        : {
            id: state.flowState.subflow.id,
            args: { ...state.flowState.subflow.args },
            stepIndex: state.flowState.subflow.stepIndex,
            resumeStepIndex: state.flowState.subflow.resumeStepIndex,
          },
    },
    openWindows: state.openWindows.map((w) => ({
      ...w,
      passedPlayers: [...w.passedPlayers],
      eligible: [...w.eligible],
    })),
    activeDeals: state.activeDeals.map((d) => ({ ...d })),
    log: [...state.log],
    decisionLog: [...state.decisionLog],
    pendingDecision: clonePending(state.pendingDecision),
    ended: state.ended,
    winner: state.winner,
  }
}

function clonePending(pending: DecisionRequest | null): DecisionRequest | null {
  if (pending === null) return null
  const copy: DecisionRequest = {
    type: pending.type,
    id: pending.id,
    player: pending.player,
    kind: pending.kind,
    prompt: pending.prompt,
  }
  if (pending.options) {
    copy.options = pending.options.map((o) => ({ ...o }))
  }
  if (pending.from !== undefined) copy.from = pending.from
  if (pending.filter !== undefined) copy.filter = pending.filter
  if (pending.min !== undefined) copy.min = pending.min
  if (pending.max !== undefined) copy.max = pending.max
  if (pending.range) copy.range = { ...pending.range }
  return copy
}
