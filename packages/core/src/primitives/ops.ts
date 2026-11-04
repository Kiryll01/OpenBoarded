import type { EffectNode } from '../types/concepts.js'
import { definePrimitive, getPrimitive, type PrimitiveDef } from './registry.js'
import { asList, asNumber, asString, evalOverItem, isTruthy } from './values.js'

/**
 * Value operators: arithmetic, comparison, boolean logic and `if`, plus the
 * two lookups every rules expression needs (`players()`, `rule(id)`) and
 * `top_by` (the leaders of a collection, with a declared tiebreak).
 *
 * The expression language is function calls only, so `getStat(me, coins) >= 3`
 * is written `gte(getStat(me, coins), 3)`. `and`, `or` and `if` evaluate their
 * arguments lazily, left to right, so a guard can protect what follows it.
 */

const ANY = { kind: 'any' as const }
const EXPR = { kind: 'expr' as const }
const LIST_ANY = { kind: 'list' as const, of: ANY }

/** Registered only when no earlier module claimed the name. */
function define(def: PrimitiveDef): void {
  if (!getPrimitive(def.name)) definePrimitive(def)
}

function numbers(args: Record<string, unknown>, names: string[]): number[] {
  const out: number[] = []
  for (const name of names) {
    if (args[name] !== undefined) out.push(asNumber(args[name]))
  }
  return out
}

function compare(name: string, test: (a: number, b: number) => boolean): PrimitiveDef {
  return {
    name,
    params: { a: { type: ANY }, b: { type: ANY } },
    returns: { kind: 'boolean' },
    run: (_ctx, args) => test(asNumber(args['a']), asNumber(args['b'])),
  }
}

const OPTIONAL_EXPR = { type: EXPR, optional: true }

export function registerOpsPrimitives(): void {
  define({
    name: 'add',
    params: {
      a: { type: ANY },
      b: { type: ANY },
      c: { type: ANY, optional: true },
      d: { type: ANY, optional: true },
    },
    returns: { kind: 'number' },
    run: (_ctx, args) => numbers(args, ['a', 'b', 'c', 'd']).reduce((x, y) => x + y, 0),
  })
  define({
    name: 'sub',
    params: { a: { type: ANY }, b: { type: ANY } },
    returns: { kind: 'number' },
    run: (_ctx, args) => asNumber(args['a']) - asNumber(args['b']),
  })
  define({
    name: 'mul',
    params: { a: { type: ANY }, b: { type: ANY } },
    returns: { kind: 'number' },
    run: (_ctx, args) => asNumber(args['a']) * asNumber(args['b']),
  })

  define(compare('gt', (a, b) => a > b))
  define(compare('gte', (a, b) => a >= b))
  define(compare('lt', (a, b) => a < b))
  define(compare('lte', (a, b) => a <= b))
  define({
    name: 'ne',
    params: { a: { type: ANY }, b: { type: ANY } },
    returns: { kind: 'boolean' },
    run: (_ctx, args) => !(Object.is(args['a'], args['b']) || args['a'] === args['b']),
  })
  define({
    name: 'not',
    params: { a: { type: ANY } },
    returns: { kind: 'boolean' },
    run: (_ctx, args) => !isTruthy(args['a']),
  })

  // Lazy boolean connectives (up to five operands).
  define({
    name: 'and',
    params: { a: { type: EXPR }, b: { type: EXPR }, c: OPTIONAL_EXPR, d: OPTIONAL_EXPR, e: OPTIONAL_EXPR },
    returns: { kind: 'boolean' },
    run(ctx, args) {
      for (const name of ['a', 'b', 'c', 'd', 'e']) {
        const node = args[name] as EffectNode | undefined
        if (node && !isTruthy(ctx.eval(node))) return false
      }
      return true
    },
  })
  define({
    name: 'or',
    params: { a: { type: EXPR }, b: { type: EXPR }, c: OPTIONAL_EXPR, d: OPTIONAL_EXPR, e: OPTIONAL_EXPR },
    returns: { kind: 'boolean' },
    run(ctx, args) {
      for (const name of ['a', 'b', 'c', 'd', 'e']) {
        const node = args[name] as EffectNode | undefined
        if (node && isTruthy(ctx.eval(node))) return true
      }
      return false
    },
  })

  // if(cond, then, else): only the chosen branch is evaluated.
  define({
    name: 'if',
    params: { cond: { type: ANY }, then: { type: EXPR }, else: OPTIONAL_EXPR },
    returns: ANY,
    run(ctx, args) {
      const branch = (isTruthy(args['cond']) ? args['then'] : args['else']) as EffectNode | undefined
      return branch ? ctx.eval(branch) : false
    },
  })

  // --- Lookups --------------------------------------------------------------

  // Seats still in the game, as entity-shaped values (`p.id`, `p.name`).
  define({
    name: 'players',
    params: {},
    returns: LIST_ANY,
    run: (ctx) =>
      ctx.state.players
        .filter((p) => p.status === 'active')
        .map((p) => ({
          id: p.id,
          type: 'player',
          name: p.name,
          status: p.status,
          tags: [] as string[],
          props: { name: p.name },
          space: '',
          owner: p.id,
        })),
  })

  // A named game parameter from the `rules:` section of game.yaml.
  define({
    name: 'rule',
    params: { id: { type: { kind: 'string' } } },
    returns: ANY,
    run: (ctx, args) => ctx.getRule(asString(args['id'])),
  })

  // top_by(items, key, then?): every item with the greatest `key`; when several
  // tie and `then` is given, the greatest `then` among them decides. Whatever
  // still ties is returned together (a shared result), in collection order.
  define({
    name: 'top_by',
    params: { collection: { type: LIST_ANY }, key: { type: EXPR }, then: OPTIONAL_EXPR },
    returns: LIST_ANY,
    run(ctx, args) {
      let leaders = leadersBy(ctx, asList(args['collection']), args['key'] as EffectNode)
      const tiebreak = args['then'] as EffectNode | undefined
      if (tiebreak && leaders.length > 1) leaders = leadersBy(ctx, leaders, tiebreak)
      return leaders
    },
  })
}

function leadersBy(
  ctx: Parameters<PrimitiveDef['run']>[0],
  items: unknown[],
  key: EffectNode,
): unknown[] {
  let best = -Infinity
  let leaders: unknown[] = []
  for (const item of items) {
    const k = asNumber(evalOverItem(ctx, key, item))
    if (k > best) {
      best = k
      leaders = [item]
    } else if (k === best) {
      leaders.push(item)
    }
  }
  return leaders
}
