import {
  GeneratorGame,
  drawWinner,
  lineWinner,
  option,
  playerWinner,
  winningLines,
  type DecisionRequest,
  type Seat,
  type Winner,
} from '@boardsmith/core'

const LINES = winningLines(3, 3, 3)
const MARKS = ['X', 'O'] as const

export interface TicView {
  forPlayer: string
  selfMark: string
  board: Array<string | null>
  current: string
  ended: boolean
  winner: Winner | null
  log: string[]
}

type Place = { op: 'place'; i: number }

export class TicTacToe extends GeneratorGame<TicView> {
  readonly board: Array<string | null> = Array(9).fill(null)
  current = 0
  readonly markOf = new Map<string, string>()

  constructor(opts: { seed: string; players: Seat[] }) {
    super({ seed: opts.seed, players: opts.players.slice(0, 2) })
    this.players.forEach((p, i) => this.markOf.set(p.id, MARKS[i]!))
  }

  view(playerId: string): TicView {
    return {
      forPlayer: playerId,
      selfMark: this.markOf.get(playerId) ?? 'X',
      board: [...this.board],
      current: this.players[this.current]?.id ?? '',
      ended: this.ended,
      winner: this.winner,
      log: this.log.slice(-8),
    }
  }

  protected *play(): Generator<DecisionRequest, void, unknown> {
    this.note(`${this.players[0]?.name} is X, ${this.players[1]?.name} is O.`)
    while (!this.ended) {
      const player = this.players[this.current]!
      const mark = this.markOf.get(player.id)!
      const choice = (yield* this.ask(
        player.id,
        `${player.name}: place ${mark}`,
        this.board.map((cell, i) =>
          option({ op: 'place', i } satisfies Place, `Cell ${i + 1}`, cell !== null, 'Occupied'),
        ),
      )) as Place
      this.board[choice.i] = mark
      this.note(`${player.name} places ${mark} at ${choice.i + 1}.`)
      const won = lineWinner(this.board, LINES)
      if (won) {
        this.finish(playerWinner(player.id))
        return
      }
      if (this.board.every((c) => c !== null)) {
        this.finish(drawWinner())
        return
      }
      this.current = 1 - this.current
    }
  }
}

export function createGame(opts: { seed: string; players: Seat[]; gameDir?: string; winLevel?: number }): TicTacToe {
  return new TicTacToe(opts)
}

export function renderView(view: TicView): string {
  const rows = [0, 1, 2].map((y) =>
    [0, 1, 2].map((x) => view.board[y * 3 + x] ?? '.').join(' '),
  )
  return `TIC-TAC-TOE\n  ${rows.join('\n  ')}\n${view.log.join('\n')}`
}

export function botDecide(view: TicView, request: DecisionRequest): Place {
  const places = (request.options ?? []).filter((o) => !o.disabled).map((o) => o.value as Place)
  const mark = view.selfMark
  const other = mark === 'X' ? 'O' : 'X'
  const pick = (who: string): Place | undefined => {
    for (const p of places) {
      const next = [...view.board]
      next[p.i] = who
      if (lineWinner(next, LINES) === who) return p
    }
    return undefined
  }
  return pick(mark) ?? pick(other) ?? places[0]!
}
