/**
 * BOO-151: flow interpreter drives place-and-end without a pack generator loop.
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { lineWinner, winningLines } from '../board/grid.js'
import { loadGameYamlText } from './load.js'
import { driveSync, legalActionBot } from '../play/session.js'
import { definePrimitive, getPrimitive } from '../primitives/registry.js'
import { asNumber } from '../primitives/values.js'
import { FlowGame } from './game.js'
import { playerWinner } from '../types/winner.js'

const LINES = winningLines(3, 3, 3)

/** Shared mutable board so definePrimitive can register once across tests. */
const marks = {
  board: Array.from({ length: 9 }, () => null as string | null),
  markOf: {} as Record<string, string>,
}

function resetMarks(markOf: Record<string, string>): void {
  marks.board = Array.from({ length: 9 }, () => null)
  marks.markOf = markOf
  ensureMarksPrimitives()
}

function ensureMarksPrimitives(): void {
  if (!getPrimitive('legal_cells')) {
    definePrimitive({
      name: 'legal_cells',
      params: {},
      returns: { kind: 'list', of: { kind: 'number' } },
      run() {
        return marks.board.map((c, i) => (c === null ? i : -1)).filter((i) => i >= 0)
      },
    })
  }
  if (!getPrimitive('place_mark')) {
    definePrimitive({
      name: 'place_mark',
      params: { cell: { type: { kind: 'number' } } },
      returns: { kind: 'number' },
      run(ctx, args) {
        const raw = args['cell']
        const i = typeof raw === 'number' ? raw : asNumber(raw)
        marks.board[i] = marks.markOf[ctx.actor] ?? ctx.actor
        return i
      },
    })
  }
  if (!getPrimitive('resolve_marks')) {
    definePrimitive({
      name: 'resolve_marks',
      params: {},
      returns: { kind: 'any' },
      run(ctx) {
        const won = lineWinner(marks.board, LINES)
        if (won) {
          const winner =
            Object.entries(marks.markOf).find(([, m]) => m === won)?.[0] ?? ctx.actor
          ctx.emit({ type: 'game_ended', payload: { winner } })
          return winner
        }
        if (marks.board.every((c) => c !== null)) {
          ctx.emit({ type: 'game_ended', payload: { winner: null } })
          return null
        }
        return false
      },
    })
  }
  if (!getPrimitive('cell_free')) {
    definePrimitive({
      name: 'cell_free',
      params: { cell: { type: { kind: 'number' } } },
      returns: { kind: 'boolean' },
      run(_ctx, args) {
        return marks.board[asNumber(args['cell'])] === null
      },
    })
  }
}

const MARKS_YAML = `
game: Grid Marks
players: { min: 2, max: 2 }

flow:
  - phase: main
    order: clockwise
    turn:
      - step: place
        do:
          - bind: cell
            from: "choose(legal_cells())"
            then:
              - "place_mark(cell)"
              - "resolve_marks()"

subflows:
  sudden_end:
    steps:
      - step: finish
        do: "end_game(null)"
`

const OPTIONS_YAML = `
game: Two Cells
players: { min: 2, max: 2 }

flow:
  - phase: main
    order: clockwise
    turn:
      - step: place
        options:
          - cell0:
              when: "cell_free(0)"
              do: ["place_mark(0)", "resolve_marks()"]
          - cell1:
              when: "cell_free(1)"
              do: ["place_mark(1)", "resolve_marks()"]
          - end_now:
              when: "cell_free(0)"
              do: "end_game(current_player)"
`

const SUBFLOW_YAML = `
game: Subflow Demo
players: { min: 2, max: 2 }

flow:
  - phase: main
    order: clockwise
    turn:
      - step: kick
        do: "start(subflow, sudden_end)"

subflows:
  sudden_end:
    steps:
      - step: finish
        do: "end_game(false)"
`

