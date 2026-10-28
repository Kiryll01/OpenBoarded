import assert from 'node:assert/strict'
import { test } from 'node:test'
import { missingBeats, runScriptedBeats } from './playthrough.js'
import { allBots, botGame, driveSync } from './run.js'
import { renderView } from './render.js'

test('scripted console playthrough hits every planned beat and finishes with a kill-win', () => {
  const { game, log } = runScriptedBeats()
  const missing = missingBeats(log)
  assert.equal(missing.join(', '), '', log.slice(-20).join('\n'))
  assert.equal(game.state.ended, true)
  assert.deepEqual(game.state.winner, { kind: 'player', ids: ['you'] })
  assert.match(log.join('\n'), /from a kill/)
  const snapshot = renderView(game.view('you'))
  assert.match(snapshot, /YOUR HAND/)
  assert.match(snapshot, /HAPPENING/)
})

test('seeded all-bot games finish with a winner', () => {
  const seeds = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf', 'hotel']
  for (const seed of seeds) {
    const game = botGame({ seed, winLevel: 4, maxTurns: 80 })
    const result = driveSync(game, allBots(game), { maxDecisions: 3000 })
    assert.equal(result.ended, true, `seed ${seed} did not end`)
    assert.ok(result.winner, `seed ${seed} had no winner\n${game.state.log.slice(-15).join('\n')}`)
  }
})
