import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { loadGameYamlSync } from '../loader.js'
import { loadYamlTable, titleFromId } from './load.js'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../')
const dungeonDir = path.join(repoRoot, 'games', 'dungeon-crawl-like')

test('titleFromId drops class/race noise words', () => {
  assert.equal(titleFromId('class_wizard'), 'Wizard')
  assert.equal(titleFromId('cave_slime'), 'Cave Slime')
})

test('loadYamlTable applies schema defaults and keeps nested data opaque', () => {
  const file = path.join(dungeonDir, 'cards', 'doors.yaml')
  const rows = loadYamlTable(
    file,
    {
      type: 'card',
      props: {
        type: { type: 'string', required: true },
        deck: { type: 'string', required: true },
        copies: { type: 'number', default: 1 },
        bonus: { type: 'number', default: 0 },
        vs: { type: 'list', default: [] },
        bad_stuff: { type: 'object' },
        cannot: { type: 'object', default: { class: [], race: [] } },
      },
    },
    { defaults: { deck: 'door' } },
  )
  assert.ok(rows.length >= 10)
  const slime = rows.find((r) => r.id === 'cave_slime')
  assert.ok(slime)
  assert.equal(slime!.type, 'card')
  assert.equal(slime!.props['deck'], 'door')
  assert.equal(slime!.props['type'], 'monster')
  assert.equal(slime!.copies, 3)
  assert.deepEqual(slime!.props['bad_stuff'], { type: 'lose_levels', n: 1 })
})

test('door and treasure catalogs load via game.yaml schema', () => {
  const { definition } = loadGameYamlSync(dungeonDir)
  const cards = definition.entityTemplates.filter((t) => t.type === 'card')
  const doors = cards.filter((t) => t.props['deck'] === 'door')
  const loot = cards.filter((t) => t.props['deck'] === 'treasure')
  const types = new Set(doors.map((t) => String(t.props['type'])))
  assert.ok(types.has('monster'))
  assert.ok(types.has('curse'))
  assert.ok(types.has('class'))
  assert.ok(types.has('race'))
  assert.ok(types.has('wandering_monster'))
  assert.ok(types.has('enhancer'))
  assert.equal(doors.filter((t) => t.props['type'] === 'class').length, 4)
  assert.equal(doors.filter((t) => t.props['type'] === 'race').length, 4)
  assert.ok(doors.filter((t) => t.props['type'] === 'monster').length >= 10)
  assert.ok(loot.some((t) => t.props['type'] === 'item' && t.props['slot'] === 'hands'))
  assert.ok(loot.some((t) => t.props['type'] === 'item' && t.props['big'] === true))
  assert.ok(loot.some((t) => t.props['type'] === 'one_shot'))
  assert.ok(loot.some((t) => t.props['type'] === 'go_up_a_level'))
  const doorCopies = doors.reduce((n, t) => n + t.copies, 0)
  const lootCopies = loot.reduce((n, t) => n + t.copies, 0)
  assert.ok(doorCopies >= 40, `door copies ${doorCopies}`)
  assert.ok(lootCopies >= 30, `treasure copies ${lootCopies}`)
})

test('loadGameYaml fills spaces, stats, rules, entities, and end AST', () => {
  const { definition } = loadGameYamlSync(dungeonDir)
  assert.ok(definition.spaceDefinitions.some((s) => s.id === 'door_deck' && s.type === 'deck'))
  const doorDeck = definition.spaceDefinitions.find((s) => s.id === 'door_deck')
  assert.equal(doorDeck?.refillFrom, 'door_discard')
  assert.ok(definition.spaceDefinitions.some((s) => s.id === 'hand' && s.per === 'player'))
  assert.ok(definition.statDefinitions.some((s) => s.id === 'level'))
  assert.ok(definition.ruleDefinitions.some((r) => r.id === 'hand_limit' && r.default === 5))
  assert.ok(definition.entityTypes['card'])
  assert.ok(definition.entityTemplates.length >= 40)
  assert.notEqual(definition.endCondition, undefined)
  assert.equal(definition.endCondition.kind, 'literal')
  assert.equal(typeof (definition.endCondition as { value: unknown }).value, 'string')
})
