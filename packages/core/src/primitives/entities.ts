/**
 * Entity, space, template and resource-cost primitives callable from YAML.
 *
 *   entities(sel?)             all entities whose type or tag is `sel`
 *   entitiesAt(space, sel?)    entities standing on a space (board tile / edge / vertex, deck, ...)
 *   occupied(space, sel?)      is anything (matching `sel`) on the space
 *   ownerAt(space, sel?)       owner of the first entity on the space, or false
 *   spaceOf(entity)            the space an entity stands on
 *   templates(type)            ids of the YAML table rows (cards/*.yaml) of an entity type
 *   typeProp(type, prop)       a prop default declared on an entity type in game.yaml
 *   rule(id)                   a `rules:` constant
 *   players() / round()        seat ids / current round number
 *   create(type, at, owner?)   spawn an entity of a declared type onto a space
 *   destroy(entity)            remove an entity
 *   populate(type, into)       spawn one entity per table-row copy of a type into a space
 *   afford(cost) / spend(cost) pay a `{ stat: n }` cost from the actor's stats
 *
 * Costs are plain `{ stat: n }` maps, so a pack keeps them as YAML data
 * (`entities.<type>.props.cost`) and spends them with `spend(typeProp(road, cost))`.
 */

import type { Entity, Modifier } from '../types/concepts.js'
import { definePrimitive, getPrimitive, type PrimitiveContext, type PrimitiveDef } from './registry.js'
import { asEntityId, asNumber, asString } from './values.js'

const ANY = { kind: 'any' as const }
const LIST_ANY = { kind: 'list' as const, of: ANY }

function define(def: PrimitiveDef): void {
  if (!getPrimitive(def.name)) definePrimitive(def)
}

/** Does an entity match a selector: its type name or one of its tags? */
export function matchesSelector(entity: Entity, selector: string | undefined): boolean {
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

/** A space id from a string or an entity (its own space is used for entities). */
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

/** Spawn one entity of a declared type; ids are `<type>#<n>` and never reused. */
export function createEntity(
  ctx: PrimitiveContext,
  type: string,
  at: string,
  owner: string | null,
  serial?: { n: number },
): Entity {
  const def = ctx.definition.entityTypes[type]
  if (!def) throw new Error(`Unknown entity type "${type}" (declare it under entities: in game.yaml)`)
  if (serial === undefined) {
    let made = 0
    for (const e of ctx.state.log) {
      if (e.type === 'entity_created' && (e.payload['entity'] as Entity | undefined)?.type === type) made++
    }
    serial = { n: made }
  }
  serial.n += 1
  const entity: Entity = {
    id: `${type}#${serial.n}`,
    type,
    tags: [...def.tags],
    props: typeDefaults(ctx, type),
    space: at,
    owner,
  }
  ctx.emit({ type: 'entity_created', payload: { entity } })
  return ctx.state.entities.get(entity.id) ?? entity
}

type Cost = Record<string, number>

function asCost(value: unknown): Cost {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Expected a cost map such as { brick: 1 }')
  }
  const cost: Cost = {}
  for (const [stat, n] of Object.entries(value as Record<string, unknown>)) cost[stat] = asNumber(n)
  return cost
}

function canAfford(ctx: PrimitiveContext, cost: Cost): boolean {
  return Object.entries(cost).every(([stat, n]) => ctx.getStat(stat, ctx.actor) >= n)
}

