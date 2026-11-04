/**
 * Parse the optional `board:` section of game.yaml into a `Board` (D22).
 *
 *   board: { type: hex, layout: radius(2) }        # 19 tiles
 *   board: { type: grid, width: 8, height: 8 }     # or size: [8, 8] / layout: rect(8, 8)
 *   board: { type: graph, nodes: [...], edges: [[a, b], { id, a, b }] }
 *   board: { type: vector_tree, nodes: [{ id, parent, x, y }] }
 *
 * Omitting `board` (or `board: none`) means the game has no board; nothing is
 * created. Unrecognised keys (tile terrain tables, harbor data) are kept
 * verbatim under `data` for packs to read.
 */

import type { Board, BoardEdge, BoardKind, BoardLayout, BoardNode } from '../types/concepts.js'
import type { LoadDiagnostic } from '../types/diagnostics.js'
import { Topology } from './topology.js'

const KINDS: BoardKind[] = ['hex', 'grid', 'graph', 'vector_tree']
const KNOWN = new Set(['type', 'kind', 'layout', 'radius', 'width', 'height', 'size', 'connectivity', 'nodes', 'edges'])

export function parseBoardSection(
  raw: unknown,
  file: string,
  diagnostics: LoadDiagnostic[],
): Board | undefined {
  if (raw === undefined || raw === null || raw === false || raw === 'none') return undefined
  const fail = (message: string): undefined => {
    diagnostics.push({ severity: 'error', file, message: `board: ${message}` })
    return undefined
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) return fail('must be a mapping (or omitted for no board)')
  const o = raw as Record<string, unknown>

  const kindRaw = o['type'] ?? o['kind']
  if (kindRaw === 'none') return undefined
  if (typeof kindRaw !== 'string' || !(KINDS as string[]).includes(kindRaw)) {
    return fail(`type must be one of ${KINDS.join(', ')} (got ${JSON.stringify(kindRaw)})`)
  }
  const kind = kindRaw as BoardKind
  const board: Board = { kind }

  try {
    if (kind === 'hex' || kind === 'grid') {
      board.layout = parseLayout(o, kind)
      if (kind === 'grid' && o['connectivity'] !== undefined) {
        if (o['connectivity'] !== 4 && o['connectivity'] !== 8) throw new Error('connectivity must be 4 or 8')
        board.connectivity = o['connectivity']
      }
    } else {
      const nodes = parseNodes(o['nodes'], kind)
      const edges = parseEdges(o['edges'])
      if (nodes.length === 0 && edges.length === 0) throw new Error(`${kind} board needs nodes or edges`)
      if (nodes.length > 0) board.nodes = nodes
      if (edges.length > 0) board.edges = edges
    }
    const data: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(o)) if (!KNOWN.has(k)) data[k] = v
    if (Object.keys(data).length > 0) board.data = data
    new Topology(board) // validate references (unknown nodes, bad parents)
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err))
  }
  return board
}

function parseLayout(o: Record<string, unknown>, kind: 'hex' | 'grid'): BoardLayout {
  const layout = o['layout']
  if (typeof layout === 'string') {
    const m = /^\s*(radius|rect|grid)\s*\(\s*(\d+)\s*(?:,\s*(\d+)\s*)?\)\s*$/.exec(layout)
    if (!m) throw new Error(`unrecognised layout "${layout}" (expected radius(n) or rect(w, h))`)
    if (m[1] === 'radius') {
      if (m[3] !== undefined) throw new Error('radius(n) takes one number')
      return checked(kind, { shape: 'radius', radius: Number(m[2]) })
    }
    if (m[3] === undefined) throw new Error(`${m[1]}(w, h) takes two numbers`)
    return checked(kind, { shape: 'rect', width: Number(m[2]), height: Number(m[3]) })
  }
  if (layout !== undefined) throw new Error('layout must be a string such as radius(2)')
  if (typeof o['radius'] === 'number') return checked(kind, { shape: 'radius', radius: o['radius'] })
  const size = o['size']
  if (Array.isArray(size) && size.length === 2 && size.every((n) => typeof n === 'number')) {
    return checked(kind, { shape: 'rect', width: size[0] as number, height: size[1] as number })
  }
  if (typeof o['width'] === 'number' && typeof o['height'] === 'number') {
    return checked(kind, { shape: 'rect', width: o['width'], height: o['height'] })
  }
  throw new Error(
    kind === 'hex' ? 'hex board needs layout: radius(n) or rect(w, h)' : 'grid board needs width and height (or size: [w, h])',
  )
}

function checked(kind: 'hex' | 'grid', layout: BoardLayout): BoardLayout {
  if (layout.shape === 'radius') {
    if (kind !== 'hex') throw new Error('radius layouts are for hex boards; use width/height for a grid')
    if (!Number.isInteger(layout.radius) || layout.radius < 0) throw new Error('radius must be a non-negative integer')
  } else if (
    !Number.isInteger(layout.width) || !Number.isInteger(layout.height) || layout.width < 1 || layout.height < 1
  ) {
    throw new Error('width and height must be positive integers')
  }
  return layout
}

function parseNodes(raw: unknown, kind: BoardKind): BoardNode[] {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) throw new Error('nodes must be a list')
  return raw.map((item, i) => {
    if (typeof item === 'string') return { id: item }
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error(`nodes[${i}] must be an id or a mapping`)
    const { id, parent, x, y, ...rest } = item as Record<string, unknown>
    if (typeof id !== 'string' && typeof id !== 'number') throw new Error(`nodes[${i}] needs an id`)
    const node: BoardNode = { id: String(id) }
    if (kind === 'vector_tree') {
      if (parent !== undefined) node.parent = String(parent)
      if (typeof x === 'number') node.x = x
      if (typeof y === 'number') node.y = y
    } else {
      if (parent !== undefined) rest['parent'] = parent
      if (x !== undefined) rest['x'] = x
      if (y !== undefined) rest['y'] = y
    }
    if (Object.keys(rest).length > 0) node.props = rest
    return node
  })
}

function parseEdges(raw: unknown): BoardEdge[] {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) throw new Error('edges must be a list')
  return raw.map((item, i) => {
    if (Array.isArray(item)) {
      if (item.length < 2) throw new Error(`edges[${i}] needs two endpoints`)
      return { a: String(item[0]), b: String(item[1]) }
    }
    if (!item || typeof item !== 'object') throw new Error(`edges[${i}] must be [a, b] or a mapping`)
    const { id, a, b, from, to, ...rest } = item as Record<string, unknown>
    const ea = a ?? from
    const eb = b ?? to
    if (ea === undefined || eb === undefined) throw new Error(`edges[${i}] needs a/b (or from/to)`)
    const edge: BoardEdge = { a: String(ea), b: String(eb) }
    if (id !== undefined) edge.id = String(id)
    if (Object.keys(rest).length > 0) edge.props = rest
    return edge
  })
}
