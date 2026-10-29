/**
 * Tic-tac-toe shim — registers pack-specific primitives and adapts the
 * flow interpreter's output to the CLI / test surface (TicView, botDecide).
 * All game rules live in game.yaml; this file contains no rule logic.
 */

import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  FlowGame,
  definePrimitive,
  getPrimitive,
  lineWinner,
  loadFlowGameYamlText,
  winningLines,
  type DecisionRequest,
  type DriveResult,
  type Playable,
  type Seat,
  type Winner,
} from '@boardsmith/core'

const LINES = winningLines(3, 3, 3)
const MARKS = ['X', 'O'] as const

// ---------------------------------------------------------------------------
// Shared board state — single active game; reset by each createGame() call.
// ---------------------------------------------------------------------------

const tttState = {
  board: Array<string | null>(9).fill(null),
  markOf: {} as Record<string, string>,
}

function registerPrimitives(): void {
  if (!getPrimitive('ttt_legal_cells')) {
    definePrimitive({
      name: 'ttt_legal_cells',
      params: {},
      returns: { kind: 'list', of: { kind: 'number' } },
      run() {
        return tttState.board.map((c, i) => (c === null ? i : -1)).filter((i) => i >= 0)
      },
    })
  }

  if (!getPrimitive('ttt_place_mark')) {
    definePrimitive({
      name: 'ttt_place_mark',
      params: { cell: { type: { kind: 'number' } } },
      returns: { kind: 'number' },
      run(ctx, args) {
        const i = Number(args['cell'])
        const mark = tttState.markOf[ctx.actor] ?? ctx.actor
        tttState.board[i] = mark
        return i
      },
    })
  }

  if (!getPrimitive('ttt_resolve')) {
    definePrimitive({
      name: 'ttt_resolve',
      params: {},
      returns: { kind: 'any' },
      run(ctx) {
        const won = lineWinner(tttState.board, LINES)
        if (won) {
          const winner =
            Object.entries(tttState.markOf).find(([, m]) => m === won)?.[0] ?? ctx.actor
          ctx.emit({ type: 'game_ended', payload: { winner } })
          return winner
        }
        if (tttState.board.every((c) => c !== null)) {
          ctx.emit({ type: 'game_ended', payload: { winner: null } })
          return null
        }
        return false
      },
    })
  }
}

// ---------------------------------------------------------------------------
// TicView — the player-facing state snapshot
// ---------------------------------------------------------------------------

export interface TicView {
  forPlayer: string
  selfMark: string
  board: Array<string | null>
  current: string
  ended: boolean
  winner: Winner | null
  log: string[]
}

// ---------------------------------------------------------------------------
// TicTacToeGame — thin Playable wrapper around FlowGame
// ---------------------------------------------------------------------------

export class TicTacToeGame implements Playable<TicView> {
  private readonly inner: FlowGame
  private readonly markOf: Map<string, string>
  readonly players: Seat[]

  constructor(opts: { seed: string; players: Seat[] }) {
    this.players = opts.players.slice(0, 2)
    this.markOf = new Map(this.players.map((p, i) => [p.id, MARKS[i]!]))

    // Reset shared state for this game instance.
    tttState.board = Array(9).fill(null)
    tttState.markOf = Object.fromEntries(this.markOf)

    registerPrimitives()

    const dir = path.dirname(fileURLToPath(import.meta.url))
    const yamlText = readFileSync(path.join(dir, '../game.yaml'), 'utf-8')
    const { definition } = loadFlowGameYamlText(yamlText, 'game.yaml')
    this.inner = new FlowGame({ definition, seed: opts.seed, players: this.players })
  }

  /** Session state used by the play CLI. */
  get state() {
    return {
      players: this.players,
      winner: this.inner.engineRef.getState().winner,
      ended: this.inner.engineRef.getState().ended,
      log: this.inner.log,
    }
  }

  get log(): string[] {
    return this.inner.log
  }

  start(): DriveResult {
    return this.inner.start()
  }

  submit(answer: unknown): DriveResult {
    return this.inner.submit(answer)
  }

  view(playerId: string): TicView {
    const engineState = this.inner.engineRef.getState()
    return {
      forPlayer: playerId,
      selfMark: this.markOf.get(playerId) ?? 'X',
      board: [...tttState.board],
      current: this.inner.flowState.activePlayer,
      ended: engineState.ended,
      winner: engineState.winner,
      log: this.inner.log.slice(-8),
    }
  }
}

// ---------------------------------------------------------------------------
// Public API expected by the play CLI and tests
// ---------------------------------------------------------------------------

export function createGame(opts: {
  seed: string
  players: Seat[]
  gameDir?: string
  winLevel?: number
}): TicTacToeGame {
  return new TicTacToeGame(opts)
}

export function renderView(view: TicView): string {
  const rows = [0, 1, 2].map((y) =>
    [0, 1, 2].map((x) => view.board[y * 3 + x] ?? '.').join(' '),
  )
  return `TIC-TAC-TOE\n  ${rows.join('\n  ')}\n${view.log.join('\n')}`
}

export function botDecide(view: TicView, request: DecisionRequest): number {
  const empties = (request.options ?? [])
    .filter((o) => !o.disabled)
    .map((o) => Number(o.value))
  const mark = view.selfMark
  const other = mark === 'X' ? 'O' : 'X'
  const tryWin = (who: string): number | undefined => {
    for (const i of empties) {
      const next = [...view.board]
      next[i] = who
      if (lineWinner(next, LINES) === who) return i
    }
    return undefined
  }
  return tryWin(mark) ?? tryWin(other) ?? empties[0]!
}
