/**
 * TS-in-sandbox equivalence test (BOO-185): a rail-links-style claim
 * predicate, written in TypeScript, must return identical results inside the
 * QuickJS box and in trusted in-process execution.
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import ts from 'typescript'
import { PackSandbox, transpileForSandbox } from './pack-sandbox.js'

// The claim-predicate shape from packs/games/rail-links/game.yaml: a route is
// claimable when nobody owns it, you have the trains, and you can pay its
// length in cards of one color (any single color for gray routes).
const PREDICATE_TS = `
interface Edge { id: string; length: number; color: string | null; owner: string | null; points: number }
interface Card { color: string }
export interface ClaimInput { edges: Edge[]; hand: Card[]; trainsLeft: number; wild: string }

function canPay(length: number, hand: Card[], color: string | null, wild: string): boolean {
  if (color === null) {
    const counts: Record<string, number> = {}
    for (const c of hand) counts[c.color] = (counts[c.color] ?? 0) + 1
    return Object.entries(counts).some(([k, n]) => k !== wild && n + (counts[wild] ?? 0) >= length)
  }
  let n = 0
  for (const c of hand) if (c.color === color || c.color === wild) n++
  return n >= length
}

export function claimable(input: ClaimInput): string[] {
  const out: string[] = []
  for (const e of input.edges) {
    if (e.owner === null && input.trainsLeft >= e.length && canPay(e.length, input.hand, e.color, input.wild)) {
      out.push(e.id)
    }
  }
  return out
}

export function scoreRoutes(input: ClaimInput): Record<string, number> {
  const out: Record<string, number> = {}
  for (const e of input.edges) {
    const open = e.owner === null
    const affordable = input.trainsLeft >= e.length
    const payable = canPay(e.length, input.hand, e.color, input.wild)
    out[e.id] = (open ? 100 : 0) + (affordable ? 10 : 0) + (payable ? e.points : 0) - e.length
  }
  return out
}
`

/** Run the same TypeScript in trusted mode (what node:vm used to give you). */
function trustedModule(source: string): Record<string, (input: unknown) => unknown> {
  const js = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText
  const module = { exports: {} as Record<string, (input: unknown) => unknown> }
  new Function('module', 'exports', js)(module, module.exports)
  return module.exports
}

interface Edge { id: string; length: number; color: string | null; owner: string | null; points: number }
interface ClaimInput { edges: Edge[]; hand: Array<{ color: string }>; trainsLeft: number; wild: string }

const COLORS = ['blue', 'red', 'green', 'yellow', 'black', 'orange', 'white', 'wild']

/** Deterministic fixture generator (LCG), so trusted and box see the same inputs. */
function fixtures(count: number): ClaimInput[] {
  let state = 0x2f6e2b1
  const next = (): number => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0
    return state / 4294967296
  }
  const pick = <T>(arr: T[]): T => arr[Math.floor(next() * arr.length)]!
  return Array.from({ length: count }, (_, i): ClaimInput => {
    const edges: Edge[] = Array.from({ length: 8 }, (_, j) => ({
      id: `e${i}-${j}`,
      length: 1 + Math.floor(next() * 6),
      color: next() < 0.15 ? null : pick(COLORS.slice(0, 7)),
      owner: next() < 0.3 ? `p${1 + Math.floor(next() * 3)}` : null,
      points: 1 + Math.floor(next() * 7),
    }))
    const hand = Array.from({ length: Math.floor(next() * 14) }, () => ({ color: pick(COLORS) }))
    return { edges, hand, trainsLeft: Math.floor(next() * 12), wild: 'wild' }
  })
}

test('rail-links-style predicate: identical results in the box and trusted', async () => {
  const trusted = trustedModule(PREDICATE_TS)
  const sb = await PackSandbox.load('file:///predicates/claim.ts', {
    tsModules: { 'file:///predicates/claim.ts': PREDICATE_TS },
  })
  try {
    const inputs = fixtures(200)
    for (const input of inputs) {
      assert.deepEqual(sb.callExport('claimable', [input]), trusted['claimable']!(input))
      assert.deepEqual(sb.callExport('scoreRoutes', [input]), trusted['scoreRoutes']!(input))
    }
  } finally {
    sb.dispose()
  }
})

test('transpileForSandbox strips types and rewrites import.meta.url', () => {
  const js = transpileForSandbox(
    `export const here: string = import.meta.url\nexport const n: number = 1`,
    'file:///pack/scripts/index.ts',
  )
  assert.ok(!js.includes('import.meta'), 'import.meta must be rewritten')
  assert.ok(js.includes('file:///pack/scripts/index.ts'))
})
