/**
 * Arithmetic, comparison and list helpers callable from YAML.
 *
 * The expression language has function-call syntax only (D16), so conditions
 * and counters are spelled `gte(getStat(p, vp), 10)`, `add(a, b)`,
 * `not(occupied(v))`. All of these are pure and evaluate eagerly; control flow
 * (`if`, `forEach`, `bind`) stays in the YAML structure.
 *
 * Every registration is guarded by name, so importing twice (or another module
 * providing the same helper first) is safe.
 */

import type { EffectNode } from '../types/concepts.js'
import { definePrimitive, getPrimitive, type PrimitiveDef } from './registry.js'
import { asList, asNumber, evalOverItem, isTruthy, valueOf } from './values.js'

const NUMBER = { kind: 'number' as const }
const BOOLEAN = { kind: 'boolean' as const }
const ANY = { kind: 'any' as const }
const LIST_ANY = { kind: 'list' as const, of: ANY }

function define(def: PrimitiveDef): void {
  if (!getPrimitive(def.name)) definePrimitive(def)
}

function binaryNumber(name: string, op: (a: number, b: number) => number): void {
  define({
    name,
    params: { a: { type: NUMBER }, b: { type: NUMBER } },
    returns: NUMBER,
    run: (_ctx, args) => op(asNumber(args['a']), asNumber(args['b'])),
  })
}

function comparison(name: string, op: (a: number, b: number) => boolean): void {
  define({
    name,
    params: { a: { type: NUMBER }, b: { type: NUMBER } },
    returns: BOOLEAN,
    run: (_ctx, args) => op(asNumber(args['a']), asNumber(args['b'])),
  })
}

export function registerLogicPrimitives(): void {
  binaryNumber('add', (a, b) => a + b)
  binaryNumber('sub', (a, b) => a - b)
  binaryNumber('mul', (a, b) => a * b)
  binaryNumber('div', (a, b) => {
    if (b === 0) throw new Error('div: division by zero')
    return a / b
  })
  define({
    name: 'floor',
    params: { value: { type: NUMBER } },
    returns: NUMBER,
    run: (_ctx, args) => Math.floor(asNumber(args['value'])),
  })

  comparison('gte', (a, b) => a >= b)
  comparison('gt', (a, b) => a > b)
  comparison('lte', (a, b) => a <= b)
  comparison('lt', (a, b) => a < b)
  define({
    name: 'ne',
    params: { a: { type: ANY }, b: { type: ANY } },
    returns: BOOLEAN,
    run: (_ctx, args) => valueOf(args['a']) !== valueOf(args['b']),
  })

  define({
    name: 'not',
    params: { value: { type: ANY } },
    returns: BOOLEAN,
    run: (_ctx, args) => !isTruthy(args['value']),
  })
  define({
    name: 'and',
    params: { a: { type: ANY }, b: { type: ANY }, c: { type: ANY, optional: true } },
    returns: BOOLEAN,
    run: (_ctx, args) =>
      isTruthy(args['a']) && isTruthy(args['b']) && (args['c'] === undefined || isTruthy(args['c'])),
  })
  define({
    name: 'or',
    params: { a: { type: ANY }, b: { type: ANY }, c: { type: ANY, optional: true } },
    returns: BOOLEAN,
    run: (_ctx, args) =>
      isTruthy(args['a']) || isTruthy(args['b']) || (args['c'] !== undefined && isTruthy(args['c'])),
  })
  // Eager ternary for pure values: both branches are evaluated.
  define({
    name: 'ifelse',
    params: { condition: { type: ANY }, then: { type: ANY }, else: { type: ANY } },
    returns: ANY,
    run: (_ctx, args) => (isTruthy(args['condition']) ? args['then'] : args['else']),
  })

  // --- lists ---------------------------------------------------------------

  define({
    name: 'pair',
    params: { a: { type: ANY }, b: { type: ANY } },
    returns: LIST_ANY,
    run: (_ctx, args) => [args['a'], args['b']],
  })
  define({
    name: 'first',
    params: { list: { type: LIST_ANY } },
    returns: ANY,
    run: (_ctx, args) => asList(args['list'])[0],
  })
  define({
    name: 'range',
    params: { n: { type: NUMBER } },
    returns: LIST_ANY,
    run: (_ctx, args) => Array.from({ length: Math.max(0, Math.floor(asNumber(args['n']))) }, (_, i) => i),
  })
  define({
    name: 'concat',
    params: { a: { type: LIST_ANY }, b: { type: LIST_ANY } },
    returns: LIST_ANY,
    run: (_ctx, args) => [...asList(args['a']), ...asList(args['b'])],
  })
  define({
    name: 'reversed',
    params: { list: { type: LIST_ANY } },
    returns: LIST_ANY,
    run: (_ctx, args) => [...asList(args['list'])].reverse(),
  })
  define({
    name: 'contains',
    params: { list: { type: LIST_ANY }, item: { type: ANY } },
    returns: BOOLEAN,
    run: (_ctx, args) => asList(args['list']).some((x) => valueOf(x) === valueOf(args['item'])),
  })
  define({
    name: 'map',
    params: { collection: { type: LIST_ANY }, expr: { type: { kind: 'expr' } } },
    returns: LIST_ANY,
    run(ctx, args) {
      const expr = args['expr'] as EffectNode
      return asList(args['collection']).map((item) => evalOverItem(ctx, expr, item))
    },
  })
  // Seeded Fisher-Yates: same seed and same decisions give the same order.
  define({
    name: 'shuffled',
    params: { list: { type: LIST_ANY } },
    returns: LIST_ANY,
    run(ctx, args) {
      const out = [...asList(args['list'])]
      for (let i = out.length - 1; i > 0; i--) {
        const j = ctx.randomInt(0, i)
        const tmp = out[i]
        out[i] = out[j]
        out[j] = tmp
      }
      return out
    },
  })
}
