import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  allWinner,
  drawWinner,
  formatWinner,
  playerWinner,
  teamWinner,
  winnerSeatId,
} from './winner.js'

test('winner helpers cover player, all, team, and draw', () => {
  assert.deepEqual(playerWinner('a', 'b'), { kind: 'player', ids: ['a', 'b'] })
  assert.deepEqual(allWinner(), { kind: 'all' })
  assert.deepEqual(teamWinner('a', 'b'), { kind: 'team', ids: ['a', 'b'] })
  assert.deepEqual(drawWinner(), { kind: 'draw' })
  assert.equal(winnerSeatId(playerWinner('you')), 'you')
  assert.equal(winnerSeatId(allWinner()), null)
  assert.equal(winnerSeatId(drawWinner()), null)
  assert.equal(formatWinner(allWinner()), 'all')
  assert.equal(formatWinner(drawWinner()), 'draw')
  assert.equal(formatWinner(playerWinner('you'), (id) => id.toUpperCase()), 'YOU')
  assert.equal(formatWinner(teamWinner('a', 'b')), 'team:a,b')
})
