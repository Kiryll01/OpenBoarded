/**
 * BOO-334: answers that were not offered are refused and change nothing.
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AnswerRefusedError } from './decision-check.js'
import { createSandbox } from './engine.js'
import { cloneState } from './state/clone.js'
import { loadGameYamlText } from './flow/load.js'
import { FlowGame } from './flow/game.js'
import { definePrimitive, getPrimitive } from './primitives/registry.js'

function sandbox() {
  const engine = createSandbox({
    id: 'routes',
    name: 'Routes',
    seed: 'refuse',
    players: [{ id: 'p1', name: 'You' }],
    entities: [
      { id: 'a', type: 'route', tags: ['route'], props: { name: 'A' }, space: 'field', owner: null },
      { id: 'b', type: 'route', tags: ['route'], props: { name: 'B' }, space: 'field', owner: null },
      { id: 'c', type: 'route', tags: ['route'], props: { name: 'C' }, space: 'field', owner: null },
    ],
  })
  engine.setBinding('routes', [...engine.getState().entities.values()])
  return engine
}

function snapshot(engine: ReturnType<typeof sandbox>) {
  const rng = (engine as unknown as { rng: { getState(): unknown } }).rng.getState()
  return { state: cloneState(engine.getState()), rng: structuredClone(rng) }
}

test('chooseOne refuses an unoffered value and keeps everything unchanged', () => {
  const engine = sandbox()
  const paused = engine.runEffect('move(choose(routes), discard)', 'p1')
  const request = paused.pendingDecision!
  const before = snapshot(engine)
  const answer = { type: 'answer' as const, id: request.id, player: 'p1', value: 'nowhere' }
  assert.throws(
    () => engine.submitAnswer(answer),
    (e: unknown) => e instanceof AnswerRefusedError && /not offered/.test(e.reason),
  )
  assert.deepEqual(snapshot(engine), before)
  assert.equal(engine.getState().pendingDecision?.id, request.id)

  const done = engine.submitAnswer({ ...answer, value: 'b' })
  assert.equal(done.pendingDecision, null)
  assert.equal(engine.getState().entities.get('b')?.space, 'discard')
  assert.equal(engine.getState().entities.get('a')?.space, 'field')
})

test('chooseMany refuses a wrong number of selections, a repeat and an unoffered value', () => {
  const engine = sandbox()
  const paused = engine.runEffect('chooseMany(routes, 2, 2)', 'p1')
  const request = paused.pendingDecision!
  assert.equal(request.kind, 'chooseMany')
  const before = snapshot(engine)
  for (const value of [['a'], ['a', 'b', 'c'], ['a', 'a'], ['a', 'zzz'], []]) {
    assert.throws(
      () => engine.submitAnswer({ type: 'answer', id: request.id, player: 'p1', value }),
      AnswerRefusedError,
      JSON.stringify(value),
    )
    assert.deepEqual(snapshot(engine), before)
  }
  const done = engine.submitAnswer({ type: 'answer', id: request.id, player: 'p1', value: ['a', 'c'] })
  assert.equal(done.pendingDecision, null)
})

test('chooseOne refuses a disabled option', () => {
  const engine = sandbox()
  const paused = engine.runEffect('choose(routes)', 'p1')
  const request = paused.pendingDecision!
  // Disabled options come from packs that mark them; mark one on the open question.
  request.options![0]!.disabled = true
  request.options![0]!.reason = 'closed by snow'
  const before = snapshot(engine)
  assert.throws(
    () => engine.submitAnswer({ type: 'answer', id: request.id, player: 'p1', value: 'a' }),
    (e: unknown) => e instanceof AnswerRefusedError && /closed by snow/.test(e.reason),
  )
  assert.deepEqual(snapshot(engine), before)
  engine.submitAnswer({ type: 'answer', id: request.id, player: 'p1', value: 'b' })
})

const FLOW_YAML = `
game: Two Doors
players: { min: 1, max: 1 }

flow:
  - phase: main
    order: clockwise
    turn:
      - step: pick
        options:
          - open_door:
              when: "door_open(1)"
              do: "noop_door()"
          - locked_door:
              when: "door_open(0)"
              do: "noop_door()"
`

test('action choice refuses the same way: unoffered and disabled, state unchanged', () => {
  if (!getPrimitive('door_open')) {
    definePrimitive({
      name: 'door_open',
      params: { n: { type: { kind: 'number' } } },
      returns: { kind: 'boolean' },
      run: (_ctx, args) => Number(args['n']) === 1,
    })
    definePrimitive({ name: 'noop_door', params: {}, returns: { kind: 'any' }, run: () => true })
  }
  const { definition } = loadGameYamlText(FLOW_YAML, 'doors.yaml')
  const game = new FlowGame({
    definition,
    seed: 'doors',
    players: [{ id: 'p1', name: 'You', kind: 'bot' }],
  })
  const started = game.start()
  const request = started.pendingDecision!
  assert.ok(request.options?.some((o) => o.disabled))
  const before = cloneState(game.engineRef.getState())
  for (const value of ['window', 'locked_door', 99]) {
    assert.throws(() => game.submit(value), AnswerRefusedError, String(value))
    assert.deepEqual(cloneState(game.engineRef.getState()), before)
  }
  const done = game.submit({ type: 'answer', id: request.id, player: 'p1', value: 'open_door' })
  assert.notEqual(done.pendingDecision?.id, request.id)
})
