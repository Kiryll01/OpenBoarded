import assert from 'node:assert/strict'
import { test } from 'node:test'
import { driveSync } from '@boardsmith/core'
import { botDecide, createGame } from './index.js'

const two = [
  { id: 'you', name: 'You', kind: 'bot' as const },
  { id: 'scrap', name: 'Scrap', kind: 'bot' as const },
]

test('tic-tac-toe playthrough ends with a winner or a draw', () => {
  const game = createGame({ seed: 'ttt-1', players: two })
  const result = driveSync(game, {
    you: { decide: botDecide },
    scrap: { decide: botDecide },
  })
  assert.equal(result.ended, true)
  assert.match(result.log.join('\n'), /places/)
  assert.match(result.log.join('\n'), /wins\.|Draw\./)
})
