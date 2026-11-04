/**
 * Space and card-table primitives: `contents`, `seat`, `seats`, `catalog`, `spawn`.
 *
 *   contents(space)            the entities in a space, top of a deck first
 *   seat(hand [, player])      one seat's copy of a `per: player` space (default: the actor)
 *   seats(hand [, status])     every active seat's copy, e.g. for `deal`
 *   catalog('card')            the entity templates loaded from tables, as entity-like records
 *   spawn(deck, 'card' [, t => ...])
 *                              make `copies` entities per template (optionally only those
 *                              matching the predicate) into a space
 *
 * `spawn` gives each entity an opaque id (`card_7`) in random order, so a card
 * face-down in a hidden space can never be identified from its id; the template
 * it came from is `props.template` (hidden with the rest of its props).
 */

import type { EffectNode, Entity } from '../types/concepts.js'
import type { EntityTemplate } from '../types/state.js'
import { zoneId as seatSpaceId } from '../spaces.js'
import { definePrimitive, getPrimitive, type PrimitiveContext } from './registry.js'
import { parseSeatStatus, seatsWithStatus } from './game-ops.js'
import { asString, evalOverItem, isTruthy } from './values.js'

const LIST_ANY = { kind: 'list' as const, of: { kind: 'any' as const } }

/** Prop keys the loader added for the interpreter; not game data. */
const INTERNAL_PROP = /^_compiled_/

function plainProps(template: EntityTemplate): Record<string, unknown> {
  const props: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(template.props)) {
    if (!INTERNAL_PROP.test(key)) props[key] = structuredClone(value)
  }
  return props
}

function templateRecord(template: EntityTemplate): Entity {
  return {
    id: template.id,
    type: template.type,
    tags: [...template.tags],
    props: { ...plainProps(template), copies: template.copies },
    space: '',
    owner: null,
  }
}

function templatesOf(ctx: PrimitiveContext, type: string): EntityTemplate[] {
  return ctx.definition.entityTemplates.filter((t) => t.type === type)
}

export function registerSpaceOps(): void {
  if (getPrimitive('contents')) return

  definePrimitive({
    name: 'contents',
    params: { space: { type: { kind: 'space' } } },
    returns: LIST_ANY,
    run(ctx, args) {
      const ids = ctx.state.spaces.get(asString(args['space']))?.entities ?? []
      return ids
        .map((id) => ctx.state.entities.get(id))
        .filter((e): e is Entity => e !== undefined)
    },
  })

  definePrimitive({
    name: 'seat',
    params: {
      space: { type: { kind: 'space' } },
      player: { type: { kind: 'player' }, optional: true },
    },
    returns: { kind: 'space' },
    run: (ctx, args) =>
      seatSpaceId(asString(args['space']), args['player'] === undefined ? ctx.actor : asString(args['player'])),
  })

  definePrimitive({
    name: 'seats',
    params: {
      space: { type: { kind: 'space' } },
      status: { type: { kind: 'string' }, optional: true },
    },
    returns: { kind: 'list', of: { kind: 'space' } },
    run(ctx, args) {
      const space = asString(args['space'])
      return seatsWithStatus(ctx, parseSeatStatus(args['status'])).map((p) => seatSpaceId(space, p.id))
    },
  })

  definePrimitive({
    name: 'catalog',
    params: { type: { type: { kind: 'string' } } },
    returns: LIST_ANY,
    run: (ctx, args) => templatesOf(ctx, asString(args['type'])).map(templateRecord),
  })

  definePrimitive({
    name: 'spawn',
    params: {
      space: { type: { kind: 'space' } },
      type: { type: { kind: 'string' } },
      where: { type: { kind: 'expr' }, optional: true },
    },
    returns: { kind: 'number' },
    run(ctx, args) {
      const space = asString(args['space'])
      const type = asString(args['type'])
      const where = args['where'] as EffectNode | undefined

      const queue: EntityTemplate[] = []
      for (const template of templatesOf(ctx, type)) {
        if (where && !isTruthy(evalOverItem(ctx, where, templateRecord(template)))) continue
        for (let i = 0; i < template.copies; i++) queue.push(template)
      }
      // Fisher-Yates with the seeded RNG: ids are assigned in this order.
      for (let i = queue.length - 1; i > 0; i--) {
        const j = ctx.randomInt(0, i)
        const tmp = queue[i]!
        queue[i] = queue[j]!
        queue[j] = tmp
      }

      let n = 0
      for (const template of queue) {
        let id: string
        do {
          n += 1
          id = `${type}_${n}`
        } while (ctx.state.entities.has(id))
        const entity: Entity = {
          id,
          type: template.type,
          tags: [...template.tags],
          props: { ...plainProps(template), template: template.id },
          space,
          owner: null,
        }
        ctx.emit({ type: 'entity_created', payload: { entity } })
      }
      return queue.length
    },
  })
}