test('flow.turn.steps + choose plays grid marks to a winner', () => {
  resetMarks({ alice: 'X', bob: 'O' })
  const { definition } = loadGameYamlText(MARKS_YAML, 'marks.yaml')
  assert.equal(definition.flow.phases[0]?.steps[0]?.id, 'place')
  assert.ok(definition.subflows['sudden_end'])

  const game = new FlowGame({
    definition,
    seed: 'marks-1',
    players: [
      { id: 'alice', name: 'Alice', kind: 'bot' },
      { id: 'bob', name: 'Bob', kind: 'bot' },
    ],
  })

  // Alice takes top row 0-1-2; Bob plays 3 then 4.
  const scripted = [0, 3, 1, 4, 2]
  let n = 0
  const result = driveSync(game, {
    alice: {
      decide(_v, request) {
        const want = scripted[n++]
        const opt = (request.options ?? []).find((o) => o.value === want && !o.disabled)
        assert.ok(opt, `expected cell ${want} among ${(request.options ?? []).map((o) => o.value)}`)
        return opt.value
      },
    },
    bob: {
      decide(_v, request) {
        const want = scripted[n++]
        const opt = (request.options ?? []).find((o) => o.value === want && !o.disabled)
        assert.ok(opt, `expected cell ${want}`)
        return opt.value
      },
    },
  })

  assert.equal(result.ended, true)
<<<<<<< HEAD
  assert.deepEqual(result.winner, playerWinner('alice'))
=======
  assert.deepEqual(result.winner, { kind: 'player', ids: ['alice'] })
>>>>>>> hamilka540/boo-157-player-seating-elimination-without-leaving-the-game
  assert.match(result.log.join('\n'), /Alice wins\./)
  assert.equal(game.flowState.direction, 1)
  assert.equal(game.flowState.skips, 0)
  assert.ok(game.flowState.turn >= 3)
})

test('flow step options: choose among legal actions', () => {
  resetMarks({ alice: 'X', bob: 'O' })
  const { definition } = loadGameYamlText(OPTIONS_YAML, 'options.yaml')
  const step = definition.flow.phases[0]?.steps[0]
  assert.equal(step?.options.length, 3)

  const game = new FlowGame({
    definition,
    seed: 'opt-1',
    players: [
      { id: 'alice', name: 'Alice', kind: 'bot' },
      { id: 'bob', name: 'Bob', kind: 'bot' },
    ],
  })

  const result = driveSync(game, {
    alice: {
      decide(_v, request) {
        const ids = (request.options ?? []).map((o) => o.value)
        assert.ok(ids.includes('cell0'))
        assert.ok(ids.includes('end_now'))
        return 'end_now'
      },
    },
    bob: { decide: legalActionBot },
  })

  assert.equal(result.ended, true)
<<<<<<< HEAD
  assert.deepEqual(result.winner, playerWinner('alice'))
=======
  assert.deepEqual(result.winner, { kind: 'player', ids: ['alice'] })
>>>>>>> hamilka540/boo-157-player-seating-elimination-without-leaving-the-game
})

test('flow state stores direction and skips', () => {
  resetMarks({ alice: 'X', bob: 'O' })
  const { definition } = loadGameYamlText(MARKS_YAML, 'marks.yaml')
  const game = new FlowGame({
    definition,
    seed: 'dir-1',
    players: [
      { id: 'alice', name: 'Alice', kind: 'bot' },
      { id: 'bob', name: 'Bob', kind: 'bot' },
    ],
  })
  game.start()
  assert.equal(game.flowState.direction, 1)
  assert.equal(game.flowState.skips, 0)
  game.flowState.direction = -1
  game.flowState.skips = 2
  assert.equal(game.flowState.direction, -1)
  assert.equal(game.flowState.skips, 2)
})

test('start(subflow) runs named subflow then ends', () => {
  resetMarks({ alice: 'X', bob: 'O' })
  const { definition } = loadGameYamlText(SUBFLOW_YAML, 'subflow.yaml')
  assert.ok(definition.subflows['sudden_end'])

  const game = new FlowGame({
    definition,
    seed: 'sub-1',
    players: [
      { id: 'alice', name: 'Alice', kind: 'bot' },
      { id: 'bob', name: 'Bob', kind: 'bot' },
    ],
  })

  const result = driveSync(game, {
    alice: { decide: legalActionBot },
    bob: { decide: legalActionBot },
  })

  assert.equal(result.ended, true)
  assert.equal(result.winner, null)
  assert.match(result.log.join('\n'), /Subflow sudden_end started/)
  assert.match(result.log.join('\n'), /Draw\./)
})
