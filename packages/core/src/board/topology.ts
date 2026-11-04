/**
 * Board topologies (DECISIONS.md D22): hex, grid, graph, vector_tree.
 *
 * A Topology is built once from a `Board` definition and answers every
 * adjacency question a rule can ask, so packs never do coordinate math:
 *
 *   tile   — a cell / face  (hex, grid)
 *   edge   — a border between two tiles, or a link between two nodes
 *   vertex — a corner shared by tiles, or a graph node
 *
 * Ids are stable strings:
 *   hex/grid tile   "q,r" / "x,y"
 *   hex/grid edge   "<tile>|<tile>"           (the two tiles it separates; one may be off-board)
 *   hex/grid vertex "<tile>|<tile>|<tile>[|<tile>]" (the 3 hex / 4 grid tiles meeting there)
 *   graph/tree      author node ids; edges are `id` or `a-b`
 * Tile lists inside edge/vertex ids are sorted, so ids are canonical.
 * Edges and vertices on the rim are included when any adjacent tile exists.
 */

import type { Board, BoardLayout } from '../types/concepts.js'
import type { UndirectedEdge } from './graph.js'

export type SpaceKind = 'tile' | 'edge' | 'vertex'

type Coord = readonly [number, number]

const HEX_DIRS: readonly Coord[] = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]]
// Cyclic order, so consecutive directions are adjacent (shared corner).
const GRID_DIRS: readonly Coord[] = [[0, -1], [1, 0], [0, 1], [-1, 0]]

const key = (c: Coord): string => `${c[0]},${c[1]}`
const add = (a: Coord, b: Coord): Coord => [a[0] + b[0], a[1] + b[1]]
const sortedKeys = (cs: Coord[]): string[] => cs.map(key).sort(compareCoordKeys)

function compareCoordKeys(a: string, b: string): number {
  const [aq, ar] = a.split(',').map(Number) as [number, number]
  const [bq, br] = b.split(',').map(Number) as [number, number]
  return aq - bq || ar - br
}

export class Topology {
  readonly kind: Board['kind']
  readonly tiles: readonly string[]
  readonly edges: readonly string[]
  readonly vertices: readonly string[]

  private readonly tileNeighbors = new Map<string, string[]>()
  private readonly tileVertexMap = new Map<string, string[]>()
  private readonly tileEdgeMap = new Map<string, string[]>()
  private readonly edgeEnds = new Map<string, [string, string]>()
  private readonly edgeData = new Map<string, Record<string, unknown>>()
  private readonly edgeTileMap = new Map<string, string[]>()
  private readonly vertexTileMap = new Map<string, string[]>()
  private readonly vertexEdgeMap = new Map<string, string[]>()
  private readonly edgeNeighborMap = new Map<string, string[]>()
  private readonly vertexNeighborMap = new Map<string, string[]>()
  private readonly parents = new Map<string, string>()

  constructor(board: Board) {
    this.kind = board.kind
    const tiles: string[] = []
    const edges: string[] = []
    const vertices: string[] = []

    if (board.kind === 'hex' || board.kind === 'grid') {
      this.buildTessellation(board, tiles, edges, vertices)
    } else {
      this.buildGraph(board, edges, vertices)
    }
    this.tiles = tiles
    this.edges = edges
    this.vertices = vertices

    // Derived adjacency shared by every topology.
    for (const v of vertices) this.vertexNeighborMap.set(v, [])
    for (const [e, [a, b]] of this.edgeEnds) {
      pushOnce(this.vertexNeighborMap.get(a)!, b)
      pushOnce(this.vertexNeighborMap.get(b)!, a)
      for (const end of [a, b]) {
        const list = this.vertexEdgeMap.get(end) ?? []
        list.push(e)
        this.vertexEdgeMap.set(end, list)
      }
    }
    for (const v of vertices) if (!this.vertexEdgeMap.has(v)) this.vertexEdgeMap.set(v, [])
    for (const [e, [a, b]] of this.edgeEnds) {
      const near = new Set<string>()
      for (const end of [a, b]) for (const other of this.vertexEdgeMap.get(end) ?? []) if (other !== e) near.add(other)
      this.edgeNeighborMap.set(e, [...near])
    }
  }

  // --- membership -----------------------------------------------------------

  kindOf(id: string): SpaceKind | null {
    if (this.tileNeighbors.has(id)) return 'tile'
    if (this.vertexNeighborMap.has(id)) return 'vertex'
    if (this.edgeEnds.has(id)) return 'edge'
    return null
  }

