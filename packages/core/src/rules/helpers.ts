/**
 * Typed rule helpers (BOO-184) — the TypeScript counterpart of the built-in
 * query primitives. This is public authoring API: the same functions power
 * the YAML primitives (which are thin wrappers over this file) and are what
 * `defineRule` functions compose.
 *
 * Every helper is pure: it takes a {@link RuleView} (read-only state,
 * definition, actor) and returns plain data. No events, no decisions, no RNG.
 *
 *   boardEdges(view) / boardVertices(view) / boardTiles(view)
 *   neighbors / adjacentTiles / adjacentVertices / adjacentEdges(view, x)
 *   boardDistance(view, a, b) · edgeEnds(view, e) · edgeProp(view, e, key)
 *   zone(view, hand [, key]) · zones(view, hand) · contents(view, space)
 *   entities / entitiesAt / occupied / ownerAt / spaceOf / ownedBy / where
 *   propOf / typeProp / templates · players(view) · ruleValue · round
 *   canPay(view, { n, from, matching, wilds?, only? })
 */

import type { Entity, RuleValue } from '../types/concepts.js'
import type { EntityTemplate, Player } from '../types/state.js'
import type { UndirectedEdge } from '../board/graph.js'
import { topologyOf, type Topology } from '../board/topology.js'
import { zoneId } from '../spaces.js'
import { asEntityId, asString, isEntity, isTruthy, valueOf } from '../primitives/values.js'
import type { RuleView } from './context.js'

// ---------------------------------------------------------------------------
// Board topology
// ---------------------------------------------------------------------------

/** The game's board topology; throws a clear error for board-less games. */
export function boardTopology(view: RuleView): Topology {
  const board = view.definition.board
  if (!board) throw new Error('This game has no board (add a `board:` section to game.yaml)')
  return topologyOf(board)
}

/** A space id from a string or an entity standing on a space. */
export function asSpaceId(value: unknown): string {
  if (isEntity(value)) return value.space
  return asString(value)
}

/** Normalize edge lists: `{a,b}`, `{from,to}`, `[a,b]`, or board edge ids / entities on edges. */
export function asEdges(items: unknown[], view?: RuleView): UndirectedEdge[] {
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
    if ((typeof item === 'string' || isEntity(item)) && view?.definition.board) {
      const topology = boardTopology(view)
      const id = asSpaceId(item)
      if (topology.kindOf(id) === 'edge') return topology.edgeGraph([id])[0]!
      throw new Error(`"${id}" is not an edge on this board (index ${i})`)
    }
    throw new Error(`Expected edge {a,b} or {from,to} or a board edge id at index ${i}`)
  })
}

/** Every board tile id. */
export function boardTiles(view: RuleView): string[] {
  return [...boardTopology(view).tiles]
}

/** Every board edge id. */
export function boardEdges(view: RuleView): string[] {
  return [...boardTopology(view).edges]
}

/** Every board vertex id. */
export function boardVertices(view: RuleView): string[] {
  return [...boardTopology(view).vertices]
}

/** Same-kind neighbors of a space (tile→tiles, vertex→vertices, edge→edges). */
export function neighbors(view: RuleView, space: string | Entity): string[] {
  return boardTopology(view).neighbors(asSpaceId(space))
}

/** Tiles touching a vertex or edge (a tile's own id for a tile). */
export function adjacentTiles(view: RuleView, space: string | Entity): string[] {
  return boardTopology(view).adjacentTiles(asSpaceId(space))
}

/** Corners of a tile, endpoints of an edge, neighbors of a vertex. */
export function adjacentVertices(view: RuleView, space: string | Entity): string[] {
  return boardTopology(view).adjacentVertices(asSpaceId(space))
}

/** Edges of a tile, edges meeting at a vertex, edges sharing an endpoint. */
export function adjacentEdges(view: RuleView, space: string | Entity): string[] {
  return boardTopology(view).adjacentEdges(asSpaceId(space))
}

/** Hop count between two spaces of the same kind; -1 if unreachable. */
export function boardDistance(view: RuleView, from: string | Entity, to: string | Entity): number {
  return boardTopology(view).distance(asSpaceId(from), asSpaceId(to))
}

/** The two vertices an edge joins. */
export function edgeEnds(view: RuleView, edge: string | Entity): [string, string] {
  return boardTopology(view).edgeEndpoints(asSpaceId(edge))
}