export function registerEntityPrimitives(): void {
  define({
    name: 'entities',
    params: { selector: { type: { kind: 'string' }, optional: true } },
    returns: LIST_ANY,
    run(ctx, args) {
      const selector = optionalSelector(args['selector'])
      return [...ctx.state.entities.values()].filter((e) => matchesSelector(e, selector))
    },
  })

  define({
    name: 'entitiesAt',
    params: { space: { type: ANY }, selector: { type: { kind: 'string' }, optional: true } },
    returns: LIST_ANY,
    run: (ctx, args) => entitiesAtSpace(ctx, spaceArg(args['space']), optionalSelector(args['selector'])),
  })

  define({
    name: 'occupied',
    params: { space: { type: ANY }, selector: { type: { kind: 'string' }, optional: true } },
    returns: { kind: 'boolean' },
    run: (ctx, args) =>
      entitiesAtSpace(ctx, spaceArg(args['space']), optionalSelector(args['selector'])).length > 0,
  })

  define({
    name: 'ownerAt',
    params: { space: { type: ANY }, selector: { type: { kind: 'string' }, optional: true } },
    returns: ANY,
    run(ctx, args) {
      const first = entitiesAtSpace(ctx, spaceArg(args['space']), optionalSelector(args['selector']))[0]
      return first?.owner ?? false
    },
  })

  define({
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

  define({
    name: 'templates',
    params: { type: { type: { kind: 'string' } } },
    returns: LIST_ANY,
    run(ctx, args) {
      const type = asString(args['type'])
      return ctx.definition.entityTemplates.filter((t) => t.type === type).map((t) => t.id)
    },
  })

  define({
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

  define({
    name: 'rule',
    params: { id: { type: { kind: 'string' } } },
    returns: ANY,
    run(ctx, args) {
      const id = asString(args['id'])
      if (!ctx.definition.ruleDefinitions.some((r) => r.id === id)) {
        throw new Error(`Unknown rule "${id}" (declare it under rules: in game.yaml)`)
      }
      return ctx.getRule(id)
    },
  })

  define({
    name: 'players',
    params: {},
    returns: LIST_ANY,
    run: (ctx) => ctx.state.players.filter((p) => p.status === 'active').map((p) => p.id),
  })

  define({
    name: 'round',
    params: {},
    returns: { kind: 'number' },
    run: (ctx) => ctx.state.flowState.round,
  })

  define({
    name: 'create',
    params: {
      type: { type: { kind: 'string' } },
      at: { type: ANY },
      owner: { type: { kind: 'player' }, optional: true },
    },
    returns: { kind: 'entity' },
    run(ctx, args) {
      const owner = args['owner'] === undefined || args['owner'] === false ? null : asString(args['owner'])
      return createEntity(ctx, asString(args['type']), asString(args['at']), owner)
    },
  })

  define({
    name: 'destroy',
    params: { entity: { type: { kind: 'entity' } } },
    returns: ANY,
    run(ctx, args) {
      const id = asEntityId(args['entity'])
      const entity = ctx.state.entities.get(id)
      if (!entity) throw new Error(`Unknown entity "${id}"`)
      ctx.emit({ type: 'entity_destroyed', payload: { entity: id, from: entity.space } })
      return id
    },
  })

  define({
    name: 'populate',
    params: { type: { type: { kind: 'string' } }, into: { type: { kind: 'space' } } },
    returns: { kind: 'number' },
    run(ctx, args) {
      const type = asString(args['type'])
      const into = asString(args['into'])
      let made = 0
      for (const t of ctx.definition.entityTemplates) {
        if (t.type !== type) continue
        for (let copy = 1; copy <= t.copies; copy++) {
          const entity: Entity = {
            id: t.copies > 1 ? `${t.id}#${copy}` : t.id,
            type: t.type,
            tags: [...t.tags],
            props: structuredClone(t.props),
            space: into,
            owner: null,
          }
          ctx.emit({ type: 'entity_created', payload: { entity } })
          made++
        }
      }
      return made
    },
  })

  define({
    name: 'afford',
    params: { cost: { type: ANY } },
    returns: { kind: 'boolean' },
    run: (ctx, args) => canAfford(ctx, asCost(args['cost'])),
  })

  define({
    name: 'spend',
    params: { cost: { type: ANY } },
    returns: ANY,
    run(ctx, args) {
      const cost = asCost(args['cost'])
      // Check first: a fizzle must not leave a half-paid cost behind.
      if (!canAfford(ctx, cost)) ctx.fizzle()
      for (const [stat, n] of Object.entries(cost)) {
        if (n === 0) continue
        const modifier: Modifier = {
          id: `mod_${ctx.state.modifiers.length + 1}`,
          statId: stat,
          target: ctx.actor,
          layer: 'add',
          value: -n,
          source: ctx.actor,
          scope: { type: 'permanent' },
        }
        ctx.emit({ type: 'stat_modified', payload: { modifier, target: ctx.actor, stat, amount: -n } })
      }
      return cost
    },
  })
}
