/**
 * Entity creation and destruction, and resource costs, callable from YAML.
 *
 *   create(name, to, owner?, n?)   one new entity of a declared type, or of a card-table row
 *                                  by id; with `n` it makes n copies and returns the list.
 *                                  Ids are `<name>#<k>`, never reused. The owner defaults to
 *                                  the seat when `to` is a per-player space, else nobody
 *   destroy(entity)                remove an entity
 *   populate(type, to, owner?, where?, opaque?)
 *                                  one entity per copy of every table row of an entity type
 *                                  (optionally only rows matching the `where` predicate).
 *                                  Ids are the row id (`row#k` for several copies, `row:owner`
 *                                  with an owner). With `opaque: true` the order is shuffled
 *                                  with the seeded RNG and ids are `<type>_<n>`, so a card
 *                                  face-down in a hidden space cannot be told from its id.
 *                                  Returns how many were made
 *   afford(cost) / spend(cost)     pay a `{ stat: n }` cost from the actor stats
 *
 * Every entity made from a table row remembers it in `props.template`, which is
 * where `apply(card.on_play)` finds the row effect. Costs are plain `{ stat: n }`
 * maps, so a pack keeps them as YAML data (`entities.<type>.props.cost`) and
 * spends them with `spend(typeProp(road, cost))`.
 */

import type { EffectNode, Entity, Modifier } from '../types/concepts.js'
import type { EntityTemplate } from '../types/state.js'
import { ownerOfSpace } from '../spaces.js'
import { definePrimitive, getPrimitive, type PrimitiveContext } from './registry.js'
import { plainProps, templateRecord, typeDefaults } from './space-ops.js'
import { asEntityId, asNumber, asString, evalOverItem, isTruthy } from './values.js'

const ANY = { kind: 'any' as const }

/** Owner argument: absent or `false` means none. */
function ownerArg(value: unknown): string | null | undefined {
  if (value === undefined) return undefined
  return value === false || value === null ? null : asString(value)
}

/** Next unused `<base>#<k>`; ids of destroyed entities are not handed out again. */
function freshId(ctx: PrimitiveContext, base: string, serial: { n: number }): string {
  if (serial.n === 0) {
    let made = 0
    const prefix = `${base}#`
    for (const e of ctx.state.log) {
      const id = e.type === 'entity_created' ? (e.payload['entity'] as Entity | undefined)?.id : undefined
      if (typeof id === 'string' && id.startsWith(prefix)) made++
    }
    serial.n = made
  }
  let id: string
  do {
    serial.n += 1
    id = `${base}#${serial.n}`
  } while (ctx.state.entities.has(id))
  return id
}

/**
 * Create one entity of a declared type, or from a card-table row (by id), on
 * `at`. Props come from the type defaults, then the row.
 */