/** Author data on a graph edge (`color`, `length`, ...); null when absent. */
export function edgeProp(view: RuleView, edge: string | Entity, key: string): unknown {
  return boardTopology(view).edgeProps(asSpaceId(edge))[key] ?? null
}

// ---------------------------------------------------------------------------
// Spaces and entities
// ---------------------------------------------------------------------------

/** Does an entity match a selector: its type name or one of its tags? */
export function matchesSelector(
  entity: { type: string; tags: readonly string[] },
  selector: string | undefined,
): boolean {
  return selector === undefined || entity.type === selector || entity.tags.includes(selector)
}

/** The entities standing on a space, optionally filtered by type/tag. */
export function entitiesAtSpace(view: RuleView, space: string, selector?: string): Entity[] {
  const ids = view.state.spaces.get(space)?.entities ?? []
  const out: Entity[] = []
  for (const id of ids) {
    const entity = view.state.entities.get(id)
    if (entity && matchesSelector(entity, selector)) out.push(entity)
  }
  return out
}

/** A space id from a string or an entity (an entity stands for the space it is on). */
function spaceArg(value: unknown): string {
  if (value !== null && typeof value === 'object' && 'space' in value) return (value as Entity).space
  return asString(value)
}

/**
 * Runtime id of a space instance. `zone(view, 'hand')` is the actor's seat
 * copy (`hand:ada`); pass `key` for another seat or a keyed pile
 * (`zone(view, 'supply', card.id)`).
 */
export function zone(view: RuleView, name: string, key?: string): string {
  return zoneId(name, key ?? view.actor)
}

/** Every active seat copy of a per-player space (or filtered by seat status). */
export function zones(view: RuleView, name: string, status?: string): string[] {
  return seatsWithStatus(view, parseSeatStatus(status)).map((p) => zoneId(name, p.id))
}

/** The entities in a space, top of a deck first. */
export function contents(view: RuleView, space: string | Entity): Entity[] {
  return entitiesAtSpace(view, asString(space))
}

/** True when nothing is in the space. */
export function isEmpty(view: RuleView, space: string | Entity): boolean {
  return (view.state.spaces.get(asString(space))?.entities.length ?? 0) === 0
}

/** Every entity whose type or tag is `selector` (all entities when omitted). */
export function entities(view: RuleView, selector?: string): Entity[] {
  return [...view.state.entities.values()].filter((e) => matchesSelector(e, selector))
}

/** Entities standing on a space (board tile / edge / vertex, deck, ...). */
export function entitiesAt(view: RuleView, space: string | Entity, selector?: string): Entity[] {
  return entitiesAtSpace(view, spaceArg(space), selector)
}

/** True when anything (matching `selector`) is on the space. */
export function occupied(view: RuleView, space: string | Entity, selector?: string): boolean {
  return entitiesAt(view, space, selector).length > 0
}

/** Owner of the first entity on the space; null when the space is empty. */
export function ownerAt(view: RuleView, space: string | Entity, selector?: string): string | null {
  const first = entitiesAt(view, space, selector)[0]
  return first?.owner ?? null
}

/** The space an entity stands on. */
export function spaceOf(view: RuleView, entity: string | Entity): string {
  const id = asEntityId(entity)
  const found = view.state.entities.get(id)
  if (!found) throw new Error(`Unknown entity "${id}"`)
  return found.space
}

/** Entities a seat owns, wherever they are (defaults to the actor). */
export function ownedBy(view: RuleView, player?: string, selector?: string): Entity[] {
  const seat = player ?? view.actor
  return [...view.state.entities.values()].filter(
    (e) => e.owner === seat && matchesSelector(e, selector),
  )
}

/** The space holding the first entity of type/tag `selector` the seat owns; null if none. */
export function where(view: RuleView, selector: string, player?: string): string | null {
  const seat = player ?? view.actor
  const found = [...view.state.entities.values()].find(
    (e) => e.owner === seat && matchesSelector(e, selector),
  )
  return found ? found.space : null
}

