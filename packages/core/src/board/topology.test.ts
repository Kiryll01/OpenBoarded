import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createSandbox } from '../engine.js'
import { loadGameYamlText } from '../loader.js'
import { checkEffect } from '../checker/index.js'
import { parseExpression } from '../parser/index.js'
import type { Board } from '../types/concepts.js'
import { longestPath } from './graph.js'
import { Topology } from './topology.js'
import '../primitives/builtins.js'

const hex2: Board = { kind: 'hex', layout: { shape: 'radius', radius: 2 } }

function hexTopology(): Topology {
  return new Topology(hex2)
}

function loadBoard(yaml: string): Board | undefined {
  return loadGameYamlText(`game: T\nplayers: { min: 1, max: 2 }\n${yaml}`).definition.board
}

test('hex radius(2) has 19 tiles, 72 edges, 54 vertices', () => {
  const t = hexTopology()
  assert.equal(t.tiles.length, 19)
  assert.equal(t.edges.length, 72)
  assert.equal(t.vertices.length, 54)
  assert.equal(new Topology({ kind: 'hex', layout: { shape: 'radius', radius: 1 } }).tiles.length, 7)
})

test('hex tile neighbors: center 6, edge 4, corner 3', () => {
  const t = hexTopology()
  assert.equal(t.neighbors('0,0').length, 6)
  assert.equal(t.neighbors('2,-1').length, 4) // rim, between corners
  assert.equal(t.neighbors('2,0').length, 3) // corner tile
  assert.equal(t.neighbors('1,0').length, 6) // inner ring
  // symmetric
  for (const a of t.tiles) for (const b of t.neighbors(a)) assert.ok(t.neighbors(b).includes(a))
  // neighbor tile counts overall: 1 center(6) + 6 inner(6) + 6 corners(3) + 6 rim(4)
  const counts = new Map<number, number>()
  for (const id of t.tiles) counts.set(t.neighbors(id).length, (counts.get(t.neighbors(id).length) ?? 0) + 1)
  assert.deepEqual([...counts].sort(), [[3, 6], [4, 6], [6, 7]])
  assert.equal(t.distance('0,0', '2,0'), 2)
  assert.equal(t.distance('2,0', '-2,0'), 4)
})

test('hex vertices and edges are addressable and mutually consistent', () => {
  const t = hexTopology()
  assert.equal(t.adjacentVertices('0,0').length, 6)
  assert.equal(t.adjacentEdges('0,0').length, 6)
  for (const v of t.vertices) {
    const tiles = t.adjacentTiles(v)
    assert.ok(tiles.length >= 1 && tiles.length <= 3, v)
    const edges = t.adjacentEdges(v)
    assert.ok(edges.length === 2 || edges.length === 3, `${v} has ${edges.length} edges`)
    assert.equal(t.neighbors(v).length, edges.length)
  }
  for (const e of t.edges) {
    const [a, b] = t.edgeEndpoints(e)
    assert.notEqual(a, b)
    assert.ok(t.adjacentTiles(e).length >= 1 && t.adjacentTiles(e).length <= 2)
    // an edge's endpoints are each corners of every tile it touches
    for (const tile of t.adjacentTiles(e)) {
      assert.ok(t.adjacentVertices(tile).includes(a) && t.adjacentVertices(tile).includes(b), e)
    }
  }
  // interior vertex shared by three tiles
  const interior = t.adjacentVertices('0,0')[0]!
  assert.equal(t.adjacentTiles(interior).length, 3)
  assert.equal(t.adjacentEdges(interior).length, 3)
  // 42 edges between two tiles, 30 on the rim
  assert.equal(t.edges.filter((e) => t.adjacentTiles(e).length === 2).length, 42)
  assert.equal(t.edges.filter((e) => t.adjacentTiles(e).length === 1).length, 30)
  assert.equal(t.kindOf('0,0'), 'tile')
  assert.equal(t.kindOf(interior), 'vertex')
  assert.equal(t.kindOf(t.edges[0]!), 'edge')
  assert.equal(t.kindOf('nope'), null)
  assert.throws(() => t.neighbors('nope'), /Unknown board space/)
})

test('longestPath works on a hex edge graph', () => {
  const t = hexTopology()
  const ring = t.adjacentEdges('0,0')
  assert.equal(longestPath(t.edgeGraph(ring)), 6)
  // ring plus a spur edge leaving one corner
  const corner = t.adjacentVertices('0,0')[0]!
  const spur = t.adjacentEdges(corner).find((e) => !ring.includes(e))!
  assert.equal(longestPath(t.edgeGraph([...ring, spur])), 7)
  // a straight chain of 3 edges
  const e1 = ring[0]!
  const e2 = t.adjacentEdges(e1).find((e) => ring.includes(e))!
  assert.equal(longestPath(t.edgeGraph([e1, e2])), 2)
  // an opponent piece on the vertex joining two roads cuts the path
  const shared = t.edgeEndpoints(e1).find((v) => t.edgeEndpoints(e2).includes(v))!
  assert.equal(longestPath(t.edgeGraph([e1, e2]), { blocked: [shared] }), 1)
})

