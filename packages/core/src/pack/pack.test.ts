import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { loadPack, PackError } from './load.js'
import { satisfies } from './semver.js'

test('semver ranges: exact, caret, and comparator lists', () => {
  assert.equal(satisfies('0.0.1', '0.0.1'), true)
  assert.equal(satisfies('0.0.2', '0.0.1'), false)
  assert.equal(satisfies('0.0.1', '>=0.0.1 <0.2.0'), true)
  assert.equal(satisfies('0.1.9', '>=0.0.1 <0.2.0'), true)
  assert.equal(satisfies('0.2.0', '>=0.0.1 <0.2.0'), false)
  assert.equal(satisfies('0.2.3', '^0.2.3'), true)
  assert.equal(satisfies('0.2.9', '^0.2.3'), true)
  assert.equal(satisfies('0.3.0', '^0.2.3'), false)
  assert.equal(satisfies('1.2.3', '^1.2.3'), true)
  assert.equal(satisfies('2.0.0', '^1.2.3'), false)
})

test('loadPack reads pack.yaml and rejects incompatible engine ranges', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ob-pack-'))
  writeFileSync(
    path.join(dir, 'pack.yaml'),
    [
      'id: sample',
      'name: Sample',
      'version: 1.0.0',
      'engine: ">=0.0.1 <0.2.0"',
      'entry: game.yaml',
      'scripts:',
      '  - scripts/index.ts',
    ].join('\n'),
    'utf8',
  )
  const loaded = loadPack(dir, '0.0.1')
  assert.equal(loaded.manifest.id, 'sample')
  assert.equal(loaded.scriptPaths[0], path.join(dir, 'scripts', 'index.ts'))
  assert.throws(() => loadPack(dir, '0.2.0'), PackError)
})

test('reference dungeon pack loads against this engine', () => {
  const here = path.dirname(fileURLToPath(import.meta.url))
  const packDir = path.resolve(here, '../../../../games/dungeon-crawl-like')
  const loaded = loadPack(packDir)
  assert.equal(loaded.manifest.id, 'dungeon-crawl-like')
  assert.ok(loaded.scriptPaths.length >= 1)
})
