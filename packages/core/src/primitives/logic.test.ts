import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createEngine, createSandbox } from '../engine.js'
import { emptyDefinition } from '../definition.js'
import { checkEffect } from '../checker/index.js'
import { parseExpression } from '../parser/index.js'
import { FlowGame } from '../flow/game.js'
import { loadGameYamlText } from '../flow/load.js'
import { normalizeWinner } from '../end-condition/evaluate.js'
import './builtins.js'

function sandbox() {
  const engine = createSandbox({
    seed: 'ops',
    players: [
      { id: 'ada', name: 'Ada' },
      { id: 'bea', name: 'Bea' },
      { id: 'cid', name: 'Cid' },
    ],
    entities: [
      { id: 'a1', type: 'card', tags: [], props: { vp: 3, speed: 1 }, space: 'bin', owner: 'ada' },
      { id: 'b1', type: 'card', tags: [], props: { vp: 3, speed: 5 }, space: 'bin', owner: 'bea' },
      { id: 'c1', type: 'card', tags: [], props: { vp: 1, speed: 9 }, space: 'bin', owner: 'cid' },
      { id: 'a2', type: 'card', tags: [], props: { vp: 3, speed: 5 }, space: 'bin', owner: 'cid' },
    ],
  })
  engine.setBinding('seats', engine.runEffect('players()', 'ada').value)
  engine.setBinding('cards', [...engine.getState().entities.values()])
  engine.setBinding('empty', [])
  return engine
}

const run = (e: ReturnType<typeof sandbox>, src: string) => e.runEffect(src, 'ada').value

test('arithmetic and comparison read as function calls', () => {
  const e = sandbox()
  assert.equal(run(e, 'add(1, 2)'), 3)
  assert.equal(run(e, 'add(1, 2, 3, 4)'), 10)
  assert.equal(run(e, 'sub(5, 7)'), -2)
  assert.equal(run(e, 'mul(3, 4)'), 12)
  assert.equal(run(e, 'gt(2, 1)'), true)
  assert.equal(run(e, 'gt(1, 1)'), false)
  assert.equal(run(e, 'gte(1, 1)'), true)
  assert.equal(run(e, 'lt(1, 2)'), true)
  assert.equal(run(e, 'lte(3, 2)'), false)
  assert.equal(run(e, 'ne(a, b)'), true)
  assert.equal(run(e, 'ne(a, a)'), false)
  assert.equal(run(e, 'not(0)'), true)
  assert.equal(run(e, 'not(1)'), false)
})

test('and / or / if are lazy: the guard protects what follows it', () => {
  const e = sandbox()
  // The right-hand side would throw (not a number) if it were evaluated.
  assert.equal(run(e, 'and(0, gt(boom, 1))'), false)
  assert.equal(run(e, 'or(1, gt(boom, 1))'), true)
  assert.equal(run(e, 'and(1, 1, 1)'), true)
  assert.equal(run(e, 'or(0, 0, 0)'), false)
  assert.equal(run(e, 'if(1, 10, gt(boom, 1))'), 10)
  assert.equal(run(e, 'if(0, gt(boom, 1), 20)'), 20)
  assert.equal(run(e, 'if(0, 10)'), false)
  assert.throws(() => run(e, 'and(1, gt(boom, 1))'))
})

test('operators type-check at load time', () => {
  for (const src of ['add(1, 2)', 'if(gt(1, 0), 1, 2)', 'and(1, 2, 3)', 'top_by(xs, p => p.vp, then: p => p.speed)']) {
    assert.deepEqual(checkEffect(parseExpression(src)), [], src)
  }
  assert.ok(checkEffect(parseExpression('sub(1)')).length > 0, 'sub needs two operands')
})

test('players() lists seats still in the game; rule(id) reads rules:', () => {
  const engine = createEngine(
    emptyDefinition({ ruleDefinitions: [{ id: 'hand_size', default: 5, overrides: [] }] }),
  )
  engine.startGame([{ id: 'ada', name: 'Ada' }, { id: 'bea', name: 'Bea' }], 'p')
  const names = (engine.runEffect('players()', 'ada').value as Array<{ name: string }>).map((p) => p.name)
  assert.deepEqual(names, ['Ada', 'Bea'])
  assert.equal(engine.runEffect('rule(hand_size)', 'ada').value, 5)
  assert.equal(engine.runEffect('count(players(), p => ne(p.id, ada))', 'ada').value, 1)
  engine.runEffect('eliminate(bea)', 'ada')
  assert.equal(engine.runEffect('count(players())', 'ada').value, 1)
})