/** Author data on a board node or edge (`{ id: lab, research: true }`). */
function boardProps(
  board:
    | {
        nodes?: { id: string; props?: Record<string, unknown> }[]
        edges?: { id?: string; a: string; b: string; props?: Record<string, unknown> }[]
      }
    | undefined,
  id: string,
): Record<string, unknown> | undefined {
  const node = board?.nodes?.find((n) => n.id === id)
  if (node) return node.props
  return board?.edges?.find((e) => (e.id ?? `${e.a}-${e.b}`) === id)?.props
}

/**
 * An entity prop, or the props of a board node / edge. `from` is an entity,
 * an entity id, or a board node / edge id. Returns `fallback` (default null)
 * when the prop is absent.
 */
export function propOf(view: RuleView, from: unknown, key: string, fallback?: unknown): unknown {
  let props: Record<string, unknown> | undefined
  if (isEntity(from)) {
    props = from.props
  } else if (from !== null && from !== undefined && from !== false) {
    const id = asString(from)
    props = view.state.entities.get(id)?.props ?? boardProps(view.definition.board, id)
  }
  const value = props?.[key]
  if (value !== undefined) return value
  return fallback === undefined ? null : fallback
}

/** Props declared on an entity type in game.yaml (`entities.<type>.props`), with their defaults. */
export function typeDefaults(view: RuleView, type: string): Record<string, unknown> {
  const def = view.definition.entityTypes[type]
  if (!def) throw new Error(`Unknown entity type "${type}" (declare it under entities: in game.yaml)`)
  const out: Record<string, unknown> = {}
  for (const [name, prop] of Object.entries(def.props)) {
    if (prop.default !== undefined) out[name] = structuredClone(prop.default)
  }
  return out
}

/** A prop default declared on an entity type; throws when the type or prop is undeclared. */
export function typeProp(view: RuleView, type: string, prop: string): unknown {
  const defaults = typeDefaults(view, type)
  if (!(prop in defaults)) throw new Error(`Entity type "${type}" declares no prop "${prop}"`)
  return defaults[prop]
}

/** Prop keys the loader added for the interpreter; not game data. */
const INTERNAL_PROP = /^_compiled_/

/** An entity template's author-facing props (internal compiled keys stripped). */
export function plainProps(template: EntityTemplate): Record<string, unknown> {
  const props: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(template.props)) {
    if (!INTERNAL_PROP.test(key)) props[key] = structuredClone(value)
  }
  return props
}

/** A table row as an entity-like record (so `t.id`, `t.props.cost` and `choose(...)` work). */
export function templateRecord(template: EntityTemplate): Entity {
  return {
    id: template.id,
    type: template.type,
    tags: [...template.tags],
    props: { ...plainProps(template), copies: template.copies },
    space: '',
    owner: null,
  }
}

/** Card-table rows (cards/*.yaml) as entity-like records, filtered by type or tag. */
export function templates(view: RuleView, selector?: string): Entity[] {
  return view.definition.entityTemplates
    .filter((t) => matchesSelector(t, selector))
    .map(templateRecord)
}

// ---------------------------------------------------------------------------
// Seats, rules, flow
// ---------------------------------------------------------------------------

export type SeatStatus = 'active' | 'eliminated' | 'all'

/** A seat as an entity-like record so `p.id`, `p.props.name` and `getStat(p, …)` work. */
export type SeatRecord = Entity & { name: string; status: Player['status'] }

/** A seat as an entity-like record. */
export function seatRecord(p: Player): SeatRecord {
  return {
    id: p.id,
    type: 'player',
    tags: [],
    props: { name: p.name, status: p.status },
    space: '',
    owner: null,
    name: p.name,
    status: p.status,
  }
}

/** Seats in the game with the given lifecycle status. */
export function seatsWithStatus(view: RuleView, status: SeatStatus): Player[] {
  return view.state.players.filter((p) =>
    status === 'all' ? true : status === 'eliminated' ? p.status === 'eliminated' : p.status === 'active',
  )
}

/** Parse a seat-status argument (`active` default, `eliminated`, `all`). */
export function parseSeatStatus(raw: unknown): SeatStatus {
  if (raw === undefined) return 'active'
  const s = asString(raw)
  if (s === 'active' || s === 'eliminated' || s === 'all') return s
  throw new Error(`Unknown seat status "${s}" (expected active, eliminated or all)`)
}

