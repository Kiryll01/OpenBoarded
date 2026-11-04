import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createSandbox } from '../engine.js'
import { parseExpression } from '../parser/index.js'
import { checkEffect } from '../checker/index.js'
import '../primitives/builtins.js'

function boardSandbox() {
  const engine = createSandbox({
    id: 'board-helpers',
    name: 'Board helpers',
    seed: 'b',
    players: [
      { id: 'p1', name: 'Ada' },
      { id: 'p2', name: 'Bea' },
    ],
  })
  // Tic-tac-toe: X wins on the left column.
  engine.setBinding('board', [
    'X', 'O', 'O',
    'X', 'X', null,
    'X', null, 'O',
  ])
  engine.setBinding('empty_board', Array(9).fill(null))
  engine.setBinding('routes', [
    { a: 'Harbor', b: 'Mill' },
    { a: 'Mill', b: 'Forge' },
  ])
  engine.setBinding('gravity', Array(6).fill(null))
  return engine
}

test('checker accepts board helper expressions', () => {
  for (const src of [
    'line_of(3)',
    'line_of(3, board)',
    'line_of(3, cells: board, width: 3, height: 3)',
    'winningLines(3, 3, 3)',
    'dropInColumn(gravity, 2, 3, 0)',
    'connected("Harbor", "Forge", using: routes)',
    'longestPath(routes)',
    'adjacency(routes)',
  ]) {
    assert.deepEqual(checkEffect(parseExpression(src)), [], src)
  }
})

test('line_of(3) yields tic-tac-toe winning lines; with cells yields the winner', () => {
  const engine = boardSandbox()

  const lines = engine.runEffect('line_of(3)', 'p1').value as number[][]
  assert.equal(lines.length, 8)
  assert.deepEqual(
    engine.runEffect('winningLines(3, 3, 3)', 'p1').value,
    lines,
  )

  assert.equal(engine.runEffect('line_of(3, board)', 'p1').value, 'X')
  assert.equal(engine.runEffect('line_of(3, cells: board)', 'p1').value, 'X')
  assert.equal(engine.runEffect('line_of(3, empty_board)', 'p1').value, null)
})

test('rail-links ticket check calls connected without board/graph imports', () => {
  const engine = boardSandbox()

  assert.equal(
    engine.runEffect('connected("Harbor", "Forge", using: routes)', 'p1').value,
    true,
  )
  assert.equal(
    engine.runEffect('connected("Harbor", "Alpine", using: routes)', 'p1').value,
    false,
  )

  // Ticket fields as from/to — same shape a YAML ticket check would bind.
  engine.setBinding('ticket', { from: 'Harbor', to: 'Forge', points: 5 })
  assert.equal(
    engine.runEffect('connected(ticket.from, ticket.to, using: routes)', 'p1').value,
    true,
  )

  // Edges may also use {from,to} (normalize in the primitive).
  engine.setBinding('routes', [
    { from: 'Harbor', to: 'Mill' },
    { from: 'Mill', to: 'Forge' },
  ])
  assert.equal(
    engine.runEffect('connected(ticket.from, ticket.to, using: routes)', 'p1').value,
    true,
  )

  assert.equal(engine.runEffect('longestPath(routes)', 'p1').value, 2)

  const adj = engine.runEffect('adjacency(routes)', 'p1').value as Record<string, string[]>
  assert.deepEqual(adj['Mill']?.slice().sort(), ['Forge', 'Harbor'])
})

test('dropInColumn is callable from YAML expressions', () => {
  const engine = boardSandbox()
  const first = engine.runEffect('dropInColumn(gravity, 2, 3, 0)', 'p1').value
  assert.equal(first, 4)
  const cells = Array(6).fill(null) as Array<string | null>
  cells[4] = 'R'
  engine.setBinding('gravity', cells)
  assert.equal(engine.runEffect('dropInColumn(gravity, 2, 3, 0)', 'p1').value, 2)
})

test('edgeProp reads author data on graph edges (null when absent)', () => {
  const engine = createSandbox({
    id: 'edge-props',
    name: 'Edge props',
    seed: 'e',
    players: [{ id: 'p1', name: 'Ada' }],
    board: {
      kind: 'graph',
      nodes: [{ id: 'A' }, { id: 'B' }, { id: 'C' }],
      edges: [
        { id: 'ab', a: 'A', b: 'B', props: { color: 'blue', length: 2 } },
        { a: 'B', b: 'C' },
      ],
    },
  })
  assert.equal(engine.runEffect('edgeProp(ab, color)', 'p1').value, 'blue')
  assert.equal(engine.runEffect('edgeProp(ab, length)', 'p1').value, 2)
  assert.equal(engine.runEffect('edgeProp(ab, points)', 'p1').value, null)
  assert.equal(engine.runEffect('edgeProp("B-C", color)', 'p1').value, null)
  assert.throws(() => engine.runEffect('edgeProp("nope", color)', 'p1'), /Unknown board edge/)
})
