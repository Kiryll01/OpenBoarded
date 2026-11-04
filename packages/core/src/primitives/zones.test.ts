import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createEngine } from '../engine.js'
import { emptyDefinition } from '../definition.js'
import { compileCardEffect } from '../effects/compile.js'
import { FlowGame } from '../flow/game.js'
import { loadGameYamlText } from '../flow/load.js'
import { buildPlayerView } from '../play/view.js'
import { weightedBot } from '../bot/weighted.js'
import { refillSource, resolveSpace, zoneId } from '../spaces.js'
import type { Space } from '../types/concepts.js'
import type { EntityTemplate } from '../types/state.js'
import './builtins.js'

function space(id: string, type: Space['type'], extras: Partial<Space> = {}): Space {
  return {
    id,
    type,
    capacity: 'unlimited',
    visibility: 'public',
    accepts: null,
    owner: null,
    ...extras,
  }
}

const spaces = [
  space('deck', 'deck', { per: 'player', visibility: 'hidden', refillFrom: 'discard' }),
  space('discard', 'pile', { per: 'player' }),
  space('hand', 'hand', { per: 'player', visibility: 'owner' }),
  space('supply', 'pile'),
]

const rows: EntityTemplate[] = [
  { id: 'penny', type: 'card', tags: ['starting', 'supply'], copies: 3, props: { name: 'Penny', coins: 1, vp: 0 } },
  { id: 'manor', type: 'card', tags: ['supply'], copies: 2, props: { name: 'Manor', vp: 3 } },
  {
    id: 'bonus',
    type: 'card',
    tags: [],
    copies: 1,
    props: { name: 'Bonus', _compiled_effect: compileCardEffect('modify(current_player, boost, 2)') },
  },
]

function game() {
  const engine = createEngine(emptyDefinition({ spaceDefinitions: spaces, entityTemplates: rows }))
  engine.startGame([{ id: 'ada', name: 'Ada' }, { id: 'bea', name: 'Bea' }], 'zones')
  return engine
}

const ids = (engine: ReturnType<typeof game>, space: string) =>
  engine.getState().spaces.get(space)?.entities ?? []

test('space ids: per-player instances resolve to their declaration and seat', () => {
  assert.equal(zoneId('hand', 'ada'), 'hand:ada')
  const hand = resolveSpace(spaces, 'hand:ada')
  assert.equal(hand?.def.id, 'hand')
  assert.equal(hand?.owner, 'ada')
  const pile = resolveSpace(spaces, 'supply:penny')
  assert.equal(pile?.def.id, 'supply')
  assert.equal(pile?.owner, null, 'a pile family has no owner')
  assert.equal(resolveSpace(spaces, 'nowhere'), undefined)
  assert.equal(refillSource(spaces, 'deck:ada'), 'discard:ada')
  assert.equal(refillSource(spaces, 'supply:penny'), null)
})

test('zone() names instances; the acting seat is the default key', () => {
  const engine = game()
  assert.equal(engine.runEffect('zone(hand)', 'bea').value, 'hand:bea')
  assert.equal(engine.runEffect('zone(discard, ada)', 'bea').value, 'discard:ada')
  assert.equal(engine.runEffect('zone(supply, penny)', 'bea').value, 'supply:penny')
})

test('create makes cards from table rows into a seat zone, owned by that seat', () => {
  const engine = game()
  engine.runEffect('create(penny, zone(deck, ada), n: 3)', 'ada')
  engine.runEffect('create(manor, zone(supply, manor), n: 2)', 'ada')
  assert.deepEqual(ids(engine, 'deck:ada'), ['penny#1', 'penny#2', 'penny#3'])
  assert.deepEqual(ids(engine, 'supply:manor'), ['manor#1', 'manor#2'])
  const card = engine.getState().entities.get('penny#2')!
  assert.equal(card.owner, 'ada')
  assert.equal(card.props['template'], 'penny')
  assert.equal(card.props['coins'], 1)
  assert.equal(engine.getState().entities.get('manor#1')!.owner, null)
  // ids keep counting per row
  engine.runEffect('create(penny, zone(discard, bea), n: 1)', 'ada')
  assert.deepEqual(ids(engine, 'discard:bea'), ['penny#4'])
  assert.throws(() => engine.runEffect('create(missing, zone(deck, ada), n: 1)', 'ada'), /unknown entity type or table row/)
})

test('templates(tag) and owned_by()/contents()/is_empty() answer queries', () => {
  const engine = game()
  engine.runEffect('create(penny, zone(deck, ada), n: 2)', 'ada')
  engine.runEffect('create(manor, zone(hand, ada), n: 1)', 'ada')
  engine.runEffect('create(manor, zone(supply, manor), n: 2)', 'ada')
  const q = (src: string) => engine.runEffect(src, 'ada').value
  assert.equal(q('count(templates())'), 3)
  assert.equal(q('count(templates(supply))'), 2)
  assert.equal(q('count(templates(starting))'), 1)
  assert.equal(q('count(contents(zone(deck)))'), 2)
  assert.equal(q('count(owned_by(ada))'), 3)
  assert.equal(q('count(owned_by(bea))'), 0)
  assert.equal(q('sum(owned_by(ada), c => c.props.vp)'), 3)
  assert.equal(q('is_empty(zone(deck, bea))'), true)
  assert.equal(q('is_empty(zone(deck, ada))'), false)
})