export function createEntity(
  ctx: PrimitiveContext,
  name: string,
  at: string,
  owner?: string | null,
  serial: { n: number } = { n: 0 },
): Entity {
  const row = ctx.definition.entityTemplates.find((t) => t.id === name)
  const type = row?.type ?? name
  const typeDef = ctx.definition.entityTypes[type]
  if (!row && !typeDef) throw new Error(`create: unknown entity type or table row "${name}"`)
  const props: Record<string, unknown> = typeDef ? typeDefaults(ctx, type) : {}
  if (row) Object.assign(props, plainProps(row), { template: row.id })
  const entity: Entity = {
    id: freshId(ctx, row?.id ?? type, serial),
    type,
    tags: [...(row?.tags ?? typeDef?.tags ?? [])],
    props,
    space: at,
    owner: owner !== undefined ? owner : (ownerOfSpace(ctx.definition.spaceDefinitions, at) ?? null),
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

/** Table rows of one entity type, with copies, in table order; `where` filters rows. */
function rowQueue(ctx: PrimitiveContext, type: string, where: EffectNode | undefined): EntityTemplate[] {
  const queue: EntityTemplate[] = []
  for (const row of ctx.definition.entityTemplates) {
    if (row.type !== type) continue
    if (where && !isTruthy(evalOverItem(ctx, where, templateRecord(row)))) continue
    for (let i = 0; i < row.copies; i++) queue.push(row)
  }
  return queue
}

export function registerEntityPrimitives(): void {
  if (getPrimitive('create')) return

  definePrimitive({
    name: 'create',
    params: {
      name: { type: { kind: 'string' } },
      to: { type: { kind: 'space' } },
      owner: { type: { kind: 'player' }, optional: true },
      n: { type: { kind: 'number' }, optional: true },
    },
    returns: ANY,
    run(ctx, args) {
      const name = asString(args['name'])
      const to = asString(args['to'])
      const owner = ownerArg(args['owner'])
      if (args['n'] === undefined) return createEntity(ctx, name, to, owner)
      const serial = { n: 0 }
      const count = Math.max(0, Math.floor(asNumber(args['n'])))
      return Array.from({ length: count }, () => createEntity(ctx, name, to, owner, serial))
    },
  })

  definePrimitive({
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

  definePrimitive({
    name: 'populate',
    params: {
      type: { type: { kind: 'string' } },
      to: { type: { kind: 'space' } },
      owner: { type: { kind: 'player' }, optional: true },
      where: { type: { kind: 'expr' }, optional: true },
      opaque: { type: { kind: 'boolean' }, optional: true },
    },
    returns: { kind: 'number' },
    run(ctx, args) {
      const type = asString(args['type'])
      const to = asString(args['to'])
      const owner = ownerArg(args['owner'])
      const where = args['where'] as EffectNode | undefined
      const opaque = args['opaque'] !== undefined && isTruthy(args['opaque'])
      if (!ctx.definition.entityTypes[type] && !ctx.definition.entityTemplates.some((t) => t.type === type)) {
        throw new Error(`populate: unknown entity type "${type}"`)
      }
      const seatOwner = owner !== undefined ? owner : (ownerOfSpace(ctx.definition.spaceDefinitions, to) ?? null)
      const queue = rowQueue(ctx, type, where)

      if (opaque) {
        // Fisher-Yates with the seeded RNG: ids are assigned in this order.
        for (let i = queue.length - 1; i > 0; i--) {
          const j = ctx.randomInt(0, i)
          const tmp = queue[i]!
          queue[i] = queue[j]!
          queue[j] = tmp
        }
      }

      let n = 0
      const copyOf = new Map<string, number>()
      for (const row of queue) {
        let id: string
        if (opaque) {
          do {
            n += 1
            id = `${type}_${n}`
          } while (ctx.state.entities.has(id))
        } else {
          const copy = (copyOf.get(row.id) ?? 0) + 1
          copyOf.set(row.id, copy)
          const base = owner ? `${row.id}:${owner}` : row.id
          id = row.copies > 1 ? `${base}#${copy}` : base
          if (ctx.state.entities.has(id)) throw new Error(`populate: entity "${id}" already exists`)
        }
        const entity: Entity = {
          id,
          type: row.type,
          tags: [...row.tags],
          props: { ...typeDefaultsOrEmpty(ctx, type), ...plainProps(row), template: row.id },
          space: to,
          owner: seatOwner,
        }
        ctx.emit({ type: 'entity_created', payload: { entity } })
      }
      return queue.length
    },
  })

  definePrimitive({
    name: 'afford',
    params: { cost: { type: ANY } },
    returns: { kind: 'boolean' },
    run: (ctx, args) => canAfford(ctx, asCost(args['cost'])),
  })

  definePrimitive({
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

function typeDefaultsOrEmpty(ctx: PrimitiveContext, type: string): Record<string, unknown> {
  return ctx.definition.entityTypes[type] ? typeDefaults(ctx, type) : {}
}
