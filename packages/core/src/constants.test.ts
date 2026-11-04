import assert from 'node:assert/strict'
import { test } from 'node:test'
import { constantAt, ConstantError } from './constants.js'
import { FlowGame } from './flow/game.js'
import { loadGameYamlText as loadFlowGameYamlText } from './flow/load.js'
import { isLoadError, loadGameYamlText } from './loader.js'

const YAML_TEXT = `
game: Constants Demo
constants:
  hand_limit: 5
  slots: { head: 1, hands: 2 }
  marks: [X, O]
`

test('constants: section is kept verbatim and readable by dotted path', () => {
  const { definition } = loadGameYamlText(YAML_TEXT, 'game.yaml')
  assert.equal(constantAt(definition, 'hand_limit'), 5)
  assert.equal(constantAt(definition, 'slots.hands'), 2)
  assert.deepEqual(constantAt(definition, 'marks'), ['X', 'O'])
})

test('constants: a missing path throws instead of defaulting', () => {
  const { definition } = loadGameYamlText(YAML_TEXT, 'game.yaml')
  assert.throws(() => constantAt(definition, 'slots.feet'), ConstantError)
  const bare = loadGameYamlText('game: Bare\n', 'game.yaml').definition
  assert.throws(() => constantAt(bare, 'anything'), ConstantError)
})

test('constants: must be a mapping', () => {
  try {
    loadGameYamlText('game: Bad\nconstants: [1, 2]\n', 'game.yaml')
    assert.fail('expected load error')
  } catch (err) {
    assert.ok(isLoadError(err))
    assert.match(err.errors[0]!.message, /constants must be a mapping/)
  }
})

test('constants.<path> is readable from YAML expressions', () => {
  const text = `
game: Expr Demo
players: { min: 2, max: 2 }
constants:
  limit: 2
flow:
  - phase: main
    order: alternating
    turn:
      - step: check
        do:
          condition: "eq(constants.limit, 2)"
          then: "end_game(current_player)"
`
  const { definition } = loadFlowGameYamlText(text, 'game.yaml')
  const game = new FlowGame({
    definition,
    seed: 's',
    players: [
      { id: 'a', name: 'A', kind: 'bot' },
      { id: 'b', name: 'B', kind: 'bot' },
    ],
  })
  const res = game.start()
  assert.equal(res.ended, true)
})
