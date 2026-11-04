/**
 * Boolean and numeric primitives for conditions: `not`, `and`, `or`, `neq`,
 * `gt`, `gte`, `lt`, `lte`, `add`, `sub`.
 *
 * The expression language is function-call only (D16), so a rule like "holds
 * Caution and a royal card" reads `and(any(hand, c => c.props.caution), …)`.
 * `and` / `or` evaluate their arguments left to right and stop early.
 */

import type { EffectNode } from '../types/concepts.js'
import { definePrimitive, getPrimitive, type PrimitiveContext } from './registry.js'
import { asNumber, isTruthy } from './values.js'

const ANY = { kind: 'any' as const }
const BOOL = { kind: 'boolean' as const }
const NUM = { kind: 'number' as const }

/** Operand slots for the variadic `and` / `or`. */
const OPERANDS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const

export function registerLogicPrimitives(): void {
  if (getPrimitive('not')) return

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
      for (const node of operandNodes(args)) {
        if (!isTruthy(ctx.eval(node))) return false
      }
      return true
    },
  })

  definePrimitive({
    name: 'or',
    params: operands,
    returns: BOOL,
    run(ctx, args) {
      for (const node of operandNodes(args)) {
        if (isTruthy(ctx.eval(node))) return true
      }
      return false
    },
  })

  definePrimitive({
    name: 'neq',
    params: { left: { type: ANY }, right: { type: ANY } },
    returns: BOOL,
    run: (_ctx, args) => args['left'] !== args['right'],
  })

  const compare = (name: string, test: (l: number, r: number) => boolean): void => {
    definePrimitive({
      name,
      params: { left: { type: NUM }, right: { type: NUM } },
      returns: BOOL,
      run: (_ctx: PrimitiveContext, args) => test(asNumber(args['left']), asNumber(args['right'])),
    })
  }
  compare('gt', (l, r) => l > r)
  compare('gte', (l, r) => l >= r)
  compare('lt', (l, r) => l < r)
  compare('lte', (l, r) => l <= r)

  definePrimitive({
    name: 'add',
    params: { left: { type: NUM }, right: { type: NUM } },
    returns: NUM,
    run: (_ctx, args) => asNumber(args['left']) + asNumber(args['right']),
  })

  definePrimitive({
    name: 'sub',
    params: { left: { type: NUM }, right: { type: NUM } },
    returns: NUM,
    run: (_ctx, args) => asNumber(args['left']) - asNumber(args['right']),
  })
}

function operandNodes(args: Record<string, unknown>): EffectNode[] {
  return OPERANDS.map((name) => args[name] as EffectNode | undefined).filter(
    (node): node is EffectNode => node !== undefined,
  )
}
