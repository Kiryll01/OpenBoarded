/**
 * Seat, rule and log primitives: `players`, `rule`, `round`, `log`.
 *
 *   players(status?)          seats still in the game, as entity-like records
 *                             (`p.id`, `p.name`; they compare and index like ids)
 *   rule(burn_cards)          a `rules:` default from game.yaml
 *   round()                   the current round number
 *   log("{current_player} plays {card.props.name}.")
 *   log("{} moves to {}", current_player, dest)
 *                             a public line in the game log. `{path}` is looked up
 *                             like any identifier, `{}` takes the next argument;
 *                             seat ids show as names, entities by their name
 */

import type { EffectNode, Entity } from '../types/concepts.js'
import type { Player } from '../types/state.js'
import { definePrimitive, getPrimitive, type PrimitiveContext } from './registry.js'
import { asString, isEntity } from './values.js'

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

const LOG_ARGS = ['a', 'b', 'c', 'd'] as const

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
    run(ctx, args) {
      const id = asString(args['id'])
      if (!ctx.definition.ruleDefinitions.some((r) => r.id === id)) {
        throw new Error(`Unknown rule "${id}" (declare it under rules: in game.yaml)`)
      }
      return ctx.getRule(id)
    },
  })

  definePrimitive({
    name: 'round',
    params: {},
    returns: { kind: 'number' },
    run: (ctx) => ctx.state.flowState.round,
  })

  definePrimitive({
    name: 'log',
    params: {
      text: { type: { kind: 'string' } },
      a: { type: { kind: 'any' }, optional: true },
      b: { type: { kind: 'any' }, optional: true },
      c: { type: { kind: 'any' }, optional: true },
      d: { type: { kind: 'any' }, optional: true },
    },
    returns: { kind: 'string' },
    run(ctx, args) {
      const fill = LOG_ARGS.map((name) => args[name]).filter((v) => v !== undefined)
      let next = 0
      const text = asString(args['text'])
        .replace(/\{\}/g, () => (next < fill.length ? show(ctx, fill[next++]) : ''))
        .replace(/\{([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z0-9_]+)*)\}/g, (_match, path: string) =>
          show(ctx, ctx.eval({ kind: 'ident', path: path.split('.') } as EffectNode)),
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
