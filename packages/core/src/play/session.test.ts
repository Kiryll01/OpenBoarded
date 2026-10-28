import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { DecisionRequest } from '../types/decisions.js'
import { playerWinner } from '../types/winner.js'
import { driveSync, legalActionBot, type Playable } from './session.js'

test('driveSync asks the matching controller until the game ends', () => {
  const asked: string[] = []
  const game: Playable<string> = {
    start() {
      return {
        pendingDecision: req('p1', 'd1'),
        ended: false,
        winner: null,
        log: [],
      }
    },
    submit(answer) {
      const value = (answer as { value: string }).value
      asked.push(value)
      if (asked.length === 1) {
        return {
          pendingDecision: req('p2', 'd2'),
          ended: false,
          winner: null,
          log: [],
        }
      }
      return { pendingDecision: null, ended: true, winner: playerWinner('p1'), log: ['done'] }
    },
    view(playerId) {
      return playerId
    },
  }
  const result = driveSync(game, {
    p1: { decide: () => 'from-p1' },
    p2: { decide: () => 'from-p2' },
  })
  assert.deepEqual(asked, ['from-p1', 'from-p2'])
  assert.equal(result.ended, true)
  assert.deepEqual(result.winner, { kind: 'player', ids: ['p1'] })
})

test('legalActionBot takes the first enabled option', () => {
  const value = legalActionBot(null, {
    type: 'decision',
    id: 'd1',
    player: 'p1',
    kind: 'chooseOne',
    prompt: 'Pick',
    options: [
      { value: 'no', label: 'No', disabled: true },
      { value: 'yes', label: 'Yes' },
    ],
  })
  assert.equal(value, 'yes')
})

function req(player: string, id: string): DecisionRequest {
  return {
    type: 'decision',
    id,
    player,
    kind: 'chooseOne',
    prompt: 'Pick',
    options: [{ value: id, label: id }],
  }
}
