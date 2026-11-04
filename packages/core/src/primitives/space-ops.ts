/**
 * Space and entity queries: name a space instance, list what is in it, find
 * entities by type, tag, owner or position, and read the card tables.
 *
 *   zone(hand [, player])         one seat copy of a per-player space (default: the actor),
 *                                 or any keyed pile of a declared space: `zone(supply, card.id)`
 *   zones(hand [, status])        every active seat copy, e.g. for `deal`
 *   contents(space)               the entities in a space, top of a deck first
 *   is_empty(space)               nothing in the space
 *   entities(sel?)                every entity whose type or tag is `sel`
 *   entitiesAt(space, sel?)       entities standing on a space (board tile / edge / vertex, deck, ...)
 *   occupied(space, sel?)         is anything (matching `sel`) on the space
 *   ownerAt(space, sel?)          owner of the first entity on the space, null when none
 *   spaceOf(entity)               the space an entity stands on
 *   owned_by(player?, sel?)       entities a seat owns, wherever they are (default: the actor)
 *   where(sel, player?)           the space holding the first entity of type/tag `sel` the seat owns, null if none
 *   prop(x, key, fallback?)       an entity prop, or the props of a board node / edge
 *   typeProp(type, prop)          a prop default declared on an entity type in game.yaml
 *   templates(sel?)               card-table rows (cards/*.yaml) as entity-like records whose
 *                                 type or tag is `sel`; `props.copies` is the copy count of the row
 */

import type { Entity } from '../types/concepts.js'
import type { EntityTemplate } from '../types/state.js'
import { zoneId } from '../spaces.js'
import { definePrimitive, getPrimitive, type PrimitiveContext } from './registry.js'
import { parseSeatStatus, seatsWithStatus } from './game-ops.js'
import { asEntityId, asString, isEntity } from './values.js'

const ANY = { kind: 'any' as const }
const LIST_ANY = { kind: 'list' as const, of: ANY }
const SEL = { type: { kind: 'string' as const }, optional: true }

/** Does an entity match a selector: its type name or one of its tags? */
export function matchesSelector(
  entity: { type: string; tags: readonly string[] },
  selector: string | undefined,
): boolean {
  return selector === undefined || entity.type === selector || entity.tags.includes(selector)
}

export function entitiesAtSpace(ctx: PrimitiveContext, space: string, selector?: string): Entity[] {
  const ids = ctx.state.spaces.get(space)?.entities ?? []
  const out: Entity[] = []
  for (const id of ids) {
    const entity = ctx.state.entities.get(id)
    if (entity && matchesSelector(entity, selector)) out.push(entity)
  }
  return out
}

/** Prop keys the loader added for the interpreter; not game data. */
const INTERNAL_PROP = /^_compiled_/

export function plainProps(template: EntityTemplate): Record<string, unknown> {
  const props: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(template.props)) {
    if (!INTERNAL_PROP.test(key)) props[key] = structuredClone(value)
  }
  return props
}

/** A table row as an entity-like record (so `t.id`, `t.props.cost` and `choose(...)` work). */
export function templateRecord(template: EntityTemplate): Entity {
  return {
    id: template.id,
    type: template.type,
    tags: [...template.tags],
    props: { ...plainProps(template), copies: template.copies },
    space: '',
    owner: null,
  }
}

/** A space id from a string or an entity (an entity stands for the space it is on). */
function spaceArg(value: unknown): string {
  if (value !== null && typeof value === 'object' && 'space' in value) return (value as Entity).space
  return asString(value)
}

function optionalSelector(value: unknown): string | undefined {
  return value === undefined ? undefined : asString(value)
}

/** Props declared on an entity type in game.yaml (`entities.<type>.props`), with their defaults. */
export function typeDefaults(ctx: PrimitiveContext, type: string): Record<string, unknown> {
  const def = ctx.definition.entityTypes[type]
  if (!def) throw new Error(`Unknown entity type "${type}" (declare it under entities: in game.yaml)`)
  const out: Record<string, unknown> = {}
  for (const [name, prop] of Object.entries(def.props)) {
    if (prop.default !== undefined) out[name] = structuredClone(prop.default)
  }
  return out
}

/** Author data on a board node or edge (`{ id: lab, research: true }`). */
function boardProps(
  board:
    | {
        nodes?: { id: string; props?: Record<string, unknown> }[]
        edges?: { id?: string; a: string; b: string; props?: Record<string, unknown> }[]
      }
    | undefined,
  id: string,
): Record<string, unknown> | undefined {
  const node = board?.nodes?.find((n) => n.id === id)
  if (node) return node.props
  return board?.edges?.find((e) => (e.id ?? `${e.a}-${e.b}`) === id)?.props
}