test('hex rect layout', () => {
  const t = new Topology({ kind: 'hex', layout: { shape: 'rect', width: 3, height: 3 } })
  assert.equal(t.tiles.length, 9)
  assert.equal(Math.max(...t.tiles.map((id) => t.neighbors(id).length)), 6)
})

test('grid: 3x3 neighbors, edges, vertices', () => {
  const g = new Topology({ kind: 'grid', layout: { shape: 'rect', width: 3, height: 3 } })
  assert.equal(g.tiles.length, 9)
  assert.equal(g.edges.length, 24)
  assert.equal(g.vertices.length, 16)
  assert.equal(g.neighbors('1,1').length, 4)
  assert.equal(g.neighbors('0,0').length, 2)
  assert.equal(g.neighbors('1,0').length, 3)
  assert.equal(g.adjacentVertices('1,1').length, 4)
  const center = g.adjacentVertices('1,1')[0]!
  assert.equal(g.adjacentTiles(center).length, 4)
  assert.equal(g.distance('0,0', '2,2'), 4)
  const king = new Topology({ kind: 'grid', layout: { shape: 'rect', width: 3, height: 3 }, connectivity: 8 })
  assert.equal(king.neighbors('1,1').length, 8)
  assert.equal(king.neighbors('0,0').length, 3)
  assert.equal(king.distance('0,0', '2,2'), 2)
})

test('graph: nodes, edges, neighbors, distance', () => {
  const g = new Topology({
    kind: 'graph',
    nodes: [{ id: 'A' }, { id: 'B' }, { id: 'C' }, { id: 'D' }],
    edges: [{ a: 'A', b: 'B' }, { a: 'B', b: 'C', id: 'bc' }, { a: 'B', b: 'C', id: 'bc' }],
  })
  assert.deepEqual(g.tiles, [])
  assert.deepEqual(g.neighbors('B').sort(), ['A', 'C'])
  assert.deepEqual(g.neighbors('D'), [])
  assert.equal(g.distance('A', 'C'), 2)
  assert.equal(g.distance('A', 'D'), -1)
  assert.equal(g.edges.length, 3) // parallel routes keep distinct ids
  assert.deepEqual(g.edgeEndpoints('bc'), ['B', 'C'])
  assert.deepEqual(g.adjacentEdges('B').sort(), ['A-B', 'bc', 'bc#2'].sort())
  assert.throws(
    () => new Topology({ kind: 'graph', nodes: [{ id: 'A' }], edges: [{ a: 'A', b: 'Z' }] }),
    /unknown node "Z"/,
  )
})

test('vector_tree: parent links form edges', () => {
  const t = new Topology({
    kind: 'vector_tree',
    nodes: [{ id: 'root', x: 0, y: 0 }, { id: 'l', parent: 'root' }, { id: 'r', parent: 'root' }, { id: 'll', parent: 'l' }],
  })
  assert.equal(t.parentOf('ll'), 'l')
  assert.equal(t.parentOf('root'), null)
  assert.deepEqual(t.childrenOf('root').sort(), ['l', 'r'])
  assert.deepEqual(t.neighbors('l').sort(), ['ll', 'root'])
  assert.equal(t.distance('ll', 'r'), 3)
})

test('loader: hex board from game.yaml (settlers-like shape)', () => {
  const board = loadBoard(`
board:
  type: hex
  layout: radius(2)
  tiles:
    terrain: shuffle([hills*3, desert])
  produces: { hills: brick }
`)
  assert.equal(board?.kind, 'hex')
  assert.deepEqual(board?.layout, { shape: 'radius', radius: 2 })
  assert.ok(board?.data && 'tiles' in board.data && 'produces' in board.data)
  assert.equal(new Topology(board!).tiles.length, 19)
})

test('loader: grid board forms', () => {
  assert.deepEqual(loadBoard('board: { type: grid, width: 3, height: 4 }')?.layout, { shape: 'rect', width: 3, height: 4 })
  assert.deepEqual(loadBoard('board: { type: grid, size: [8, 8] }')?.layout, { shape: 'rect', width: 8, height: 8 })
  assert.deepEqual(loadBoard('board: { type: grid, layout: "rect(5, 5)", connectivity: 8 }')?.connectivity, 8)
})

