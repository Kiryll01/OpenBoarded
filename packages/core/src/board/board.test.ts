import assert from 'node:assert/strict'
import { test } from 'node:test'
import { connected, longestPath } from './graph.js'
import { dropInColumn, lineWinner, winningLines } from './grid.js'

test('winningLines finds the eight tic-tac-toe triples', () => {
  const lines = winningLines(3, 3, 3)
  assert.equal(lines.length, 8)
  const cells: Array<'X' | 'O' | null> = [
    'X', 'O', 'O',
    'X', 'X', null,
    'X', null, 'O',
  ]
  assert.equal(lineWinner(cells, lines), 'X')
})

test('dropInColumn lands on the lowest empty cell', () => {
  const cells: Array<string | null> = Array(6).fill(null)
  const width = 2
  const height = 3
  const first = dropInColumn(cells, width, height, 0)
  assert.equal(first, 4)
  cells[first] = 'R'
  const second = dropInColumn(cells, width, height, 0)
  assert.equal(second, 2)
})

test('connected walks an undirected route network', () => {
  const edges = [
    { a: 'A', b: 'B' },
    { b: 'C', a: 'B' },
  ]
  assert.equal(connected(edges, 'A', 'C'), true)
  assert.equal(connected(edges, 'A', 'D'), false)
  assert.equal(longestPath(edges), 2)
})