  has(id: string): boolean {
    return this.kindOf(id) !== null
  }

  // --- queries --------------------------------------------------------------

  /** Same-kind neighbors: tile -> tiles, vertex -> vertices, edge -> edges. */
  neighbors(id: string): string[] {
    switch (this.require(id)) {
      case 'tile': return [...this.tileNeighbors.get(id)!]
      case 'vertex': return [...this.vertexNeighborMap.get(id)!]
      case 'edge': return [...this.edgeNeighborMap.get(id)!]
    }
  }

  /** Tiles touching a vertex or edge (a tile's own id for a tile; its neighbors via `neighbors`). */
  adjacentTiles(id: string): string[] {
    switch (this.require(id)) {
      case 'tile': return [id]
      case 'vertex': return [...(this.vertexTileMap.get(id) ?? [])]
      case 'edge': return [...(this.edgeTileMap.get(id) ?? [])]
    }
  }

  /** Vertices of a tile, endpoints of an edge, or neighbors of a vertex. */
  adjacentVertices(id: string): string[] {
    switch (this.require(id)) {
      case 'tile': return [...(this.tileVertexMap.get(id) ?? [])]
      case 'edge': return [...this.edgeEnds.get(id)!]
      case 'vertex': return [...this.vertexNeighborMap.get(id)!]
    }
  }

  /** Edges of a tile, edges meeting at a vertex, or edges sharing an endpoint with an edge. */
  adjacentEdges(id: string): string[] {
    switch (this.require(id)) {
      case 'tile': return [...(this.tileEdgeMap.get(id) ?? [])]
      case 'vertex': return [...this.vertexEdgeMap.get(id)!]
      case 'edge': return [...this.edgeNeighborMap.get(id)!]
    }
  }

  /** Endpoints of an edge. */
  edgeEndpoints(edge: string): [string, string] {
    const ends = this.edgeEnds.get(edge)
    if (!ends) throw new Error(`Unknown board edge "${edge}"`)
    return [ends[0], ends[1]]
  }

  /** Author data on a graph edge (`color`, `length`, ...); empty for edges declared without any. */
  edgeProps(edge: string): Record<string, unknown> {
    if (!this.edgeEnds.has(edge)) throw new Error(`Unknown board edge "${edge}"`)
    return { ...(this.edgeData.get(edge) ?? {}) }
  }

  /** Shortest hop count between two spaces of the same kind (BFS); -1 if unreachable. */
  distance(from: string, to: string): number {
    const kind = this.require(from)
    if (this.require(to) !== kind) throw new Error(`distance needs two spaces of the same kind ("${from}" is a ${kind}, "${to}" is a ${this.kindOf(to)})`)
    if (from === to) return 0
    const seen = new Set<string>([from])
    let frontier = [from]
    let hops = 0
    while (frontier.length > 0) {
      hops++
      const next: string[] = []
      for (const id of frontier) {
        for (const n of this.neighbors(id)) {
          if (n === to) return hops
          if (!seen.has(n)) {
            seen.add(n)
            next.push(n)
          }
        }
      }
      frontier = next
    }
    return -1
  }

  /**
   * Turn edge ids into vertex-to-vertex pairs, ready for `connected`,
   * `longestPath` and `adjacency` (roads on a hex edge graph, routes on a graph).
   */
  edgeGraph(edgeIds: readonly string[]): UndirectedEdge[] {
    return edgeIds.map((id) => {
      const [a, b] = this.edgeEndpoints(id)
      return { a, b }
    })
  }

  // --- vector_tree ----------------------------------------------------------

  parentOf(id: string): string | null {
    return this.parents.get(id) ?? null
  }

  childrenOf(id: string): string[] {
    const out: string[] = []
    for (const [child, parent] of this.parents) if (parent === id) out.push(child)
    return out
  }

  // --- construction ---------------------------------------------------------

  private require(id: string): SpaceKind {
    const kind = this.kindOf(id)
    if (!kind) throw new Error(`Unknown board space "${id}"`)
    return kind
  }

  private buildTessellation(board: Board, tiles: string[], edges: string[], vertices: string[]): void {
    const hex = board.kind === 'hex'
    const dirs = hex ? HEX_DIRS : GRID_DIRS
    const coords = layoutCoords(board.kind as 'hex' | 'grid', board.layout)
    const onBoard = new Set(coords.map(key))
    const neighborDirs: readonly Coord[] =
      !hex && board.connectivity === 8
        ? [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]]
        : dirs