test('top_by returns every leader; the tiebreak narrows, a true tie stays shared', () => {
  const e = sandbox()
  const ids = (src: string) => (run(e, src) as Array<{ id: string }>).map((x) => x.id)
  assert.deepEqual(ids('top_by(cards, c => c.props.vp)'), ['a1', 'b1', 'a2'])
  assert.deepEqual(ids('top_by(cards, c => c.props.vp, then: c => c.props.speed)'), ['b1', 'a2'])
  assert.deepEqual(
    ids('top_by(cards, c => c.props.vp, then: c => sub(0, c.props.speed))'),
    ['a1'],
  )
  assert.deepEqual(run(e, 'top_by(empty, c => c)'), [])
})

test('winner lists normalize: none, one seat, or a shared win', () => {
  assert.equal(normalizeWinner([]), null)
  assert.equal(normalizeWinner(['ada']), 'ada')
  assert.deepEqual(normalizeWinner([{ id: 'ada', type: 'player' }, 'bea']), { kind: 'player', ids: ['ada', 'bea'] })
})

test('end_game accepts a list of seats and a tie ends as a shared win', () => {
  const { definition } = loadGameYamlText(
    `
game: Tie
players: { min: 2, max: 2 }
flow:
  - phase: main
    order: clockwise
    turn:
      - step: finish
        do: "end_game(players())"
`,
    'tie.yaml',
  )
  const game = new FlowGame({
    definition,
    seed: 't',
    players: [
      { id: 'ada', name: 'Ada', kind: 'bot' },
      { id: 'bea', name: 'Bea', kind: 'bot' },
    ],
  })
  const result = game.start()
  assert.equal(result.ended, true)
  assert.deepEqual(result.winner, { kind: 'player', ids: ['ada', 'bea'] })
})

function scalarEngine() {
  return createSandbox({ seed: 's', players: [{ id: 'p1', name: 'Ada' }] })
}

const runScalar = (src: string) => scalarEngine().runEffect(src, 'p1').value

test('scalar comparisons and arithmetic', () => {
  assert.equal(runScalar('lt(1, 2)'), true)
  assert.equal(runScalar('lte(2, 2)'), true)
  assert.equal(runScalar('gt(1, 2)'), false)
  assert.equal(runScalar('gte(2, 3)'), false)
  assert.equal(runScalar('add(2, 3)'), 5)
  assert.equal(runScalar('sub(2, 3)'), -1)
  assert.equal(runScalar('mul(4, -1)'), -4)
})

test('scalar not, and, or', () => {
  assert.equal(runScalar('not(false)'), true)
  assert.equal(runScalar('not(1)'), false)
  assert.equal(runScalar('and(true, 1, "x")'), true)
  assert.equal(runScalar('and(true, 0)'), false)
  assert.equal(runScalar('or(false, 0)'), false)
  assert.equal(runScalar('or(false, 3)'), true)
})

test('and / or / if are lazy: the branch not taken never runs', () => {
  // fizzle() would end the whole effect if it were evaluated.
  const e = scalarEngine()
  assert.equal(e.runEffect('and(false, fizzle())', 'p1').fizzled, undefined)
  assert.equal(e.runEffect('or(true, fizzle())', 'p1').value, true)
  assert.equal(e.runEffect('if(true, 1, fizzle())', 'p1').value, 1)
  assert.equal(e.runEffect('if(false, fizzle(), 2)', 'p1').value, 2)
  assert.equal(e.runEffect('if(false, 1)', 'p1').value, false)
  assert.equal(e.runEffect('and(true, fizzle())', 'p1').fizzled, true)
})

test('checker accepts the operators', () => {
  for (const src of ['lte(add(1, 2), 3)', 'if(not(false), gain(p1, x, 1), gain(p1, x, mul(2, -1)))']) {
    assert.deepEqual(checkEffect(parseExpression(src)), [], src)
  }
})
