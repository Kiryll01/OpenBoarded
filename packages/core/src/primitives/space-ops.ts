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
 *
 * Each primitive is a thin wrapper over the typed helper of the same name in
 * ../rules/helpers.js (BOO-184) — one implementation, callable from
 * TypeScript rules directly.
 */

import { definePrimitive, getPrimitive } from './registry.js'
import { asEntityId, asString } from './values.js'
import {
  contents,
  entities,
  entitiesAt,
  isEmpty,
  occupied,
  ownerAt,
  ownedBy,
  propOf,
  spaceOf,
  templates,
  typeProp,
  where,
  zone,
  zones,
} from '../rules/helpers.js'

// Re-exported for existing engine internals (placement, entity ops).
export {
  matchesSelector,
  entitiesAtSpace,
  plainProps,
  templateRecord,
  typeDefaults,
} from '../rules/helpers.js'

const ANY = { kind: 'any' as const }
const LIST_ANY = { kind: 'list' as const, of: ANY }
const SEL = { type: { kind: 'string' as const }, optional: true }

function optionalSelector(value: unknown): string | undefined {
  return value === undefined ? undefined : asString(value)
}

export function registerSpaceOps(): void {
  if (getPrimitive('contents')) return

  definePrimitive({
    name: 'zone',
    params: { name: { type: { kind: 'string' } }, key: { type: ANY, optional: true } },
    returns: { kind: 'space' },
    run: (ctx, args) =>
      zone(ctx, asString(args['name']), args['key'] === undefined ? undefined : asString(args['key'])),
  })

  definePrimitive({
    name: 'zones',
    params: { name: { type: { kind: 'string' } }, status: { type: { kind: 'string' }, optional: true } },
    returns: { kind: 'list', of: { kind: 'space' } },
    run: (ctx, args) => zones(ctx, asString(args['name']), optionalSelector(args['status'])),
  })

  definePrimitive({
    name: 'contents',
    params: { space: { type: { kind: 'space' } } },
    returns: LIST_ANY,
    run: (ctx, args) => contents(ctx, asString(args['space'])),
  })

  definePrimitive({
    name: 'is_empty',
    params: { space: { type: { kind: 'space' } } },
    returns: { kind: 'boolean' },
    run: (ctx, args) => isEmpty(ctx, asString(args['space'])),
  })

  definePrimitive({
    name: 'entities',
    params: { selector: SEL },
    returns: LIST_ANY,
    run: (ctx, args) => entities(ctx, optionalSelector(args['selector'])),
  })

  definePrimitive({
    name: 'entitiesAt',
    params: { space: { type: ANY }, selector: SEL },
    returns: LIST_ANY,
    run: (ctx, args) => entitiesAt(ctx, args['space'] as string, optionalSelector(args['selector'])),
  })

  definePrimitive({
    name: 'occupied',
    params: { space: { type: ANY }, selector: SEL },
    returns: { kind: 'boolean' },
    run: (ctx, args) => occupied(ctx, args['space'] as string, optionalSelector(args['selector'])),
  })

  definePrimitive({
    name: 'ownerAt',
    params: { space: { type: ANY }, selector: SEL },
    returns: ANY,
    run: (ctx, args) => ownerAt(ctx, args['space'] as string, optionalSelector(args['selector'])),
  })

  definePrimitive({
    name: 'spaceOf',
    params: { entity: { type: ANY } },
    returns: { kind: 'space' },
    run: (ctx, args) => spaceOf(ctx, asEntityId(args['entity'])),
  })

  definePrimitive({
    name: 'owned_by',
    params: { player: { type: { kind: 'player' }, optional: true }, selector: SEL },
    returns: LIST_ANY,
    run: (ctx, args) =>
      ownedBy(
        ctx,
        args['player'] === undefined ? undefined : asString(args['player']),
        optionalSelector(args['selector']),
      ),
  })

  definePrimitive({
    name: 'where',
    params: { selector: { type: { kind: 'string' } }, player: { type: { kind: 'player' }, optional: true } },
    returns: ANY,
    run: (ctx, args) =>
      where(
        ctx,
        asString(args['selector']),
        args['player'] === undefined ? undefined : asString(args['player']),
      ),
  })

  definePrimitive({
    name: 'prop',
    params: {
      from: { type: ANY },
      key: { type: { kind: 'string' } },
      fallback: { type: ANY, optional: true },
    },
    returns: ANY,
    run: (ctx, args) => propOf(ctx, args['from'], asString(args['key']), args['fallback']),
  })

  definePrimitive({
    name: 'typeProp',
    params: { type: { type: { kind: 'string' } }, prop: { type: { kind: 'string' } } },
    returns: ANY,
    run: (ctx, args) => typeProp(ctx, asString(args['type']), asString(args['prop'])),
  })

  definePrimitive({
    name: 'templates',
    params: { selector: SEL },
    returns: LIST_ANY,
    run: (ctx, args) => templates(ctx, optionalSelector(args['selector'])),
  })
}
