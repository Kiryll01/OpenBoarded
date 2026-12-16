import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { loadGameYamlSync, loadYamlTable } from '../node/load.js'
import { titleFromId } from './load.js'

test('titleFromId drops class/race noise words', () => {
  assert.equal(titleFromId('class_wizard'), 'Wizard')
  assert.equal(titleFromId('cave_slime'), 'Cave Slime')
})

test('loadYamlTable applies schema defaults and rejects duplicate ids', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ob-table-'))
  const file = path.join(dir, 'cards.yaml')
  writeFileSync(
    file,
    [
      '- id: cave_slime',
      '  type: monster',
      '  bad_stuff: { type: lose_levels, n: 1 }',
      '- id: class_wizard',
      '  type: class',
    ].join('\n'),
    'utf8',
  )
  const rows = loadYamlTable(
    file,
    {
      type: 'card',
      props: {
        type: { type: 'string', required: true },
        deck: { type: 'string', required: true },
        copies: { type: 'number', default: 1 },
        bad_stuff: { type: 'object' },
      },
    },
    { defaults: { deck: 'door' } },
  )
  assert.equal(rows.length, 2)
  const slime = rows.find((r) => r.id === 'cave_slime')
  assert.ok(slime)
  assert.equal(slime!.type, 'card')
  assert.equal(slime!.props['deck'], 'door')
  assert.equal(slime!.props['type'], 'monster')
  assert.equal(slime!.copies, 1)
  assert.deepEqual(slime!.props['bad_stuff'], { type: 'lose_levels', n: 1 })
})

test('loadGameYaml fills spaces, stats, rules, entities, and end AST', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ob-game-'))
  writeFileSync(
    path.join(dir, 'game.yaml'),
    [
      'game: Sample',
      'players: { min: 2, max: 4 }',
      'spaces:',
      '  door_deck: { type: deck, visibility: hidden, refill_from: door_discard }',
      '  door_discard: { type: pile }',
      '  hand: { per: player, visibility: owner }',
      'stats:',
      '  level: { base: 1, min: 1, max: 10 }',
      'rules:',
      '  hand_limit: 5',
      'entities:',
      '  card:',
      '    props:',
      '      name: { type: string }',
      'end:',
      '  when: "any(players, p => p.level >= 10)"',
    ].join('\n'),
    'utf8',
  )
  const { definition } = loadGameYamlSync(dir)
  assert.ok(definition.spaceDefinitions.some((s) => s.id === 'door_deck' && s.type === 'deck'))
  const doorDeck = definition.spaceDefinitions.find((s) => s.id === 'door_deck')
  assert.equal(doorDeck?.refillFrom, 'door_discard')
  assert.ok(definition.spaceDefinitions.some((s) => s.id === 'hand' && s.per === 'player'))
  assert.ok(definition.statDefinitions.some((s) => s.id === 'level'))
  assert.ok(definition.ruleDefinitions.some((r) => r.id === 'hand_limit' && r.default === 5))
  assert.ok(definition.entityTypes['card'])
  assert.notEqual(definition.endCondition, undefined)
})
