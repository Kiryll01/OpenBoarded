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
 */

import type { UndirectedEdge } from './graph.js'
import { topologyOf, type Topology } from './topology.js'
import { definePrimitive, getPrimitive, type PrimitiveContext } from '../primitives/registry.js'
import { asString, isEntity } from '../primitives/values.js'

const LIST_ANY = { kind: 'list' as const, of: { kind: 'any' as const } }

/** The game's board topology; throws a clear error for board-less games. */
export function boardTopology(ctx: PrimitiveContext): Topology {
  const board = ctx.definition.board
  if (!board) throw new Error('This game has no board (add a `board:` section to game.yaml)')
  return topologyOf(board)
}

/** A space id from a string or an entity standing on a space. */
export function asSpaceId(value: unknown): string {
  if (isEntity(value)) return value.space
  return asString(value)
}

/** Normalize edge lists: `{a,b}`, `{from,to}`, `[a,b]`, or board edge ids / entities on edges. */
export function asEdges(items: unknown[], ctx?: PrimitiveContext): UndirectedEdge[] {
  return items.map((item, i) => {
    if (Array.isArray(item) && item.length >= 2) {
      return { a: asString(item[0]), b: asString(item[1]) }
    }
    if (item !== null && typeof item === 'object' && !isEntity(item)) {
      const o = item as Record<string, unknown>
      if (o['a'] !== undefined && o['b'] !== undefined) {
        return { a: asString(o['a']), b: asString(o['b']) }
      }
      if (o['from'] !== undefined && o['to'] !== undefined) {
        return { a: asString(o['from']), b: asString(o['to']) }
      }
    }
    if ((typeof item === 'string' || isEntity(item)) && ctx?.definition.board) {
      const topology = boardTopology(ctx)
      const id = asSpaceId(item)
      if (topology.kindOf(id) === 'edge') return topology.edgeGraph([id])[0]!
      throw new Error(`"${id}" is not an edge on this board (index ${i})`)
    }
    throw new Error(`Expected edge {a,b} or {from,to} or a board edge id at index ${i}`)
  })
}

export function registerBoardPrimitives(): void {
  if (getPrimitive('neighbors')) return
  const spaceQuery = (name: string, pick: (t: Topology, id: string) => string[]): void => {
    definePrimitive({
      name,
      params: { space: { type: { kind: 'any' } } },
      returns: LIST_ANY,
      run(ctx, args) {
        return pick(boardTopology(ctx), asSpaceId(args['space']))
      },
    })
  }
  spaceQuery('neighbors', (t, id) => t.neighbors(id))
  spaceQuery('adjacentTiles', (t, id) => t.adjacentTiles(id))
  spaceQuery('adjacentVertices', (t, id) => t.adjacentVertices(id))
  spaceQuery('adjacentEdges', (t, id) => t.adjacentEdges(id))

  definePrimitive({
    name: 'distance',
    params: { from: { type: { kind: 'any' } }, to: { type: { kind: 'any' } } },
    returns: { kind: 'number' },
    run(ctx, args) {
      return boardTopology(ctx).distance(asSpaceId(args['from']), asSpaceId(args['to']))
    },
  })

  definePrimitive({
    name: 'edgeEnds',
    params: { edge: { type: { kind: 'any' } } },
    returns: LIST_ANY,
    run(ctx, args) {
      return boardTopology(ctx).edgeEndpoints(asSpaceId(args['edge']))
    },
  })

  definePrimitive({
    name: 'edgeProp',
    params: { edge: { type: { kind: 'any' } }, key: { type: { kind: 'string' } } },
    returns: { kind: 'any' },
    run(ctx, args) {
      const value = boardTopology(ctx).edgeProps(asSpaceId(args['edge']))[asString(args['key'])]
      return value ?? null
    },
  })

  const listing = (name: string, pick: (t: Topology) => readonly string[]): void => {
    definePrimitive({
      name,
      params: {},
      returns: LIST_ANY,
      run(ctx) {
        return [...pick(boardTopology(ctx))]
      },
    })
  }
  listing('boardTiles', (t) => t.tiles)
  listing('boardEdges', (t) => t.edges)
  listing('boardVertices', (t) => t.vertices)
}
