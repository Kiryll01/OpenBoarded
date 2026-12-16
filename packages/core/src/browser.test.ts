/**
 * BOO-336: the browser entry reaches no Node module and no pack-script
 * sandbox, and plays a game from text in memory.
 */

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import * as browser from './browser.js'
import { isLoadError, loadFlowGameYamlText, memoryFiles, FlowGame } from './browser.js'

const SRC = path.dirname(fileURLToPath(import.meta.url))
/** The only packages the browser entry may import at runtime. */
const ALLOWED_PACKAGES = new Set(['yaml'])

/** Runtime (not type-only) import specifiers of a TypeScript source file. */
function runtimeImports(source: string): string[] {
  const out: string[] = []
  const re = /\b(import|export)\s+(type\s+)?([^'";]*?\s+from\s+)?['"]([^'"]+)['"]/g
  for (const m of source.matchAll(re)) {
    if (m[2]) continue // import type / export type: erased
    out.push(m[4]!)
  }
  for (const m of source.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)) out.push(m[1]!)
  return out
}

function walk(entry: string): { files: Set<string>; packages: Map<string, string> } {
  const files = new Set<string>()
  const packages = new Map<string, string>()
  const queue = [entry]
  while (queue.length > 0) {
    const file = queue.pop()!
    if (files.has(file)) continue
    files.add(file)
    for (const spec of runtimeImports(readFileSync(file, 'utf8'))) {
      if (spec.startsWith('.')) {
        queue.push(path.resolve(path.dirname(file), spec.replace(/\.js$/, '.ts')))
      } else if (!packages.has(spec)) {
        packages.set(spec, path.relative(SRC, file))
      }
    }
  }
  return { files, packages }
}

test('the browser entry imports no node:*, typescript or quickjs-emscripten', () => {
  const { files, packages } = walk(path.join(SRC, 'browser.ts'))
  assert.ok(files.size > 50, `walked ${files.size} files`)
  const bad = [...packages].filter(([spec]) => !ALLOWED_PACKAGES.has(spec))
  assert.deepEqual(bad, [], `forbidden imports (package, first importer): ${JSON.stringify(bad)}`)
  for (const f of files) {
    const rel = path.relative(SRC, f).replace(/\\/g, '/')
    assert.ok(!rel.startsWith('node/') && !rel.startsWith('sandbox/'), `reaches ${rel}`)
    assert.ok(!/\.test\.ts$/.test(rel), `reaches a test file ${rel}`)
  }
})

const GAME = `
game: Two Places
players: { min: 1, max: 1 }

board:
  type: graph
  nodes:
    - { id: port, name: Lotar port }
    - { id: relay, name: Relay station }
  edges:
    - [port, relay]

entities:
  hero:
    props: {}
  note:
    props:
      text: { type: string }
    tables: [cards/notes.yaml]

flow:
  - phase: setup
    do:
      - "forEach(players(), p => create(hero, port, owner: p))"
  - phase: main
    order: clockwise
    turn:
      - step: travel
        do:
          bind: dest
          from: "choose(neighbors(where(hero)), prompt: 'Travel to')"
          then:
            - "move(first(owned_by(current_player, hero)), dest)"
            - "log('{} travels to {}', current_player, dest)"
`

const NOTES = `
- id: signal
  text: A faint signal
`

test('a game plays from text in memory, tables from memoryFiles', () => {
  const { definition } = loadFlowGameYamlText(GAME, 'game.yaml', {
    files: memoryFiles({ 'cards/notes.yaml': NOTES }),
  })
  assert.deepEqual(
    definition.entityTemplates.map((t) => t.id),
    ['signal'],
  )
  const game = new FlowGame({
    definition,
    seed: 's',
    players: [{ id: 'p1', name: 'Ilen', kind: 'human' }],
  })
  let r = game.start()
  for (let i = 0; i < 3; i++) r = game.submit(r.pendingDecision!.options![0]!.value)
  assert.match(game.log.join('\n'), /travels to relay/)
  assert.match(game.log.join('\n'), /travels to port/)
})

test('without file access a table is a readable load error', () => {
  assert.throws(
    () => loadFlowGameYamlText(GAME, 'game.yaml'),
    (e: unknown) =>
      isLoadError(e) && e.errors.some((d) => /cards\/notes\.yaml: no file access/.test(d.message)),
  )
})

// Last: importing the Node entry installs node:fs as the default file access.
test('the Node entry is a superset of the browser entry', async () => {
  const node = await import('./index.js')
  for (const name of Object.keys(browser)) assert.ok(name in node, name)
  for (const name of ['loadGameYaml', 'loadPack', 'createGameFromPack', 'PackSandbox']) {
    assert.ok(name in node && !(name in browser), name)
  }
})
