/**
 * Generic state queries and entity creation, so game.yaml can read and build
 * state without pack scripts.
 *
 *   players()                    active seat ids, in seat order
 *   rule(id)                     a `rules:` default
 *   mine(space)                  this actor's instance of a per-player space (`hand:you`)
 *   of(space, player)            a named seat's instance
 *   per_player(space)            every active seat's instance, for `deal`
 *   contents(space)              the entities in a space, in order
 *   owner_of(space)              owner of the first entity in a space (null when empty/unowned)
 *   create(type, to, owner?)     one new entity of an entity type, or a table row by id
 *   populate(type, to)           every table row of an entity type (honouring `copies`)
 *
 * Each primitive registers only if its name is still free.
 */

import type { Entity } from '../types/concepts.js'
import { definePrimitive, getPrimitive, type PrimitiveDef } from './registry.js'
import { zoneId as seatSpaceId } from '../spaces.js'
import { asNumber, asString } from './values.js'

const LIST_ANY = { kind: 'list' as const, of: { kind: 'any' as const } }

function define(def: PrimitiveDef): void {
  if (!getPrimitive(def.name)) definePrimitive(def)
}

/** Next free id `<base>#<n>` for a created entity. */
function freshId(entities: ReadonlyMap<string, Entity>, base: string): string {
  let n = 1
  while (entities.has(`${base}#${n}`)) n++
  return `${base}#${n}`
}

export function registerStateQueries(): void {
  define({
    name: 'players',
    params: {},
    returns: LIST_ANY,
    run: (ctx) => ctx.state.players.filter((p) => p.status === 'active').map((p) => p.id),
  })

  define({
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

  define({
    name: 'mine',
    params: { space: { type: { kind: 'string' } } },
    returns: { kind: 'space' },
    run: (ctx, args) => seatSpaceId(asString(args['space']), ctx.actor),
  })

  define({
    name: 'of',
    params: { space: { type: { kind: 'string' } }, player: { type: { kind: 'any' } } },
    returns: { kind: 'space' },
    run: (_ctx, args) => seatSpaceId(asString(args['space']), asString(args['player'])),
  })

  define({
    name: 'per_player',
    params: { space: { type: { kind: 'string' } } },
    returns: { kind: 'list', of: { kind: 'space' } },
    run(ctx, args) {
      const space = asString(args['space'])
      return ctx.state.players.filter((p) => p.status === 'active').map((p) => seatSpaceId(space, p.id))
    },
  })

  define({
    name: 'contents',
    params: { space: { type: { kind: 'space' } } },
    returns: LIST_ANY,
    run(ctx, args) {
      const ids = ctx.state.spaces.get(asString(args['space']))?.entities ?? []
      return ids.map((id) => ctx.state.entities.get(id)).filter((e): e is Entity => e !== undefined)
    },
  })

  define({
    name: 'owner_of',
    params: { space: { type: { kind: 'space' } } },
    returns: { kind: 'any' },
    run(ctx, args) {
      const first = ctx.state.spaces.get(asString(args['space']))?.entities[0]
      return (first !== undefined ? ctx.state.entities.get(first)?.owner : null) ?? null
    },
  })

  define({
    name: 'create',
    params: {
      type: { type: { kind: 'string' } },
      to: { type: { kind: 'space' } },
      owner: { type: { kind: 'any' }, optional: true },
    },
    returns: { kind: 'entity' },
    run(ctx, args) {
      const name = asString(args['type'])
      const to = asString(args['to'])
      const owner = args['owner'] === undefined || args['owner'] === false ? null : asString(args['owner'])
      const template = ctx.definition.entityTemplates.find((t) => t.id === name)
      const type = template?.type ?? name
      const typeDef = ctx.definition.entityTypes[type]
      if (!template && !typeDef) throw new Error(`create: unknown entity type or template "${name}"`)
      const props: Record<string, unknown> = {}
      for (const [key, def] of Object.entries(typeDef?.props ?? {})) {
        if (def.default !== undefined) props[key] = structuredClone(def.default)
      }
      Object.assign(props, structuredClone(template?.props ?? {}))
      const entity: Entity = {
        id: freshId(ctx.state.entities, template?.id ?? type),
        type,
        tags: [...(template?.tags ?? typeDef?.tags ?? [])],
        props,
        space: to,
        owner,
      }
      ctx.emit({ type: 'entity_created', payload: { entity } })
      return entity
    },
  })

  define({
    name: 'populate',
    params: { type: { type: { kind: 'string' } }, to: { type: { kind: 'space' } } },
    returns: LIST_ANY,
    run(ctx, args) {
      const type = asString(args['type'])
      const to = asString(args['to'])
      const rows = ctx.definition.entityTemplates.filter((t) => t.type === type)
      if (rows.length === 0) throw new Error(`populate: no table rows for entity type "${type}"`)
      const made: Entity[] = []
      const taken = new Set<string>()
      for (const row of rows) {
        const copies = Math.max(1, Math.floor(asNumber(row.copies)))
        for (let k = 1; k <= copies; k++) {
          const id = copies === 1 ? row.id : `${row.id}#${k}`
          if (ctx.state.entities.has(id) || taken.has(id)) throw new Error(`populate: entity "${id}" already exists`)
          taken.add(id)
          const entity: Entity = {
            id,
            type,
            tags: [...row.tags],
            props: structuredClone(row.props),
            space: to,
            owner: null,
          }
          ctx.emit({ type: 'entity_created', payload: { entity } })
          made.push(entity)
        }
      }
      return made
    },
  })
}
