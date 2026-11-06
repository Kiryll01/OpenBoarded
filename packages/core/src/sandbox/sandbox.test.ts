import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { getPrimitive } from '../primitives/registry.js'
import { loadPack, runPackScripts, PackError } from '../pack/load.js'
import { sandboxRegisteredRules } from './api.js'
import { PackSandbox } from './pack-sandbox.js'

// ---------------------------------------------------------------------------
// Helpers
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

// ---------------------------------------------------------------------------
// runPackScripts: registration through the sandbox
// ---------------------------------------------------------------------------

test('runPackScripts: a TypeScript script that calls definePrimitive registers it', async () => {
  const dir = makePackDir({
    'prim.ts': `
import { definePrimitive } from '@boardsmith/core'

definePrimitive({
  name: 'sandbox:via-script-ts',
  params: {},
  returns: { kind: 'any' },
  run: (args: { value?: unknown }) => args.value ?? 'hello',
})
`,
  })
  const pack = loadPack(dir, '0.0.1')
  const scripts = await runPackScripts(pack)
  try {
    const registered = getPrimitive('sandbox:via-script-ts')
    assert.ok(registered, 'primitive should be in the global registry')
    // The registered run forwards into the box with the engine args.
    assert.equal(registered!.run({} as never, { value: 'world' }), 'world')
    assert.equal(registered!.run({} as never, {}), 'hello')
  } finally {
    scripts.dispose()
  }
})

test('runPackScripts: defineRule registrations are collected, run stays in the box', async () => {
  const dir = makePackDir({
    'rule.ts': `
import { defineRule } from '@boardsmith/core'

defineRule({
  name: 'sandbox:rule-even',
  params: { n: { type: { kind: 'number' } } },
  returns: { kind: 'boolean' },
  run: (args: { n: number }) => args.n % 2 === 0,
})
`,
  })
  const pack = loadPack(dir, '0.0.1')
  const scripts = await runPackScripts(pack)
  try {
    const rule = sandboxRegisteredRules.get('sandbox:rule-even')
    assert.ok(rule, 'rule should be collected')
    assert.equal(rule!.invoke([{ n: 4 }]), true)
    assert.equal(rule!.invoke([{ n: 3 }]), false)
  } finally {
    scripts.dispose()
    sandboxRegisteredRules.delete('sandbox:rule-even')
  }
})

test('runPackScripts: registrations can be routed to a custom callback (per-pack scope seam)', async () => {
  const dir = makePackDir({
    'prim.ts': `
import { definePrimitive } from '@boardsmith/core'
definePrimitive({ name: 'sandbox:scoped', params: {}, returns: { kind: 'any' }, run: () => 1 })
`,
  })
  const pack = loadPack(dir, '0.0.1')
  const seen: Array<{ kind: string; name: string; meta: Record<string, unknown> }> = []
  const scripts = await runPackScripts(pack, {
    register: (kind, name, meta, _invoke) => {
      seen.push({ kind, name, meta })
    },
  })
  try {
    assert.deepEqual(
      seen.map((s) => s.name),
      ['sandbox:scoped'],
    )
    assert.equal(getPrimitive('sandbox:scoped'), undefined, 'must not touch the global registry')
  } finally {
    scripts.dispose()
  }
})

test('runPackScripts: a script that uses require fails with PackError', async () => {
  const dir = makePackDir({
    'bad-require.js': `var core = require('@boardsmith/core')`,
  })
  const pack = loadPack(dir, '0.0.1')
  await assert.rejects(() => runPackScripts(pack), (err: unknown) => err instanceof PackError)
})

test('runPackScripts: a script that imports outside the facade fails with PackError', async () => {
  const dir = makePackDir({
    'bad-import.ts': `import { readFileSync } from 'node:fs'\nexport const x = readFileSync`,
  })
  const pack = loadPack(dir, '0.0.1')
  await assert.rejects(
    () => runPackScripts(pack),
    (err: unknown) => err instanceof PackError && /not allowed|not defined/.test((err as PackError).message),
  )
})

test('runPackScripts: a script that accesses process fails with PackError', async () => {
  const dir = makePackDir({
    'bad-process.ts': `export const v = (globalThis as any).process.exit(1)`,
  })
  const pack = loadPack(dir, '0.0.1')
  await assert.rejects(() => runPackScripts(pack), (err: unknown) => err instanceof PackError)
})

test('runPackScripts: relative imports between pack scripts work (./helper.js -> helper.ts)', async () => {
  const dir = makePackDir({
    'index.ts': `
import { meaning } from './helper.js'
import { definePrimitive } from '@boardsmith/core'
definePrimitive({ name: 'sandbox:rel-import', params: {}, returns: { kind: 'number' }, run: () => meaning() })
`,
    'helper.ts': `export function meaning(): number { return 42 }`,
  })
  const pack = loadPack(dir, '0.0.1')
  const scripts = await runPackScripts(pack)
  try {
    assert.equal(getPrimitive('sandbox:rel-import')!.run({} as never, {}), 42)
  } finally {
    scripts.dispose()
  }
})

// ---------------------------------------------------------------------------
// PackSandbox: exports, snapshots
// ---------------------------------------------------------------------------

test('PackSandbox: entry exports are callable with plain-data args', async () => {
  const sb = await PackSandbox.load('file:///t/index.ts', {
    tsModules: {
      'file:///t/index.ts': `
export function add(a: number, b: number): number { return a + b }
export const version = 3
`,
    },
  })
  try {
    assert.deepEqual(sb.exportNames().sort(), ['add', 'version'])
    assert.equal(sb.hasExport('add'), true)
    assert.equal(sb.hasExport('missing'), false)
    assert.equal(sb.callExport('add', [2, 40]), 42)
  } finally {
    sb.dispose()
  }
})

test('PackSandbox: snapshot is cached per version and readable via getSnapshot()', async () => {
  const sb = await PackSandbox.load('file:///t/index.ts', {
    tsModules: {
      'file:///t/index.ts': `
import { getSnapshot } from '@boardsmith/core'
export function turn(): number { return (getSnapshot() as { turn: number }).turn }
`,
    },
  })
  try {
    sb.setSnapshot('state-v1', { turn: 7 })
    assert.equal(sb.callExport('turn', []), 7)
    sb.setSnapshot('state-v1', { turn: 7 }) // same version: skipped entirely
    assert.equal(sb.callExport('turn', []), 7)
    sb.setSnapshot('state-v2', { turn: 8 })
    assert.equal(sb.callExport('turn', []), 8)
  } finally {
    sb.dispose()
  }
})

test('PackSandbox: guest code has no Date or Math.random', async () => {
  const sb = await PackSandbox.load('file:///t/index.ts', {
    tsModules: {
      'file:///t/index.ts': `
export function probe(): unknown {
  return { date: typeof Date, random: typeof Math.random, process: typeof (globalThis as any).process }
}
`,
    },
  })
  try {
    assert.deepEqual(sb.callExport('probe', []), {
      date: 'undefined',
      random: 'undefined',
      process: 'undefined',
    })
  } finally {
    sb.dispose()
  }
})
