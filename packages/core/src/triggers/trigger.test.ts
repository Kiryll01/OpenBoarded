import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Effect, Entity, Trigger } from '../types/concepts.js'
import { emptyDefinition } from '../definition.js'
import { createEngine } from '../engine.js'
import '../primitives/builtins.js'

// Build a `gain` effect AST: gain(target=entityId, stat=statName, amount=n)
function gainEffect(entityId: string, stat: string, amount: number): Effect {
  return {
    kind: 'call',
    name: 'gain',
    args: {
      target: { kind: 'literal', value: entityId },
      stat: { kind: 'literal', value: stat },
      amount: { kind: 'literal', value: amount },
    },
    positional: [],
  }
}

function makeTrigger(overrides: Partial<Trigger> & Pick<Trigger, 'on' | 'effect'>): Trigger {
  return {
    id: overrides.id ?? 'test-trigger',
    on: overrides.on,
    when: overrides.when ?? null,
    mode: overrides.mode ?? 'after',
    effect: overrides.effect,
    source: overrides.source ?? 'game',
  }
}

const PLAYERS = [{ id: 'p1', name: 'Alice' }]

function heroEntity(space = 'field'): Entity {
  return { id: 'hero', type: 'hero', tags: [], props: {}, space, owner: 'p1' }
}

test('on trigger fires after matching event', () => {
  const trigger = makeTrigger({
    on: 'entity_moved',
    mode: 'after',
    effect: gainEffect('hero', 'hp', 7),
  })

  const engine = createEngine(emptyDefinition({ triggers: [trigger] }))
  engine.startGame(PLAYERS)
  engine.addEntity(heroEntity())

  // entity_moved fires when addEntity emits entity_created... let's emit one manually
  engine.runEffect('move(hero, discard)', 'p1')

  const state = engine.getState()
  // trigger should have added hp +7 modifier
  const hpMod = state.modifiers.find((m) => m.statId === 'hp' && m.value === 7)
  assert.ok(hpMod, 'expected hp+7 modifier from on trigger')
})

test('instead trigger cancels and replaces the event', () => {
  const trigger = makeTrigger({
    id: 'flee-reroll',
    on: 'entity_moved',
    mode: 'instead',
    effect: gainEffect('hero', 'armor', 99),
  })

  const engine = createEngine(emptyDefinition({ triggers: [trigger] }))
  engine.startGame(PLAYERS)
  engine.addEntity(heroEntity('field'))

  // move hero to another space — instead trigger should cancel the move
  engine.runEffect('move(hero, bench)', 'p1')

  const state = engine.getState()
  const hero = state.entities.get('hero')
  // entity should NOT have moved (instead trigger cancelled entity_moved)
  assert.equal(hero?.space, 'field', 'hero should still be at field — move was cancelled')
  // instead trigger's effect should have run
  const armorMod = state.modifiers.find((m) => m.statId === 'armor' && m.value === 99)
  assert.ok(armorMod, 'expected armor+99 modifier from instead trigger')
})

test('chain: trigger A fires event that triggers B', () => {
  // Trigger A fires on entity_moved → gain hp+10 → emits stat_modified
  const triggerA = makeTrigger({
    id: 'trigger-a',
    on: 'entity_moved',
    mode: 'after',
    effect: gainEffect('hero', 'hp', 10),
  })

  // Trigger B fires on stat_modified → gain armor+5 → emits another stat_modified
  // (won't recurse: re-entrancy guard prevents B from firing on its own stat_modified)
  const triggerB = makeTrigger({
    id: 'trigger-b',
    on: 'stat_modified',
    mode: 'after',
    effect: gainEffect('hero', 'armor', 5),
  })

  const engine = createEngine(emptyDefinition({ triggers: [triggerA, triggerB] }))
  engine.startGame(PLAYERS)
  engine.addEntity(heroEntity('field'))

  engine.runEffect('move(hero, bench)', 'p1')

  const state = engine.getState()
  const hpMod = state.modifiers.find((m) => m.statId === 'hp' && m.value === 10)
  const armorMod = state.modifiers.find((m) => m.statId === 'armor' && m.value === 5)
  assert.ok(hpMod, 'trigger A should have added hp+10 (chain step 1)')
  assert.ok(armorMod, 'trigger B should have added armor+5 (chain step 2)')
})

test('entity trigger is inactive when entity is in discard', () => {
  const trigger = makeTrigger({
    id: 'entity-trigger',
    on: `custom:dungeon_entered`,
    mode: 'after',
    effect: gainEffect('hero', 'bonus', 3),
    source: 'dungeon_card',  // this is the entity that owns the trigger
  })

  const engine = createEngine(emptyDefinition({ triggers: [trigger] }))
  engine.startGame(PLAYERS)
  // Add the source entity (dungeon_card) in play
  engine.addEntity({ id: 'dungeon_card', type: 'card', tags: [], props: {}, space: 'play_area', owner: null })
  engine.addEntity(heroEntity())

  // Trigger should fire while dungeon_card is in play
  engine.emitCustom('dungeon_entered')
  const state1 = engine.getState()
  const bonus1 = state1.modifiers.filter((m) => m.statId === 'bonus').length
  assert.equal(bonus1, 1, 'trigger should fire once while card is in play')

  // Move dungeon_card to discard
  engine.runEffect('move(dungeon_card, discard)', 'p1')

  // Trigger should NOT fire now
  engine.emitCustom('dungeon_entered')
  const state2 = engine.getState()
  const bonus2 = state2.modifiers.filter((m) => m.statId === 'bonus').length
  assert.equal(bonus2, 1, 'trigger should not fire after card is discarded')
})
