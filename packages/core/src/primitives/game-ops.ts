/**
 * Seat, rule and log primitives: `players`, `rule`, `first`, `last`, `log`.
 *
 *   players()                 seats still in the game, as entity-like records
 *   rule(burn_cards)          a `rules:` default from game.yaml
 *   first(list) / last(list)  ends of a list (null when empty)
 *   log("{current_player} plays {card.props.name}.")
 *                             a public line in the game log; `{path}` is looked
 *                             up like any identifier (seat ids show as names)
 */

import type { EffectNode, Entity } from '../types/concepts.js'
import type { Player } from '../types/state.js'
import { definePrimitive, getPrimitive, type PrimitiveContext } from './registry.js'
import { asList, asString, isEntity } from './values.js'

export type SeatStatus = 'active' | 'eliminated' | 'all'

/** A seat as an entity-like record so `p.id`, `p.props.name` and `getStat(p, …)` work. */
export function seatRecord(p: Player): Entity & { name: string; status: Player['status'] } {
  return {
    id: p.id,
    type: 'player',
    tags: [],
    props: { name: p.name, status: p.status },
    space: '',
    owner: null,
    name: p.name,
    status: p.status,
  }
}

export function seatsWithStatus(ctx: PrimitiveContext, status: SeatStatus): Player[] {
  return ctx.state.players.filter((p) =>
    status === 'all' ? true : status === 'eliminated' ? p.status === 'eliminated' : p.status === 'active',
  )
}

export function parseSeatStatus(raw: unknown): SeatStatus {
  if (raw === undefined) return 'active'
  const s = asString(raw)
  if (s === 'active' || s === 'eliminated' || s === 'all') return s
  throw new Error(`Unknown seat status "${s}" (expected active, eliminated or all)`)
}

export function registerGameOps(): void {
  if (getPrimitive('players')) return

  definePrimitive({
    name: 'players',
    params: { status: { type: { kind: 'string' }, optional: true } },
    returns: { kind: 'list', of: { kind: 'any' } },
    run: (ctx, args) => seatsWithStatus(ctx, parseSeatStatus(args['status'])).map(seatRecord),
  })

  definePrimitive({
    name: 'rule',
    params: { id: { type: { kind: 'string' } } },
    returns: { kind: 'any' },
    run: (ctx, args) => ctx.getRule(asString(args['id'])),
  })

  definePrimitive({
    name: 'first',
    params: { collection: { type: { kind: 'list', of: { kind: 'any' } } } },
    returns: { kind: 'any' },
    run: (_ctx, args) => asList(args['collection'])[0] ?? null,
  })

  definePrimitive({
    name: 'last',
    params: { collection: { type: { kind: 'list', of: { kind: 'any' } } } },
    returns: { kind: 'any' },
    run(_ctx, args) {
      const items = asList(args['collection'])
      return items[items.length - 1] ?? null
    },
  })

  definePrimitive({
    name: 'log',
    params: { text: { type: { kind: 'string' } } },
    returns: { kind: 'string' },
    run(ctx, args) {
      const text = asString(args['text']).replace(
        /\{([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z0-9_]+)*)\}/g,
        (_match, path: string) => show(ctx, ctx.eval({ kind: 'ident', path: path.split('.') } as EffectNode)),
      )
      ctx.emit({ type: 'custom:log', payload: { text } })
      return text
    },
  })
}

/** Player-facing text for a looked-up value: seat ids and entities show their name. */
function show(ctx: PrimitiveContext, value: unknown): string {
  if (typeof value === 'string') {
    return ctx.state.players.find((p) => p.id === value)?.name ?? value
  }
  if (isEntity(value)) {
    const name = value.props['name']
    return typeof name === 'string' && name.length > 0 ? name : value.id
  }
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return JSON.stringify(value) ?? String(value)
}