    const corner = (t: Coord, i: number): string => {
      const d1 = dirs[i % dirs.length]!
      const d2 = dirs[(i + 1) % dirs.length]!
      const around: Coord[] = hex ? [t, add(t, d1), add(t, d2)] : [t, add(t, d1), add(t, d2), add(add(t, d1), d2)]
      return sortedKeys(around).join('|')
    }
    const edgeId = (t: Coord, i: number): string => sortedKeys([t, add(t, dirs[i]!)]).join('|')

    const vertexSeen = new Set<string>()
    const edgeSeen = new Set<string>()
    for (const t of coords) {
      const id = key(t)
      tiles.push(id)
      this.tileNeighbors.set(id, neighborDirs.map((d) => add(t, d)).map(key).filter((k) => onBoard.has(k)))
      const tv: string[] = []
      const te: string[] = []
      for (let i = 0; i < dirs.length; i++) {
        const v = corner(t, i)
        tv.push(v)
        if (!vertexSeen.has(v)) {
          vertexSeen.add(v)
          vertices.push(v)
          this.vertexTileMap.set(v, v.split('|').filter((k) => onBoard.has(k)))
        }
        const e = edgeId(t, i)
        te.push(e)
        if (!edgeSeen.has(e)) {
          edgeSeen.add(e)
          edges.push(e)
          this.edgeEnds.set(e, [corner(t, i - 1 + dirs.length), corner(t, i)])
          this.edgeTileMap.set(e, e.split('|').filter((k) => onBoard.has(k)))
        }
      }
      this.tileVertexMap.set(id, tv)
      this.tileEdgeMap.set(id, te)
    }
  }

  private buildGraph(board: Board, edges: string[], vertices: string[]): void {
    const nodeIds = new Set<string>()
    for (const n of board.nodes ?? []) {
      if (nodeIds.has(n.id)) throw new Error(`Duplicate board node "${n.id}"`)
      nodeIds.add(n.id)
      vertices.push(n.id)
      if (n.parent !== undefined) this.parents.set(n.id, n.parent)
    }
    const declared = nodeIds.size > 0
    const ensure = (id: string): void => {
      if (nodeIds.has(id)) return
      if (declared) throw new Error(`Board edge references unknown node "${id}"`)
      nodeIds.add(id)
      vertices.push(id)
    }

    const links: Array<{ id?: string; a: string; b: string; props?: Record<string, unknown> }> = [...(board.edges ?? [])]
    for (const [child, parent] of this.parents) {
      if (!nodeIds.has(parent)) throw new Error(`Board node "${child}" has unknown parent "${parent}"`)
      links.push({ a: parent, b: child })
    }
    for (const link of links) {
      ensure(link.a)
      ensure(link.b)
      let id = link.id ?? `${link.a}-${link.b}`
      for (let n = 2; this.edgeEnds.has(id); n++) id = `${link.id ?? `${link.a}-${link.b}`}#${n}`
      edges.push(id)
      this.edgeEnds.set(id, [link.a, link.b])
      if (link.props) this.edgeData.set(id, link.props)
    }
  }
}

function pushOnce(list: string[], v: string): void {
  if (!list.includes(v)) list.push(v)
}

function layoutCoords(kind: 'hex' | 'grid', layout: BoardLayout | undefined): Coord[] {
  if (!layout) throw new Error(`${kind} board needs a layout`)
  const out: Coord[] = []
  if (layout.shape === 'radius') {
    if (kind !== 'hex') throw new Error('radius(n) layout is for hex boards')
    const n = layout.radius
    for (let r = -n; r <= n; r++) {
      for (let q = Math.max(-n, -n - r); q <= Math.min(n, n - r); q++) out.push([q, r])
    }
    return out
  }
  for (let y = 0; y < layout.height; y++) {
    // Hex rects use odd-r offset rows expressed in axial coordinates.
    const shift = kind === 'hex' ? -Math.floor(y / 2) : 0
    for (let x = 0; x < layout.width; x++) out.push([x + shift, y])
  }
  return out
}

const cache = new WeakMap<Board, Topology>()

/** Build (and cache) the topology of a board definition. */
export function topologyOf(board: Board): Topology {
  let t = cache.get(board)
  if (!t) {
    t = new Topology(board)
    cache.set(board, t)
  }
  return t
}
