/**
 * Scalar operators as primitives: comparison, arithmetic, boolean logic and a
 * lazy `if`. The expression grammar has no infix operators, so rules read
 * `gte(getStat(current_player, trains_left), 2)` instead of `trains_left >= 2`.
 *
 * `and`, `or` and `if` evaluate lazily (their arguments are `expr` params), so
 * `if(cond, gain(...), gain(...))` only runs the branch that is taken.
 * Every primitive registers only if its name is still free.
 */

import { definePrimitive, getPrimitive, type PrimitiveContext, type PrimitiveDef } from './registry.js'
import { asNumber, isTruthy } from './values.js'
import type { EffectNode } from '../types/concepts.js'

const NUM = { type: { kind: 'number' as const } }
const EXPR = { type: { kind: 'expr' as const } }
const OPT_EXPR = { type: { kind: 'expr' as const }, optional: true }

function define(def: PrimitiveDef): void {
  if (!getPrimitive(def.name)) definePrimitive(def)
}

function numeric(name: string, fn: (a: number, b: number) => number): void {
  define({
    name,
    params: { a: NUM, b: NUM },
    returns: { kind: 'number' },
    run: (_ctx, args) => fn(asNumber(args['a']), asNumber(args['b'])),
  })
}

function comparison(name: string, fn: (a: number, b: number) => boolean): void {
  define({
    name,
    params: { a: NUM, b: NUM },
    returns: { kind: 'boolean' },
    run: (_ctx, args) => fn(asNumber(args['a']), asNumber(args['b'])),
  })
}

/** Lazy operands in order; `and` stops at the first falsy one, `or` at the first truthy one. */
function operandsTruthy(ctx: PrimitiveContext, args: Record<string, unknown>, mode: 'and' | 'or'): boolean {
  for (const name of ['a', 'b', 'c', 'd']) {
    const node = args[name] as EffectNode | undefined
    if (!node) continue
    const truthy = isTruthy(ctx.eval(node))
    if (mode === 'and' && !truthy) return false
    if (mode === 'or' && truthy) return true
  }
  return mode === 'and'
}

export function registerScalarOps(): void {
  comparison('lt', (a, b) => a < b)
  comparison('lte', (a, b) => a <= b)
  comparison('gt', (a, b) => a > b)
  comparison('gte', (a, b) => a >= b)
  numeric('add', (a, b) => a + b)
  numeric('sub', (a, b) => a - b)
  numeric('mul', (a, b) => a * b)

  define({
    name: 'not',
    params: { value: { type: { kind: 'any' } } },
    returns: { kind: 'boolean' },
    run: (_ctx, args) => !isTruthy(args['value']),
  })

  const operands = { a: EXPR, b: EXPR, c: OPT_EXPR, d: OPT_EXPR }
  define({ name: 'and', params: operands, returns: { kind: 'boolean' }, run: (ctx, args) => operandsTruthy(ctx, args, 'and') })
  define({ name: 'or', params: operands, returns: { kind: 'boolean' }, run: (ctx, args) => operandsTruthy(ctx, args, 'or') })

  define({
    name: 'if',
    params: { condition: EXPR, then: EXPR, else: OPT_EXPR },
    returns: { kind: 'any' },
    run(ctx, args) {
      if (isTruthy(ctx.eval(args['condition'] as EffectNode))) return ctx.eval(args['then'] as EffectNode)
      const otherwise = args['else'] as EffectNode | undefined
      return otherwise ? ctx.eval(otherwise) : undefined
    },
  })
}
