import assert from 'node:assert/strict'
import { test } from 'node:test'
import { emptyDefinition } from '../definition.js'
import { createEngine } from '../engine.js'
import type { Space } from '../types/concepts.js'
import { buildPlayerView } from '../play/view.js'
import './builtins.js'

function space(id: string, type: Space['type'], extras: Partial<Space> = {}): Space {
  return { id, type, capacity: 'unlimited', visibility: 'public', accepts: null, owner: null, ...extras }
}

function start() {
  const definition = emptyDefinition({
    spaceDefinitions: [
      space('deck', 'deck', { visibility: 'hidden' }),
      space('hand', 'hand', { per: 'player', visibility: 'owner' }),
      space('pile', 'pile'),
    ],
    entityTypes: {
      card: { type: 'card', tags: [], props: { color: { type: 'string', default: 'plain' } }, actions: [], triggers: [] },
      marker: { type: 'marker', tags: ['m'], props: {}, actions: [], triggers: [] },
    },
    entityTemplates: [
      { id: 'red', type: 'card', tags: [], copies: 2, props: { color: 'red', name: 'Red' } },
      { id: 'wild', type: 'card', tags: ['wild'], copies: 1, props: { color: 'wild', name: 'Wild' } },
    ],
    ruleDefinitions: [{ id: 'hand_size', default: 2, overrides: [] }],
  })
  const engine = createEngine(definition)
  engine.startGame([{ id: 'ann', name: 'Ann' }, { id: 'ben', name: 'Ben' }], 'queries')
  return { engine, definition }
}

test('players, rule, and per-player zone ids', () => {
  const { engine } = start()
  assert.deepEqual((engine.runEffect('players()', 'ann').value as Array<{ id: string }>).map((p) => p.id), ['ann', 'ben'])
  assert.equal(engine.runEffect('rule(hand_size)', 'ann').value, 2)
  assert.throws(() => engine.runEffect('rule(nope)', 'ann'), /Unknown rule/)
  assert.equal(engine.runEffect('zone(hand)', 'ben').value, 'hand:ben')
  assert.equal(engine.runEffect('zone(hand, ann)', 'ben').value, 'hand:ann')
  assert.deepEqual(engine.runEffect('zones(hand)', 'ann').value, ['hand:ann', 'hand:ben'])
})

test('populate builds every table row (copies expanded); deal fills per-player hands with owners', () => {
  const { engine } = start()
  engine.runEffect('populate(card, deck)', 'ann')
  assert.deepEqual(engine.getState().spaces.get('deck')?.entities, ['red#1', 'red#2', 'wild'])
  assert.deepEqual(engine.getState().entities.get('wild')?.tags, ['wild'])

  engine.runEffect('deal(deck, zones(hand), 1)', 'ann')
  const state = engine.getState()
  assert.deepEqual(state.spaces.get('hand:ann')?.entities, ['red#1'])
  assert.deepEqual(state.spaces.get('hand:ben')?.entities, ['red#2'])
  assert.equal(state.entities.get('red#2')?.owner, 'ben')
  assert.equal(engine.runEffect('count(contents(zone(hand)))', 'ben').value, 1)
  assert.throws(() => engine.runEffect('populate(card, deck)', 'ann'), /already exists/)
})

test('create makes one entity of a type (with defaults) or from a table row, and ownerAt reads it', () => {
  const { engine } = start()
  engine.runEffect('create(marker, edge_ab, owner: ann)', 'ann')
  engine.runEffect('create(card, pile)', 'ann')
  engine.runEffect('create(wild, pile)', 'ann')
  const state = engine.getState()
  assert.equal(state.spaces.get('edge_ab')?.entities.length, 1)
  assert.equal(engine.runEffect('ownerAt(edge_ab)', 'ben').value, 'ann')
  assert.equal(engine.runEffect('ownerAt(pile)', 'ben').value, null)
  assert.equal(engine.runEffect('ownerAt(nowhere)', 'ben').value, null)
  assert.equal(state.entities.get('card#1')?.props['color'], 'plain')
  assert.deepEqual(state.entities.get('wild#1')?.tags, ['wild'])
  assert.throws(() => engine.runEffect('create(ghost, pile)', 'ann'), /unknown entity type/)
})

test('views redact other seats\' per-player spaces and expose entity owners', () => {
  const { engine, definition } = start()
  engine.runEffect('populate(card, deck)', 'ann')
  engine.runEffect('deal(deck, zones(hand), 1)', 'ann')
  engine.runEffect('create(marker, edge_ab, owner: ben)', 'ann')
  const view = buildPlayerView(engine.getState(), definition, 'ann')
  assert.equal(view.spaces['hand:ann']?.entities[0]?.revealed, true)
  assert.equal(view.spaces['hand:ann']?.entities[0]?.props['color'], 'red')
  assert.equal(view.spaces['hand:ben']?.entities[0]?.revealed, false)
  assert.deepEqual(view.spaces['hand:ben']?.entities[0]?.props, {})
  assert.equal(view.spaces['hand:ben']?.entities[0]?.owner, 'ben')
  assert.equal(view.spaces['deck']?.entities[0]?.revealed, false)
  assert.equal(view.spaces['edge_ab']?.entities[0]?.owner, 'ben')
})

test('seat records compare like ids; create(n:) makes copies; templates(sel) matches type or tag', () => {
  const { engine } = start()
  const run = (src: string) => engine.runEffect(src, 'ann').value
  assert.equal(run('any(players(), p => eq(p, ben))'), true)
  assert.equal(run('count(players(), p => ne(p, ann))'), 1)

  const made = run('create(red, pile, n: 3)') as Array<{ id: string; props: Record<string, unknown> }>
  assert.deepEqual(made.map((e) => e.id), ['red#1', 'red#2', 'red#3'])
  assert.equal(made[0]?.props['template'], 'red')
  assert.equal(made[0]?.props['color'], 'red')

  assert.equal(run('count(templates(card))'), 2)
  assert.equal(run('count(templates(wild))'), 1)
  assert.equal(run('sum(templates(card), t => t.props.copies)'), 3)
  assert.equal(run('count(owned_by(ann))'), 0)
  assert.equal(run('where(marker, ann)'), null)
})

test('log fills both {} arguments and {path} lookups in one line', () => {
  const { engine } = start()
  engine.setBinding('current_player', 'ben')
  const text = engine.runEffect("log('{} meets {current_player} at {}', ann, pile)", 'ben').value
  assert.equal(text, 'Ann meets Ben at pile')
})
