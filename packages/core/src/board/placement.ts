/**
 * Placing entities on board spaces (D22), validated against the topology.
 *
 * An entity type declares where it may stand and under which rule, all as YAML
 * props on `entities.<type>.props`:
 *
 *   on:         tile | edge | vertex        which kind of board space it stands on
 *   supply:     15                          at most this many per owner on the board
 *   placement:  <expression>                the legality rule (optional)
 *
 * The `placement` expression is evaluated once per candidate space with the
 * bindings `at` (candidate space id), `owner` (the player placing), `free`
 * (setup / free placement) and `anchor` (an optional space the new piece must
 * relate to, `false` when unused). Without a `placement` rule the only
 * requirement is that no entity of the same type is already there.
 *
 *   legalSpots(type, owner?, free?, anchor?)   every legal space, in board order
 *   placeable(type, at, owner?, free?, anchor?)  is one space legal
 *   place(type, at, owner?, free?, anchor?)    validate, then create the entity
 *
 * Adjacency lives in the expression itself, using the topology queries
 * (`adjacentVertices`, `adjacentEdges`, `adjacentTiles`, `neighbors`) and the
 * entity queries (`occupied`, `ownerAt`, `entitiesAt`).
 */

import type { EffectNode } from '../types/concepts.js'
import { parseExpression } from '../parser/index.js'
import { definePrimitive, getPrimitive, type PrimitiveContext, type PrimitiveDef } from '../primitives/registry.js'
import { createEntity } from '../primitives/entities.js'
import { entitiesAtSpace, typeDefaults } from '../primitives/space-ops.js'
import { asString, isTruthy } from '../primitives/values.js'
import { boardTopology } from './primitives.js'

const ANY = { kind: 'any' as const }

function define(def: PrimitiveDef): void {
  if (!getPrimitive(def.name)) definePrimitive(def)
}

const parsed = new Map<string, EffectNode>()

function ruleExpression(source: string): EffectNode {
  let node = parsed.get(source)
  if (!node) {
    node = parseExpression(source.trim())
    parsed.set(source, node)
  }
  return node
}

interface PlaceQuery {
  type: string
  owner: string
  free: boolean
  anchor: unknown
}

function query(ctx: PrimitiveContext, args: Record<string, unknown>): PlaceQuery {
  const owner = args['owner'] === undefined || args['owner'] === false ? ctx.actor : asString(args['owner'])
  return {
    type: asString(args['type']),
    owner,
    free: args['free'] !== undefined && isTruthy(args['free']),
    anchor: args['anchor'] === undefined ? false : args['anchor'],
  }
}

function spaceKindOf(props: Record<string, unknown>, type: string): string {
  const on = props['on']
  if (typeof on !== 'string') throw new Error(`Entity type "${type}" must declare props.on (tile, edge or vertex)`)
  return on
}

function candidates(ctx: PrimitiveContext, on: string, type: string): readonly string[] {
  const topology = boardTopology(ctx)
  if (on === 'tile') return topology.tiles
  if (on === 'edge') return topology.edges
  if (on === 'vertex') return topology.vertices
  throw new Error(`Entity type "${type}": props.on must be tile, edge or vertex (got "${on}")`)
}

/** False once the owner has all `supply` pieces of the type on the board. */
function hasSupply(ctx: PrimitiveContext, q: PlaceQuery, props: Record<string, unknown>): boolean {
  const supply = props['supply']
  if (typeof supply !== 'number') return true
  let onBoard = 0
  for (const e of ctx.state.entities.values()) if (e.type === q.type && e.owner === q.owner) onBoard++
  return onBoard < supply
}

function isLegal(
  ctx: PrimitiveContext,
  q: PlaceQuery,
  props: Record<string, unknown>,
  at: string,
  supplyLeft: boolean,
): boolean {
  if (!supplyLeft) return false
  const topology = boardTopology(ctx)
  if (topology.kindOf(at) !== spaceKindOf(props, q.type)) return false

  const rule = props['placement']
  if (typeof rule !== 'string') return entitiesAtSpace(ctx, at, q.type).length === 0
  return isTruthy(ctx.eval(ruleExpression(rule), { at, owner: q.owner, free: q.free, anchor: q.anchor }))
}

const PLACE_PARAMS = {
  type: { type: { kind: 'string' as const } },
  owner: { type: { kind: 'player' as const }, optional: true },
  free: { type: { kind: 'boolean' as const }, optional: true },
  anchor: { type: ANY, optional: true },
}

export function registerPlacementPrimitives(): void {
  define({
    name: 'legalSpots',
    params: PLACE_PARAMS,
    returns: { kind: 'list', of: { kind: 'space' } },
    run(ctx, args) {
      const q = query(ctx, args)
      const props = typeDefaults(ctx, q.type)
      const supplyLeft = hasSupply(ctx, q, props)
      if (!supplyLeft) return []
      return candidates(ctx, spaceKindOf(props, q.type), q.type).filter((at) => isLegal(ctx, q, props, at, true))
    },
  })

  define({
    name: 'placeable',
    params: {
      type: PLACE_PARAMS.type,
      at: { type: ANY },
      owner: PLACE_PARAMS.owner,
      free: PLACE_PARAMS.free,
      anchor: PLACE_PARAMS.anchor,
    },
    returns: { kind: 'boolean' },
    run(ctx, args) {
      const q = query(ctx, args)
      const props = typeDefaults(ctx, q.type)
      return isLegal(ctx, q, props, asString(args['at']), hasSupply(ctx, q, props))
    },
  })

  define({
    name: 'place',
    params: {
      type: PLACE_PARAMS.type,
      at: { type: ANY },
      owner: PLACE_PARAMS.owner,
      free: PLACE_PARAMS.free,
      anchor: PLACE_PARAMS.anchor,
    },
    returns: { kind: 'entity' },
    run(ctx, args) {
      const q = query(ctx, args)
      const at = asString(args['at'])
      const props = typeDefaults(ctx, q.type)
      if (!isLegal(ctx, q, props, at, hasSupply(ctx, q, props))) {
        throw new Error(`Illegal placement: ${q.type} for ${q.owner} at "${at}"`)
      }
      return createEntity(ctx, q.type, at, q.owner)
    },
  })
}
