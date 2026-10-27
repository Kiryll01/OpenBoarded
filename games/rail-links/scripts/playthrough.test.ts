import assert from 'node:assert/strict'
import { test } from 'node:test'
import { driveSync } from '@boardsmith/core'
import { botDecide, createGame } from './index.js'

const three = [
  { id: 'you', name: 'You', kind: 'bot' as const },
  { id: 'scrap', name: 'Scrap', kind: 'bot' as const },
  { id: 'nib', name: 'Nib', kind: 'bot' as const },
]

test('rail-links playthrough scores a winner', () => {
  const game = createGame({ seed: 'rail-1', players: three })
  const result = driveSync(game, {
    you: { decide: botDecide },
    scrap: { decide: botDecide },
    nib: { decide: botDecide },
  }, { maxDecisions: 400 })
  assert.equal(result.ended, true)
  assert.ok(result.winner)
  assert.match(result.log.join('\n'), /claims|draws|scores/)
})
