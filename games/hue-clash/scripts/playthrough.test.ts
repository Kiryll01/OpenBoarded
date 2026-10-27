import assert from 'node:assert/strict'
import { test } from 'node:test'
import { driveSync } from '@boardsmith/core'
import { botDecide, createGame } from './index.js'

const three = [
  { id: 'you', name: 'You', kind: 'bot' as const },
  { id: 'scrap', name: 'Scrap', kind: 'bot' as const },
  { id: 'nib', name: 'Nib', kind: 'bot' as const },
]

test('hue-clash playthrough reaches a winner', () => {
  const game = createGame({ seed: 'hue-1', players: three })
  const result = driveSync(game, {
    you: { decide: botDecide },
    scrap: { decide: botDecide },
    nib: { decide: botDecide },
  })
  assert.equal(result.ended, true)
  assert.ok(result.winner)
  assert.match(result.log.join('\n'), /plays|draws/)
})