test("draw reshuffles the same seat's discard when its deck runs dry", () => {
  const engine = game()
  engine.runEffect('create(penny, zone(deck, ada), n: 1)', 'ada')
  engine.runEffect('create(manor, zone(discard, ada), n: 3)', 'ada')
  engine.runEffect('create(penny, zone(discard, bea), n: 1)', 'ada')

  engine.runEffect('draw(zone(deck), zone(hand), 3)', 'ada')

  assert.equal(ids(engine, 'hand:ada').length, 3)
  assert.equal(ids(engine, 'deck:ada').length, 1, 'one card drawn, three reshuffled in, two taken')
  assert.equal(ids(engine, 'discard:ada').length, 0)
  for (const id of ids(engine, 'deck:ada')) {
    assert.equal(engine.getState().entities.get(id)!.owner, 'ada', 'reshuffled cards stay with their seat')
  }
  assert.deepEqual(ids(engine, 'discard:bea'), ['penny#2'], "Bea's pile is untouched")
  for (const id of ids(engine, 'hand:ada')) {
    assert.equal(engine.getState().entities.get(id)!.owner, 'ada')
  }
  assert.ok(engine.getState().log.some((e) => e.type === 'deck_shuffled'))
})

test('move into a seat zone hands the card to that seat; a shared pile clears the owner', () => {
  const engine = game()
  engine.runEffect('create(manor, zone(supply, manor), n: 1)', 'ada')
  engine.runEffect("move('manor#1', zone(discard, bea))", 'ada')
  assert.equal(engine.getState().entities.get('manor#1')!.owner, 'bea')
  engine.runEffect("move('manor#1', zone(supply, manor))", 'ada')
  assert.equal(engine.getState().entities.get('manor#1')!.owner, null, 'a declared shared pile has no owner')
})

test("player views redact per-seat instances (hand:ada is Ada's alone)", () => {
  const engine = game()
  engine.runEffect('create(manor, zone(hand, ada), n: 1)', 'ada')
  engine.runEffect('create(penny, zone(deck, ada), n: 1)', 'ada')
  engine.runEffect('create(penny, zone(discard, ada), n: 1)', 'ada')
  const def = emptyDefinition({ spaceDefinitions: spaces })
  const mine = buildPlayerView(engine.getState(), def, 'ada')
  const theirs = buildPlayerView(engine.getState(), def, 'bea')
  assert.equal(mine.spaces['hand:ada']!.entities[0]!.revealed, true)
  assert.equal(theirs.spaces['hand:ada']!.entities[0]!.revealed, false)
  assert.equal(theirs.spaces['hand:ada']!.count, 1)
  assert.equal(mine.spaces['deck:ada']!.entities[0]!.revealed, false, 'decks are hidden even from the owner')
  assert.equal(theirs.spaces['discard:ada']!.entities[0]!.revealed, true, 'discards are public')
})

test("apply(card) runs the table row's compiled effect for a live card", () => {
  const engine = game()
  engine.runEffect('create(bonus, zone(hand, ada), n: 1)', 'ada')
  engine.setBinding('current_player', 'ada')
  engine.runEffect("apply('bonus#1')", 'ada')
  assert.equal(engine.getStat('ada', 'boost'), 2)
})

// --- bot hints on choose() and window actions --------------------------------

const BOT_YAML = `
game: Hints
players: { min: 1, max: 1 }
windows:
  shop: { open_to: current_player, closes_when: one_pass }
spaces:
  hand: { per: player, type: hand, visibility: owner }
flow:
  - phase: setup
    do:
      - "create(tasty, zone(hand, ada), n: 1)"
      - "create(plain, zone(hand, ada), n: 1)"
      - "create(rotten, zone(hand, ada), n: 1)"
  - phase: main
    order: clockwise
    turn:
      - step: open
        do: "open_window(shop)"
      - step: declare
        options:
          - eat:
              timing: shop
              bot: { weight: "if(gt(count(contents(zone(hand))), 2), 50, 0)" }
              do:
                bind: food
                from: "choose(contents(zone(hand)), weight: c => c.props.appeal)"
                then: "move(food, eaten)"
          - nap:
              timing: shop
              bot: { weight: 0 }
              do: "fizzle()"
      - step: done
        do: "end_game(null)"
`

function hintsGame(): FlowGame {
  const { definition } = loadGameYamlText(BOT_YAML, 'hints.yaml')
  definition.entityTemplates = [
    { id: 'tasty', type: 'card', tags: [], copies: 1, props: { name: 'Tasty', appeal: 9 } },
    { id: 'plain', type: 'card', tags: [], copies: 1, props: { name: 'Plain', appeal: 1 } },
    { id: 'rotten', type: 'card', tags: [], copies: 1, props: { name: 'Rotten', appeal: 0 } },
  ]
  return new FlowGame({ definition, seed: 'h', players: [{ id: 'ada', name: 'Ada', kind: 'bot' }] })
}

test('window actions carry evaluated bot.weight; choose() carries a per-item weight', () => {
  const game = hintsGame()
  const first = game.start().pendingDecision!
  const weights = Object.fromEntries((first.options ?? []).map((o) => [String(o.value), o.weight]))
  assert.deepEqual(weights, { eat: 50, nap: 0, pass: undefined })

  const bot = weightedBot({ mode: 'best' })
  assert.equal(bot(null, first), 'eat')
  const pick = game.submit({ type: 'answer', id: first.id, player: 'ada', value: 'eat' }).pendingDecision!
  const food = Object.fromEntries((pick.options ?? []).map((o) => [o.label, o.weight]))
  assert.deepEqual(food, { Tasty: 9, Plain: 1, Rotten: 0 })
  assert.equal(bot(null, pick), 'tasty#1')
})
