import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { DecisionRequest } from '../types/decisions.js'
import { playerWinner } from '../types/winner.js'
import { GeneratorGame, option } from './generator.js'
import { driveSync, legalActionBot } from './session.js'

class TwoPick extends GeneratorGame<{ n: number }> {
  n = 0
  view() {
    return { n: this.n }
  }
  protected *play(): Generator<DecisionRequest, void, unknown> {
    const a = this.players[0]!
    const b = this.players[1]!
    const first = yield* this.ask(a.id, 'pick', [option({ op: 'take' }, 'take')])
    assert.equal((first as { op: string }).op, 'take')
    this.n = 1
    yield* this.ask(b.id, 'pick', [option({ op: 'take' }, 'take')])
    this.finish(playerWinner(a.id))
  }
}

test('GeneratorGame pauses twice then ends', () => {
  const game = new TwoPick({
    seed: 'g1',
    players: [
      { id: 'a', name: 'A', kind: 'bot' },
      { id: 'b', name: 'B', kind: 'bot' },
    ],
  })
  const result = driveSync(game, {
    a: { decide: legalActionBot },
    b: { decide: legalActionBot },
  })
  assert.equal(result.ended, true)
  assert.deepEqual(result.winner, { kind: 'player', ids: ['a'] })
  assert.equal(game.n, 1)
})
