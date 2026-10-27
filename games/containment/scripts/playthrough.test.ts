import assert from 'node:assert/strict'
import { test } from 'node:test'
import { driveSync } from '@boardsmith/core'
import { botDecide, createGame } from './index.js'

const three = [
  { id: 'you', name: 'You', kind: 'bot' as const },
  { id: 'scrap', name: 'Scrap', kind: 'bot' as const },
  { id: 'nib', name: 'Nib', kind: 'bot' as const },
]

test('containment playthrough ends in a shared win or a shared loss', () => {
  const game = createGame({ seed: 'contain-1', players: three })
  const result = driveSync(game, {
    you: { decide: botDecide },
    scrap: { decide: botDecide },
    nib: { decide: botDecide },
  }, { maxDecisions: 800 })
  assert.equal(result.ended, true)
  assert.match(result.log.join('\n'), /treats|Infection|cure|outbreak|contained|empty|Time runs/i)
})
