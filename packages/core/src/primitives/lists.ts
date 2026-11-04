/**
 * List helpers callable from YAML.
 *
 *   first(list) / last(list)   ends of a list (null when empty)
 *   pair(a, b)  range(n)  concat(a, b)  reversed(list)  contains(list, item)
 *   map(list, x => ...)        shuffled(list)  (seeded: same seed, same order)
 *   top_by(list, key, then?)   every item with the greatest `key`; ties are
 *                              broken by `then`, whatever still ties is returned together
 */

import type { EffectNode } from '../types/concepts.js'
import { definePrimitive, getPrimitive, type PrimitiveContext } from './registry.js'
import { asList, asNumber, evalOverItem, valueOf } from './values.js'

const ANY = { kind: 'any' as const }
const LIST_ANY = { kind: 'list' as const, of: ANY }
const NUM = { kind: 'number' as const }

export function registerListPrimitives(): void {
  if (getPrimitive('first')) return

  definePrimitive({
    name: 'first',
    params: { list: { type: LIST_ANY } },
    returns: ANY,
    run: (_ctx, args) => asList(args['list'])[0] ?? null,
  })
  definePrimitive({
    name: 'last',
    params: { list: { type: LIST_ANY } },
    returns: ANY,
    run(_ctx, args) {
      const items = asList(args['list'])
      return items[items.length - 1] ?? null
    },
  })
  definePrimitive({
    name: 'pair',
    params: { a: { type: ANY }, b: { type: ANY } },
    returns: LIST_ANY,
    run: (_ctx, args) => [args['a'], args['b']],
  })
  definePrimitive({
    name: 'range',
    params: { n: { type: NUM } },
    returns: LIST_ANY,
    run: (_ctx, args) => Array.from({ length: Math.max(0, Math.floor(asNumber(args['n']))) }, (_, i) => i),
  })
  definePrimitive({
    name: 'concat',
    params: { a: { type: LIST_ANY }, b: { type: LIST_ANY } },
    returns: LIST_ANY,
    run: (_ctx, args) => [...asList(args['a']), ...asList(args['b'])],
  })
  definePrimitive({
    name: 'reversed',
    params: { list: { type: LIST_ANY } },
    returns: LIST_ANY,
    run: (_ctx, args) => [...asList(args['list'])].reverse(),
  })
  definePrimitive({
    name: 'contains',
    params: { list: { type: LIST_ANY }, item: { type: ANY } },
    returns: { kind: 'boolean' },
    run: (_ctx, args) => asList(args['list']).some((x) => valueOf(x) === valueOf(args['item'])),
  })
  definePrimitive({
    name: 'map',
    params: { collection: { type: LIST_ANY }, expr: { type: { kind: 'expr' } } },
    returns: LIST_ANY,
    run(ctx, args) {
      const expr = args['expr'] as EffectNode
      return asList(args['collection']).map((item) => evalOverItem(ctx, expr, item))
    },
  })
  definePrimitive({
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
  definePrimitive({
    name: 'top_by',
    params: {
      collection: { type: LIST_ANY },
      key: { type: { kind: 'expr' } },
      then: { type: { kind: 'expr' }, optional: true },
    },
    returns: LIST_ANY,
    run(ctx, args) {
      let leaders = leadersBy(ctx, asList(args['collection']), args['key'] as EffectNode)
      const tiebreak = args['then'] as EffectNode | undefined
      if (tiebreak && leaders.length > 1) leaders = leadersBy(ctx, leaders, tiebreak)
      return leaders
    },
  })
}

function leadersBy(ctx: PrimitiveContext, items: unknown[], key: EffectNode): unknown[] {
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
