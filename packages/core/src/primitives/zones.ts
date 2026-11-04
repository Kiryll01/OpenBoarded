import type { Entity } from '../types/concepts.js'
import type { EntityTemplate } from '../types/state.js'
import { ownerOfSpace, zoneId } from '../spaces.js'
import { definePrimitive, getPrimitive, type PrimitiveDef } from './registry.js'
import { asNumber, asString } from './values.js'

/**
 * Space and table queries: name a space instance, list what is in it, and
 * create cards from a table row.
 *
 *   zone(hand)                  hand:<acting seat>
 *   zone(discard, p.id)         discard:<that seat>
 *   zone(supply, card.id)       supply:<card>       (a family of piles)
 *   entities_in(zone(hand))     the cards there, in order
 *   owned_by(p.id)              every card that seat owns, wherever it is
 *   templates(supply)           table rows tagged `supply`
 *   spawn(row, zone(deck), 7)   create 7 cards from a row
 */

const ANY = { kind: 'any' as const }
const LIST_ANY = { kind: 'list' as const, of: ANY }

/** Registered only when no earlier module claimed the name. */
function define(def: PrimitiveDef): void {
  if (!getPrimitive(def.name)) definePrimitive(def)
}

export function registerZonePrimitives(): void {
  define({
    name: 'zone',
    params: {
      name: { type: { kind: 'string' } },
      key: { type: ANY, optional: true },
    },
    returns: { kind: 'space' },
    run: (ctx, args) =>
      zoneId(asString(args['name']), args['key'] === undefined ? ctx.actor : asString(args['key'])),
  })

  define({
    name: 'entities_in',
    params: { space: { type: { kind: 'space' } } },
    returns: LIST_ANY,
    run(ctx, args) {
      const ids = ctx.state.spaces.get(asString(args['space']))?.entities ?? []
      return ids
        .map((id) => ctx.state.entities.get(id))
        .filter((e): e is Entity => e !== undefined)
    },
  })

  define({
    name: 'is_empty',
    params: { space: { type: { kind: 'space' } } },
    returns: { kind: 'boolean' },
    run: (ctx, args) => (ctx.state.spaces.get(asString(args['space']))?.entities.length ?? 0) === 0,
  })

  define({
    name: 'owned_by',
    params: { player: { type: { kind: 'player' } } },
    returns: LIST_ANY,
    run(ctx, args) {
      const seat = asString(args['player'])
      return [...ctx.state.entities.values()].filter((e) => e.owner === seat)
    },
  })

  // Table rows (cards/*.yaml) as values; `tag` keeps only rows carrying it.
  define({
    name: 'templates',
    params: { tag: { type: { kind: 'string' }, optional: true } },
    returns: LIST_ANY,
    run(ctx, args) {
      const tag = args['tag'] === undefined ? null : asString(args['tag'])
      return ctx.definition.entityTemplates.filter((t) => tag === null || t.tags.includes(tag))
    },
  })

  // spawn(row, space, n?): create n cards from a table row (default: the row's
  // `copies`) in `space`. Cards get ids `<row>_<k>`, remember their row in
  // `props.template`, and belong to the seat when the space is per-player.
  define({
    name: 'spawn',
    params: {
      template: { type: ANY },
      to: { type: { kind: 'space' } },
      n: { type: { kind: 'number' }, optional: true },
    },
    returns: LIST_ANY,
    run(ctx, args) {
      const to = asString(args['to'])
      const row = findRow(ctx.definition.entityTemplates, args['template'])
      const n = args['n'] === undefined ? row.copies : Math.max(0, Math.floor(asNumber(args['n'])))
      const owner = ownerOfSpace(ctx.definition.spaceDefinitions, to) ?? null
      let serial = [...ctx.state.entities.values()].filter((e) => e.props['template'] === row.id).length
      const made: Entity[] = []
      for (let i = 0; i < n; i++) {
        let id = `${row.id}_${++serial}`
        while (ctx.state.entities.has(id)) id = `${row.id}_${++serial}`
        const entity: Entity = {
          id,
          type: row.type,
          tags: [...row.tags],
          props: { ...row.props, template: row.id },
          space: to,
          owner,
        }
        ctx.emit({ type: 'entity_created', payload: { entity } })
        made.push(entity)
      }
      return made
    },
  })
}

function findRow(rows: readonly EntityTemplate[], ref: unknown): EntityTemplate {
  const id = asString(ref)
  const row = rows.find((t) => t.id === id)
  if (!row) throw new Error(`spawn: no table row "${id}"`)
  return row
}