test('loader: graph board with array edges and object edges', () => {
  const board = loadBoard(`
board:
  type: graph
  nodes:
    - { id: lab, color: blue }
    - harbor
    - market
  edges:
    - [lab, harbor]
    - { id: hm, a: harbor, b: market, length: 2 }
`)
  const t = new Topology(board!)
  assert.deepEqual(t.neighbors('harbor').sort(), ['lab', 'market'])
  assert.equal(board?.nodes?.[0]?.props?.['color'], 'blue')
  assert.equal(board?.edges?.[1]?.props?.['length'], 2)
  // nodes derived from edges when omitted
  assert.deepEqual(new Topology(loadBoard('board: { type: graph, edges: [[a, b], [b, c]] }')!).vertices, ['a', 'b', 'c'])
})

test('loader: no board at all, board: none, and card games load with no dummy grid', () => {
  assert.equal(loadBoard(''), undefined)
  assert.equal(loadBoard('board: none'), undefined)
  const result = loadGameYamlText(`
game: Court
players: { min: 3, max: 5 }
spaces:
  hand: { per: player, visibility: owner }
`)
  assert.equal(result.definition.board, undefined)
  assert.equal('board' in result.definition, false)
})

test('loader: malformed boards are load errors', () => {
  const bad = (yaml: string, pattern: RegExp): void => {
    assert.throws(() => loadBoard(yaml), (err: unknown) => {
      const errors = (err as { errors?: Array<{ message: string }> }).errors ?? []
      return errors.some((e) => pattern.test(e.message))
    }, yaml)
  }
  bad('board: { type: octagon }', /type must be one of/)
  bad('board: { type: hex }', /needs layout/)
  bad('board: { type: hex, layout: blob(2) }', /unrecognised layout/)
  bad('board: { type: grid, width: 0, height: 3 }', /positive integers/)
  bad('board: { type: grid, layout: radius(2) }', /hex boards/)
  bad('board: { type: graph, nodes: [a], edges: [[a, z]] }', /unknown node "z"/)
  bad('board: { type: graph }', /needs nodes or edges/)
})

test('YAML expressions query the board; no pack math', () => {
  const engine = createSandbox({
    id: 'hex',
    name: 'Hex',
    seed: 'h',
    players: [{ id: 'p1', name: 'Ada' }],
    board: hex2,
  })
  const run = (src: string) => engine.runEffect(src, 'p1').value
  for (const src of ['neighbors("0,0")', 'adjacentTiles(v)', 'distance("0,0", "2,0")', 'boardTiles()', 'longestPath(roads, blocked_by: opp)']) {
    assert.deepEqual(checkEffect(parseExpression(src)), [], src)
  }
  assert.equal((run('neighbors("0,0")') as string[]).length, 6)
  assert.equal((run('neighbors("2,0")') as string[]).length, 3)
  assert.equal((run('neighbors("2,-1")') as string[]).length, 4)
  assert.equal((run('boardTiles()') as string[]).length, 19)
  assert.equal((run('boardVertices()') as string[]).length, 54)
  assert.equal(run('distance("0,0", "-2,2")'), 2)

  const t = new Topology(hex2)
  const vertex = t.adjacentVertices('0,0')[0]!
  engine.setBinding('v', vertex)
  assert.equal((run('adjacentTiles(v)') as string[]).length, 3)
  assert.equal((run('adjacentEdges(v)') as string[]).length, 3)
  assert.equal((run('neighbors(v)') as string[]).length, 3)

  // roads live on edges; longestPath takes edge ids directly.
  const ring = t.adjacentEdges('0,0')
  engine.setBinding('roads', ring)
  assert.equal(run('longestPath(roads)'), 6)
  engine.setBinding('opp', [t.adjacentVertices('0,0')[2]!])
  const second = t.adjacentEdges(ring[0]!).find((e) => ring.includes(e))!
  const joint = t.edgeEndpoints(ring[0]!).find((v) => t.edgeEndpoints(second).includes(v))!
  engine.setBinding('pair', [ring[0]!, second])
  engine.setBinding('opp', [joint])
  assert.equal(run('longestPath(pair)'), 2)
  assert.equal(run('longestPath(pair, blocked_by: opp)'), 1)
  const [a, b] = t.edgeEndpoints(ring[0]!)
  assert.equal(run(`connected("${a}", "${b}", using: roads)`), true)
  assert.deepEqual(run(`edgeEnds("${ring[0]}")`), [a, b])
})

test('board primitives on a board-less game fail clearly; other helpers still work', () => {
  const engine = createSandbox({ id: 'nb', name: 'NB', seed: 'x', players: [{ id: 'p1', name: 'Ada' }] })
  assert.throws(() => engine.runEffect('neighbors("0,0")', 'p1'), /no board/)
  engine.setBinding('routes', [{ a: 'A', b: 'B' }])
  assert.equal(engine.runEffect('longestPath(routes)', 'p1').value, 1)
})
