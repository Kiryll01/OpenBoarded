/**
 * Scalar operators as primitives: arithmetic, comparison and boolean logic.
 * The expression grammar has no infix operators, so rules read
 * `gte(getStat(current_player, trains_left), 2)` instead of `trains_left >= 2`.
 *
 *   add(a, b, c?, d?)  sub(a, b)  mul(a, b)  div(a, b)  floor(x)
 *   gt gte lt lte (a, b)       ne(a, b)   (`eq` lives with the other builtins)
 *   not(x)   and(a, b, ...)   or(a, b, ...)   if(condition, then, else?)
 *
 * `and`, `or` and `if` are lazy: their operands are `expr` params evaluated
 * left to right, so `and(occupied(v), gt(getStat(v, hp), 0))` protects the
 * second operand and `if(cond, gain(...), gain(...))` only runs the taken branch.
 * `ne` (like `eq`) compares entities, seat records and ids by their id.
 */

import type { EffectNode } from '../types/concepts.js'
import { definePrimitive, getPrimitive } from './registry.js'
import { asNumber, isTruthy, valueOf } from './values.js'

const ANY = { kind: 'any' as const }
const BOOL = { kind: 'boolean' as const }
const NUM = { kind: 'number' as const }

/** Operand slots for the variadic `and` / `or`. */
const OPERANDS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const
const SUM_OPERANDS = ['a', 'b', 'c', 'd'] as const

function binary(name: string, run: (a: number, b: number) => number): void {
  definePrimitive({
    name,
    params: { a: { type: NUM }, b: { type: NUM } },
    returns: NUM,
    run: (_ctx, args) => run(asNumber(args['a']), asNumber(args['b'])),
  })
}

function compare(name: string, test: (a: number, b: number) => boolean): void {
  definePrimitive({
    name,
    params: { a: { type: NUM }, b: { type: NUM } },
    returns: BOOL,
    run: (_ctx, args) => test(asNumber(args['a']), asNumber(args['b'])),
  })
}

export function registerLogicPrimitives(): void {
  if (getPrimitive('and')) return

  definePrimitive({
    name: 'add',
    params: Object.fromEntries(SUM_OPERANDS.map((n, i) => [n, { type: NUM, optional: i >= 2 }])),
    returns: NUM,
    run: (_ctx, args) =>
      SUM_OPERANDS.filter((n) => args[n] !== undefined).reduce((sum, n) => sum + asNumber(args[n]), 0),
  })
  binary('sub', (a, b) => a - b)
  binary('mul', (a, b) => a * b)
  binary('div', (a, b) => {
    if (b === 0) throw new Error('div: division by zero')
    return a / b
  })
  definePrimitive({
    name: 'floor',
    params: { value: { type: NUM } },
    returns: NUM,
    run: (_ctx, args) => Math.floor(asNumber(args['value'])),
  })

  compare('gt', (a, b) => a > b)
  compare('gte', (a, b) => a >= b)
  compare('lt', (a, b) => a < b)
  compare('lte', (a, b) => a <= b)

  definePrimitive({
    name: 'ne',
    params: { a: { type: ANY }, b: { type: ANY } },
    returns: BOOL,
    run: (_ctx, args) => valueOf(args['a']) !== valueOf(args['b']),
  })

  definePrimitive({
    name: 'not',
    params: { value: { type: ANY } },
    returns: BOOL,
    run: (_ctx, args) => !isTruthy(args['value']),
  })

  const operands = Object.fromEntries(
    OPERANDS.map((name, i) => [name, { type: { kind: 'expr' as const }, optional: i >= 2 }]),
  )
  definePrimitive({
    name: 'and',
    params: operands,
    returns: BOOL,
    run(ctx, args) {
      for (const node of operandNodes(args)) if (!isTruthy(ctx.eval(node))) return false
      return true
    },
  })
  definePrimitive({
    name: 'or',
    params: operands,
    returns: BOOL,
    run(ctx, args) {
      for (const node of operandNodes(args)) if (isTruthy(ctx.eval(node))) return true
      return false
    },
  })

  definePrimitive({
    name: 'if',
    params: {
      condition: { type: { kind: 'expr' } },
      then: { type: { kind: 'expr' } },
      else: { type: { kind: 'expr' }, optional: true },
    },
    returns: ANY,
    run(ctx, args) {
      const taken = isTruthy(ctx.eval(args['condition'] as EffectNode))
      const branch = (taken ? args['then'] : args['else']) as EffectNode | undefined
      return branch ? ctx.eval(branch) : false
    },
  })
}

function operandNodes(args: Record<string, unknown>): EffectNode[] {
  return OPERANDS.map((name) => args[name] as EffectNode | undefined).filter(
    (node): node is EffectNode => node !== undefined,
  )
}