/** Seats still in the game, as entity-like records (`p.id`, `p.props.name`). */
export function players(view: RuleView, status?: string): SeatRecord[] {
  return seatsWithStatus(view, parseSeatStatus(status)).map(seatRecord)
}

/** A `rules:` default from game.yaml; throws when the rule is undeclared. */
export function ruleValue(view: RuleView, ruleId: string): RuleValue {
  const rule = view.definition.ruleDefinitions.find((r) => r.id === ruleId)
  if (!rule) throw new Error(`Unknown rule "${ruleId}" (declare it under rules: in game.yaml)`)
  return rule.default ?? 0
}

/** The current round number. */
export function round(view: RuleView): number {
  return view.state.flowState.round
}

// ---------------------------------------------------------------------------
// Payments (can_pay / pay share this implementation)
// ---------------------------------------------------------------------------

/**
 * One way to pay `n` cards of a single `matching` value from a space.
 * `value` is the matched property value (e.g. the color); `entities` the cards.
 */
export interface PaymentGroup {
  label: string
  value: string
  entities: Entity[]
}

/** The question `canPay` / `pay` answer. */
export interface PaymentQuery {
  /** How many cards must be paid. */
  n: number
  /** Space to pay from (e.g. `zone(view, 'hand')`). */
  from: string
  /** Entity prop the paid cards must share (e.g. `'color'`). */
  matching: string
  /** Tag marking wild cards, which count as any value. */
  wilds?: string
  /**
   * Restrict payment to one value of `matching` (a colored route). Omit, or
   * pass a falsy value, to let any single value pay (a gray route). A list of
   * values (or entities whose ids are the values) restricts to any of them.
   */
  only?: unknown
}

/** The result of `paymentGroups`: the parsed query plus every valid group. */
export interface PaymentGroups {
  n: number
  fromSpace: string
  matchingKey: string
  groups: PaymentGroup[]
}

/** Every way to pay `n` cards of one `matching` value, topped up with wilds. */
export function paymentGroups(view: RuleView, query: PaymentQuery): PaymentGroups {
  const n = Math.floor(query.n)
  const fromSpace = query.from
  const matchingKey = query.matching
  const wildsTag = query.wilds ?? null
  const onlyArg = query.only
  const only: Set<string> | null =
    onlyArg === undefined || onlyArg === null || onlyArg === ''
      ? null
      : Array.isArray(onlyArg)
        ? new Set(onlyArg.map((v) => asString(valueOf(v))))
        : isTruthy(onlyArg)
          ? new Set([asString(valueOf(onlyArg))])
          : null

  const spaceState = view.state.spaces.get(fromSpace)
  const entityIds = spaceState?.entities ?? []

  const wilds: Entity[] = []
  const byValue = new Map<string, Entity[]>()

  for (const id of entityIds) {
    const entity = view.state.entities.get(id)
    if (!entity) continue
    if (wildsTag !== null && entity.tags.includes(wildsTag)) {
      wilds.push(entity)
    } else {
      const val = entity.props[matchingKey]
      if (val === undefined || val === null) continue
      const key = String(val)
      const group = byValue.get(key) ?? []
      group.push(entity)
      byValue.set(key, group)
    }
  }

  // For each value, build a group of n cards using typed + wilds as fill.
  const groups: PaymentGroup[] = []

  for (const [colorValue, colorCards] of byValue) {
    if (only !== null && !only.has(colorValue)) continue
    const needed = n - colorCards.length
    if (needed > wilds.length) continue
    const group = [
      ...colorCards.slice(0, n),
      ...wilds.slice(0, Math.max(0, needed)),
    ]
    if (group.length >= n) {
      groups.push({ label: colorValue, value: colorValue, entities: group.slice(0, n) })
    }
  }

  // Wilds-only group (only needed when no typed group was found).
  if (groups.length === 0 && wilds.length >= n) {
    groups.push({ label: 'wild', value: 'wild', entities: wilds.slice(0, n) })
  }

  return { n, fromSpace, matchingKey, groups }
}

/**
 * True when `query.from` holds at least one valid payment: `n` cards sharing
 * one value of `matching`, with `wilds`-tagged cards counting as any value.
 * The TypeScript counterpart of `can_pay(n, from, matching, wilds?, only?)`.
 */
export function canPay(view: RuleView, query: PaymentQuery): boolean {
  return paymentGroups(view, query).groups.length > 0
}
