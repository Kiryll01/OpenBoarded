/**
 * Board query primitives (BOO-172): topology-aware helpers callable from YAML.
 *
 *   neighbors(x)           same-kind neighbors (tile->tiles, vertex->vertices, edge->edges)
 *   adjacentTiles(x)       tiles touching a vertex or edge
 *   adjacentVertices(x)    corners of a tile, endpoints of an edge
 *   adjacentEdges(x)       edges of a tile, edges meeting at a vertex
 *   distance(a, b)         hop count between two spaces of the same kind
 *   edgeEnds(edge)         the two vertices an edge joins
 *   edgeProp(edge, key)    author data on a graph edge (`color`, `length`, ...); null when absent
 *   boardTiles/boardEdges/boardVertices()
 *
 * `x` is a space id or an entity standing on one (its `space` is used).
 * `connected`, `longestPath` and `adjacency` also accept board edge ids (or
 * entities placed on edges) wherever they take `{a, b}` pairs.
 *
 * Each primitive is a thin wrapper over the typed helper of the same name in
 * ../rules/helpers.js (BOO-184) — one implementation, callable from
 * TypeScript rules directly.
 */

import { definePrimitive, getPrimitive } from '../primitives/registry.js'
import { asString } from '../primitives/values.js'
import {
  adjacentEdges,
  adjacentTiles,
  adjacentVertices,
  boardDistance,
  boardEdges,
  boardTiles,
  boardVertices,
  edgeEnds,
  edgeProp,
  neighbors,
} from '../rules/helpers.js'

// Re-exported for existing engine internals (built-ins, placement).
export { boardTopology, asSpaceId, asEdges } from '../rules/helpers.js'

const LIST_ANY = { kind: 'list' as const, of: { kind: 'any' as const } }

export function registerBoardPrimitives(): void {
  if (getPrimitive('neighbors')) return
  const spaceQuery = (
    name: string,
    pick: (view: Parameters<typeof neighbors>[0], space: string) => string[],
  ): void => {
    definePrimitive({
      name,
      params: { space: { type: { kind: 'any' } } },
      returns: LIST_ANY,
      run(ctx, args) {
        return pick(ctx, args['space'] as string)
      },
    })
  }
  spaceQuery('neighbors', (v, id) => neighbors(v, id))
  spaceQuery('adjacentTiles', (v, id) => adjacentTiles(v, id))
  spaceQuery('adjacentVertices', (v, id) => adjacentVertices(v, id))
  spaceQuery('adjacentEdges', (v, id) => adjacentEdges(v, id))

  definePrimitive({
    name: 'distance',
    params: { from: { type: { kind: 'any' } }, to: { type: { kind: 'any' } } },
    returns: { kind: 'number' },
    run: (ctx, args) => boardDistance(ctx, args['from'] as string, args['to'] as string),
  })

  definePrimitive({
    name: 'edgeEnds',
    params: { edge: { type: { kind: 'any' } } },
    returns: LIST_ANY,
    run: (ctx, args) => edgeEnds(ctx, args['edge'] as string),
  })

  definePrimitive({
    name: 'edgeProp',
    params: { edge: { type: { kind: 'any' } }, key: { type: { kind: 'string' } } },
    returns: { kind: 'any' },
    run: (ctx, args) => edgeProp(ctx, args['edge'] as string, asString(args['key'])),
  })

  const listing = (name: string, pick: (view: Parameters<typeof boardEdges>[0]) => string[]): void => {
    definePrimitive({
      name,
      params: {},
      returns: LIST_ANY,
      run(ctx) {
        return pick(ctx)
      },
    })
  }
  listing('boardTiles', (v) => boardTiles(v))
  listing('boardEdges', (v) => boardEdges(v))
  listing('boardVertices', (v) => boardVertices(v))
}
