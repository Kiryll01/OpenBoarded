import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { getPrimitive } from '../primitives/registry.js'
import { buildSandboxContext } from './api.js'
import { loadPack, runPackScripts, PackError } from '../pack/load.js'

// ---------------------------------------------------------------------------
// Direct sandbox context tests
// ---------------------------------------------------------------------------

test('buildSandboxContext exposes definePrimitive, getSpace, getEntity, getStat, getPlayer, onEvent', () => {
  const ctx = buildSandboxContext()
  assert.equal(typeof ctx.definePrimitive, 'function')
  assert.equal(typeof ctx.getSpace, 'function')
  assert.equal(typeof ctx.getEntity, 'function')
  assert.equal(typeof ctx.getStat, 'function')
  assert.equal(typeof ctx.getPlayer, 'function')
  assert.equal(typeof ctx.onEvent, 'function')
})

test('definePrimitive in sandbox context registers a primitive', () => {
  const ctx = buildSandboxContext()
  ctx.definePrimitive({
    name: 'sandbox:test-primitive-direct',
    params: {},
    returns: { kind: 'any' },
    run() { return 42 },
  })
  const registered = getPrimitive('sandbox:test-primitive-direct')
  assert.ok(registered, 'primitive should be in the global registry')
  assert.equal(registered!.name, 'sandbox:test-primitive-direct')
})

test('getStat returns 0 when no state is provided', () => {
  const ctx = buildSandboxContext()
  assert.equal(ctx.getStat('some-entity', 'hp'), 0)
})

test('getSpace, getEntity, getPlayer return null when no state is provided', () => {
  const ctx = buildSandboxContext()
  assert.equal(ctx.getSpace('s1'), null)
  assert.equal(ctx.getEntity('e1'), null)
  assert.equal(ctx.getPlayer('p1'), null)
})

// ---------------------------------------------------------------------------
// runPackScripts sandbox isolation tests
// ---------------------------------------------------------------------------

function makePackDir(scripts: Record<string, string>): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'ob-sandbox-'))
  const scriptNames = Object.keys(scripts)
  writeFileSync(
    path.join(dir, 'pack.yaml'),
    [
      'id: sandbox-test',
      'name: Sandbox Test',
      'version: 1.0.0',
      'engine: ">=0.0.1 <0.2.0"',
      'entry: game.yaml',
      'scripts:',
      ...scriptNames.map((n) => `  - ${n}`),
    ].join('\n'),
    'utf8',
  )
  for (const [name, source] of Object.entries(scripts)) {
    writeFileSync(path.join(dir, name), source, 'utf8')
  }
  return dir
}

test('runPackScripts: a script that calls definePrimitive succeeds', () => {
  const dir = makePackDir({
    'prim.js': `
definePrimitive({
  name: 'sandbox:via-script',
  params: {},
  returns: { kind: 'any' },
  run: function() { return 'hello' }
})
`,
  })
  const pack = loadPack(dir, '0.0.1')
  assert.doesNotThrow(() => runPackScripts(pack))
  assert.ok(getPrimitive('sandbox:via-script'))
})

test('runPackScripts: a script that accesses an undefined engine global fails with PackError', () => {
  const dir = makePackDir({
    'bad.js': `var s = GameState`, // GameState is not in the sandbox context
  })
  const pack = loadPack(dir, '0.0.1')
  assert.throws(
    () => runPackScripts(pack),
    (err: unknown) => err instanceof PackError && /GameState/.test((err as PackError).message),
  )
})

test('runPackScripts: a script that tries to use require fails with PackError', () => {
  const dir = makePackDir({
    'bad-require.js': `var core = require('@boardsmith/core')`,
  })
  const pack = loadPack(dir, '0.0.1')
  assert.throws(
    () => runPackScripts(pack),
    (err: unknown) => err instanceof PackError,
  )
})

test('runPackScripts: a script that tries to use import fails with PackError', () => {
  const dir = makePackDir({
    // import declarations are a SyntaxError in vm (non-module context)
    'bad-import.js': `import { createEngine } from '@boardsmith/core'`,
  })
  const pack = loadPack(dir, '0.0.1')
  assert.throws(
    () => runPackScripts(pack),
    (err: unknown) => err instanceof PackError,
  )
})

test('runPackScripts: a script that accesses process is blocked', () => {
  const dir = makePackDir({
    'bad-process.js': `var v = process.version`,
  })
  const pack = loadPack(dir, '0.0.1')
  assert.throws(
    () => runPackScripts(pack),
    (err: unknown) => err instanceof PackError,
  )
})

test('runPackScripts: onEvent and read-only accessors are available in script', () => {
  const dir = makePackDir({
    'ok.js': `
onEvent('turn_ended', function(payload) {})
var sp = getSpace('any-id')
var en = getEntity('any-id')
var pl = getPlayer('any-id')
var st = getStat('any-id', 'hp')
`,
  })
  const pack = loadPack(dir, '0.0.1')
  assert.doesNotThrow(() => runPackScripts(pack))
})
