import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createSandbox } from './engine.js'
import { listPrimitives } from './primitives/registry.js'

const RAGE = 'modify(choose(combat.sides), strength, +5, until: combat_end)'

function combatEngine(seed = 'demo') {
  const engine = createSandbox({
    id: 'rage_potion',
    name: 'Rage Potion Combat',
    seed,
    players: [{ id: 'p1', name: 'You' }],
    entities: [
      {
        id: 'hero',
        type: 'hero',
        tags: ['hero'],
        props: { name: 'Hero', strength: 4 },
        space: 'field',
        owner: 'p1',
      },
      {
        id: 'goblin',
        type: 'monster',
        tags: ['monster'],
        props: { name: 'Goblin', strength: 6 },
        space: 'field',
        owner: null,
      },
    ],
  })
  const hero = engine.getState().entities.get('hero')
  const goblin = engine.getState().entities.get('goblin')
  engine.setBinding('combat', { sides: [hero, goblin] })
  return engine
}

test('registers built-in primitives including deck ops and queries', () => {
  const names = listPrimitives()
  for (const name of [
    'choose',
    'deal',
    'draw',
    'fizzle',
    'gain',
    'modify',
    'move',
    'recycle',
    'reveal',
    'roll',
    'shuffle',
    'count',
    'filter',
    'sum',
    'any',
    'all',
    'max_by',
    'min_by',
    'forEach',
    'chooseUpTo',
    'chooseMany',
    'line_of',
    'winningLines',
    'dropInColumn',
    'connected',
    'longestPath',
    'adjacency',
  ]) {
    assert.ok(names.includes(name), `missing primitive ${name}`)
  }
})

test('Rage Potion pauses on choose, then applies +5 after the answer', () => {
  const engine = combatEngine()
  assert.equal(engine.getStat('hero', 'strength'), 4)
  assert.equal(engine.getStat('goblin', 'strength'), 6)

  const paused = engine.runEffect(RAGE, 'p1')
  assert.ok(paused.pendingDecision)
  assert.equal(paused.pendingDecision?.kind, 'chooseOne')
  assert.equal(paused.pendingDecision?.player, 'p1')
  assert.equal(engine.getStat('hero', 'strength'), 4, 'no partial mutation while paused')

  const done = engine.submitAnswer({
    type: 'answer',
    id: paused.pendingDecision!.id,
    player: 'p1',
    value: 'hero',
  })
  assert.equal(done.pendingDecision, null)
  assert.equal(engine.getStat('hero', 'strength'), 9)
  assert.equal(engine.getStat('goblin', 'strength'), 6)

  engine.emitCustom('combat_end')
  assert.equal(engine.getStat('hero', 'strength'), 4)
})

test('replay of the same seed and answers is deterministic', () => {
  const run = () => {
    const engine = combatEngine('same-seed')
    const paused = engine.runEffect(
      'modify(choose(combat.sides), strength, roll(1d6), until: combat_end)',
      'p1',
    )
    engine.submitAnswer({
      type: 'answer',
      id: paused.pendingDecision!.id,
      player: 'p1',
      value: 'goblin',
    })
    return engine.getStat('goblin', 'strength')
  }
  assert.equal(run(), run())
})

test('move relocates an entity', () => {
  const engine = combatEngine()
  engine.setBinding('hero', engine.getState().entities.get('hero'))
  engine.runEffect('move(hero, discard)', 'p1')
  assert.equal(engine.getState().entities.get('hero')?.space, 'discard')
})

test('fizzle terminates without error', () => {
  const engine = combatEngine()
  const result = engine.runEffect('fizzle()', 'p1')
  assert.equal(result.fizzled, true)
  assert.equal(result.pendingDecision, null)
})

test('gain adds a permanent modifier', () => {
  const engine = combatEngine()
  engine.setBinding('hero', engine.getState().entities.get('hero'))
  engine.runEffect('gain(hero, strength, 2)', 'p1')
  assert.equal(engine.getStat('hero', 'strength'), 6)
})
