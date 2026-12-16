/**
 * BOO-335: a declared plain-number (or `{ base: n }`) characteristic is the
 * starting value; the entity's own value wins; `min` and `max` limit the result.
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createEngine } from './engine.js'
import { loadGameYamlText } from './flow/load.js'
import { buildPlayerView } from './play/view.js'
import { createRuleContext } from './rules/context.js'

const YAML = `
game: Stat Base
players: { min: 1, max: 1 }

stats:
  plain: 2
  braced: { base: 2 }
  health: { base: 8, min: 0, max: 10 }

flow:
  - phase: main
    order: clockwise
    turn:
      - step: go
        do: "log(\\"go\\")"
`

function start() {
  const { definition } = loadGameYamlText(YAML, 'stat-base.yaml')
  const engine = createEngine(definition)
  engine.startGame([{ id: 'hero', name: 'Hero' }], 'stats')
  return { definition, engine }
}

test('both spellings start at 2 and read 5 after a gain of 3, in engine, rules and view', () => {
  const { definition, engine } = start()
  const agree = (stat: string, expected: number) => {
    assert.equal(engine.getStat('hero', stat), expected, `engine ${stat}`)
    const ctx = createRuleContext({ state: engine.getState(), definition, actor: 'hero' })
    assert.equal(ctx.getStat(stat), expected, `rules ${stat}`)
    const view = buildPlayerView(engine.getState(), definition, 'hero')
    assert.equal(view.players.find((p) => p.id === 'hero')!.stats[stat], expected, `view ${stat}`)
  }
  agree('plain', 2)
  agree('braced', 2)
  for (const stat of ['plain', 'braced']) {
    const done = engine.runEffect(`gain(hero, ${stat}, 3)`, 'hero')
    assert.equal(done.value, 5)
  }
  agree('plain', 5)
  agree('braced', 5)
})

test('an entity value of its own wins over the declared base', () => {
  const { engine } = start()
  engine.addEntity({ id: 'orc', type: 'monster', tags: [], props: { plain: 7 }, space: 'field', owner: null })
  engine.addEntity({ id: 'imp', type: 'monster', tags: [], props: {}, space: 'field', owner: null })
  assert.equal(engine.getStat('orc', 'plain'), 7)
  assert.equal(engine.getStat('imp', 'plain'), 2)
})

test('min and max limit the value, and gains past a limit do not pile up', () => {
  const { definition, engine } = start()
  assert.equal(engine.getStat('hero', 'health'), 8)
  assert.equal(engine.runEffect('gain(hero, health, 5)', 'hero').value, 10)
  assert.equal(engine.runEffect('gain(hero, health, 4)', 'hero').value, 10)
  // A loss starts from the visible 10, not from an overflowed 19.
  assert.equal(engine.runEffect('gain(hero, health, -3)', 'hero').value, 7)
  assert.equal(engine.runEffect('gain(hero, health, -20)', 'hero').value, 0)
  assert.equal(engine.runEffect('gain(hero, health, -1)', 'hero').value, 0)
  assert.equal(engine.runEffect('gain(hero, health, 2)', 'hero').value, 2)
  const ctx = createRuleContext({ state: engine.getState(), definition, actor: 'hero' })
  assert.equal(ctx.getStat('health'), 2)
  const view = buildPlayerView(engine.getState(), definition, 'hero')
  assert.equal(view.players[0]!.stats['health'], 2)
})