export function registerSpaceOps(): void {
  if (getPrimitive('contents')) return

  definePrimitive({
    name: 'zone',
    params: { name: { type: { kind: 'string' } }, key: { type: ANY, optional: true } },
    returns: { kind: 'space' },
    run: (ctx, args) =>
      zoneId(asString(args['name']), args['key'] === undefined ? ctx.actor : asString(args['key'])),
  })

  definePrimitive({
    name: 'zones',
    params: { name: { type: { kind: 'string' } }, status: { type: { kind: 'string' }, optional: true } },
    returns: { kind: 'list', of: { kind: 'space' } },
    run(ctx, args) {
      const name = asString(args['name'])
      return seatsWithStatus(ctx, parseSeatStatus(args['status'])).map((p) => zoneId(name, p.id))
    },
  })

  definePrimitive({
    name: 'contents',
    params: { space: { type: { kind: 'space' } } },
    returns: LIST_ANY,
    run: (ctx, args) => entitiesAtSpace(ctx, asString(args['space'])),
  })

  definePrimitive({
    name: 'is_empty',
    params: { space: { type: { kind: 'space' } } },
    returns: { kind: 'boolean' },
    run: (ctx, args) => (ctx.state.spaces.get(asString(args['space']))?.entities.length ?? 0) === 0,
  })

  definePrimitive({
    name: 'entities',
    params: { selector: SEL },
    returns: LIST_ANY,
    run: (ctx, args) =>
      [...ctx.state.entities.values()].filter((e) => matchesSelector(e, optionalSelector(args['selector']))),
  })

  definePrimitive({
    name: 'entitiesAt',
    params: { space: { type: ANY }, selector: SEL },
    returns: LIST_ANY,
    run: (ctx, args) => entitiesAtSpace(ctx, spaceArg(args['space']), optionalSelector(args['selector'])),
  })

  definePrimitive({
    name: 'occupied',
    params: { space: { type: ANY }, selector: SEL },
    returns: { kind: 'boolean' },
    run: (ctx, args) =>
      entitiesAtSpace(ctx, spaceArg(args['space']), optionalSelector(args['selector'])).length > 0,
  })

  definePrimitive({
    name: 'ownerAt',
    params: { space: { type: ANY }, selector: SEL },
    returns: ANY,
    run(ctx, args) {
      const first = entitiesAtSpace(ctx, spaceArg(args['space']), optionalSelector(args['selector']))[0]
      return first?.owner ?? null
    },
  })

  definePrimitive({
    name: 'spaceOf',
    params: { entity: { type: ANY } },
    returns: { kind: 'space' },
    run(ctx, args) {
      const id = asEntityId(args['entity'])
      const entity = ctx.state.entities.get(id)
      if (!entity) throw new Error(`Unknown entity "${id}"`)
      return entity.space
    },
  })

  definePrimitive({
    name: 'owned_by',
    params: { player: { type: { kind: 'player' }, optional: true }, selector: SEL },
    returns: LIST_ANY,
    run(ctx, args) {
      const seat = args['player'] === undefined ? ctx.actor : asString(args['player'])
      const selector = optionalSelector(args['selector'])
      return [...ctx.state.entities.values()].filter((e) => e.owner === seat && matchesSelector(e, selector))
    },
  })

  definePrimitive({
    name: 'where',
    params: { selector: { type: { kind: 'string' } }, player: { type: { kind: 'player' }, optional: true } },
    returns: ANY,
    run(ctx, args) {
      const seat = args['player'] === undefined ? ctx.actor : asString(args['player'])
      const selector = asString(args['selector'])
      const found = [...ctx.state.entities.values()].find((e) => e.owner === seat && matchesSelector(e, selector))
      return found ? found.space : null
    },
  })

  definePrimitive({
    name: 'prop',
    params: {
      from: { type: ANY },
      key: { type: { kind: 'string' } },
      fallback: { type: ANY, optional: true },
    },
    returns: ANY,
    run(ctx, args) {
      const from = args['from']
      const key = asString(args['key'])
      let props: Record<string, unknown> | undefined
      if (isEntity(from)) {
        props = from.props
      } else if (from !== null && from !== undefined && from !== false) {
        const id = asString(from)
        props = ctx.state.entities.get(id)?.props ?? boardProps(ctx.definition.board, id)
      }
      const value = props?.[key]
      if (value !== undefined) return value
      return args['fallback'] === undefined ? null : args['fallback']
    },
  })

  definePrimitive({
    name: 'typeProp',
    params: { type: { type: { kind: 'string' } }, prop: { type: { kind: 'string' } } },
    returns: ANY,
    run(ctx, args) {
      const type = asString(args['type'])
      const prop = asString(args['prop'])
      const defaults = typeDefaults(ctx, type)
      if (!(prop in defaults)) throw new Error(`Entity type "${type}" declares no prop "${prop}"`)
      return defaults[prop]
    },
  })

  definePrimitive({
    name: 'templates',
    params: { selector: SEL },
    returns: LIST_ANY,
    run(ctx, args) {
      const selector = optionalSelector(args['selector'])
      return ctx.definition.entityTemplates.filter((t) => matchesSelector(t, selector)).map(templateRecord)
    },
  })
}
