/**
 * Undirected graph helpers for route / map games (Ticket to Ride-like, Catan roads).
 */

export interface UndirectedEdge {
  a: string
  b: string
}

export function connected(edges: readonly UndirectedEdge[], start: string, end: string): boolean {
  if (start === end) return true
  const adj = adjacency(edges)
  const seen = new Set<string>([start])
  const queue = [start]
  while (queue.length > 0) {
    const node = queue.shift()!
    if (node === end) return true
    for (const next of adj.get(node) ?? []) {
      if (!seen.has(next)) {
        seen.add(next)
        queue.push(next)
      }
    }
  }
  return false
}

export function adjacency(edges: readonly UndirectedEdge[]): Map<string, string[]> {
  const adj = new Map<string, string[]>()
  const add = (from: string, to: string): void => {
    const list = adj.get(from) ?? []
    list.push(to)
    adj.set(from, list)
  }
  for (const edge of edges) {
    add(edge.a, edge.b)
    add(edge.b, edge.a)
  }
  return adj
}

/**
 * Longest trail length in number of edges, for a player's network.
 * `blocked` nodes (e.g. opponent pieces on a vertex) may end a path but are
 * never passed through.
 */
const longestMemo = new Map<string, number>()

export function longestPath(
  edges: readonly UndirectedEdge[],
  options: { blocked?: Iterable<string> } = {},
): number {
  if (edges.length === 0) return 0
  // Pure function of its inputs; rules ask the same question many times a turn.
  const blockedList = [...new Set(options.blocked ?? [])].sort()
  const memoKey = `${edges.map((e) => (e.a < e.b ? `${e.a}|${e.b}` : `${e.b}|${e.a}`)).sort().join(';')}#${blockedList.join(';')}`
  const known = longestMemo.get(memoKey)
  if (known !== undefined) return known
  const result = longestPathUncached(edges, blockedList)
  if (longestMemo.size > 500) longestMemo.clear()
  longestMemo.set(memoKey, result)
  return result
}

function longestPathUncached(edges: readonly UndirectedEdge[], blockedList: string[]): number {
  const adj = adjacency(edges)
  const blocked = new Set(blockedList)
  let best = 0
  const walk = (node: string, used: Set<string>): void => {
    const hops = used.size
    if (hops > best) best = hops
    if (hops > 0 && blocked.has(node)) return
    for (const next of adj.get(node) ?? []) {
      const key = node < next ? `${node}|${next}` : `${next}|${node}`
      if (used.has(key)) continue
      used.add(key)
      walk(next, used)
      used.delete(key)
    }
  }
  for (const node of adj.keys()) walk(node, new Set())
  return best
}
