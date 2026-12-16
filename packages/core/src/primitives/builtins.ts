import { registerDealPrimitives } from '../deals/deal.js'
import { adjacency, connected, longestPath } from '../board/graph.js'
import { asEdges, asSpaceId, registerBoardPrimitives } from '../board/primitives.js'
import { dropInColumn, lineWinner, winningLines } from '../board/grid.js'
import { evaluateAfterGain } from '../constraints/evaluate.js'
import type { EffectNode, Modifier } from '../types/concepts.js'
import type { DecisionOption } from '../types/decisions.js'
import { definePrimitive, getPrimitive, type PrimitiveContext } from './registry.js'
import { normalizeWinner } from '../end-condition/evaluate.js'
import {
  asEntityId,
  asList,
  asNumber,
  asString,
  evalOverItem,
  isTruthy,
  labelOf,
  valueOf,
} from './values.js'
import { registerCostPrimitives } from './cost.js'
import { registerGameOps } from './game-ops.js'
import { registerLogicPrimitives } from './logic.js'
import { registerListPrimitives } from './lists.js'
import { registerEntityPrimitives } from './entities.js'
import { registerPlacementPrimitives } from '../board/placement.js'
import { registerSpaceOps } from './space-ops.js'
import { ownerOfSpace, refillSource, spaceHasRoom } from '../spaces.js'
import { limitStat } from '../stats.js'

const LIST_ANY = { kind: 'list' as const, of: { kind: 'any' as const } }

/**
 * Built-in primitives. Idempotent so tests can import this file more than once.
 */
export function registerBuiltins(): void {
  if (getPrimitive('move')) return

  definePrimitive({
    name: 'move',
    params: {
      entity: { type: { kind: 'entity' } },
      to: { type: { kind: 'space' } },
    },
    returns: { kind: 'entity' },
    run(ctx, args) {
      const id = asEntityId(args['entity'])
      const to = asString(args['to'])
      const entity = ctx.state.entities.get(id)
      if (!entity) throw new Error(`Unknown entity "${id}"`)
      const from = entity.space
      if (from !== to && !spaceHasRoom(ctx.definition.spaceDefinitions, ctx.state, to)) {
        throw new Error(`Space "${to}" is full`)
      }
      const payload: Record<string, unknown> = { entity: id, from, to }
      // Entering a seat's own space (hand:ada, discard:ada) hands the card to that seat.
      const owner = ownerOfSpace(ctx.definition.spaceDefinitions, to)
      if (owner !== undefined) payload['owner'] = owner
      ctx.emit({ type: 'entity_moved', payload })
      return ctx.state.entities.get(id)
    },
  })

  definePrimitive({
    name: 'gain',
    params: {
      target: { type: { kind: 'entity' } },
      stat: { type: { kind: 'stat' } },
      amount: { type: { kind: 'number' } },
      source: { type: { kind: 'string' }, optional: true },
    },
    returns: { kind: 'number' },
    run(ctx, args) {
      const target = asEntityId(args['target'])
      const stat = asString(args['stat'])
      const amount = asNumber(args['amount'])
      const source =
        args['source'] === undefined ? undefined : asString(args['source'])
      const current = ctx.getStat(stat, target)
      const resultLevel = current + amount

      // Evaluate game-level deny constraints after gain candidate (BOO-159).
      const gainCheck = evaluateAfterGain(ctx.definition.constraints ?? [], {
        targets: ['gain', 'gain_level', stat],
        bindings: {
          source: source ?? null,
          result_level: resultLevel,
          amount,
          stat,
          target,
        },
        evalExpr: (expr) =>
          ctx.eval(expr, {
            source: source ?? null,
            result_level: resultLevel,
            amount,
            stat,
            target,
          }),
      })
      if (!gainCheck.allowed) {
        return current
      }

      // Declared min/max (BOO-335): store only the part that fits, so the raw sum
      // never drifts outside the limits and a later loss starts from the visible value.
      const limits = ctx.definition.statDefinitions.find((s) => s.id === stat)
      const applied = limitStat(resultLevel, limits) - current
      if (applied === 0 && amount !== 0) return current

      const modifier: Modifier = {
        id: `mod_${ctx.state.modifiers.length + 1}`,
        statId: stat,
        target,
        layer: 'add',
        value: applied,
        source: ctx.actor,
        scope: { type: 'permanent' },
      }
      ctx.emit({
        type: 'stat_modified',
        payload: { modifier, target, stat, amount: applied },
      })
      return ctx.getStat(stat, target)
    },
  })

  definePrimitive({
    name: 'choose',
    params: {
      from: { type: { kind: 'entityList' } },
      prompt: { type: { kind: 'string' }, optional: true },
      // Bot hint (D20): per-item weight lambda, e.g. weight: c => c.props.priority
      weight: { type: { kind: 'expr' }, optional: true },
      // Who answers; defaults to the acting player (e.g. `player: victim` for a forced choice).
      player: { type: { kind: 'player' }, optional: true },
    },
    returns: { kind: 'entity' },
    isPausePoint: true,
    run(ctx, args) {
      const from = asList(args['from'])
      if (from.length === 0) ctx.fizzle()
      const prompt = args['prompt'] === undefined
        ? 'Choose one'
        : asString(args['prompt'])
      const weight = args['weight'] as EffectNode | undefined
      const picked = ctx.ask({
        type: 'decision',
        player: args['player'] === undefined ? ctx.actor : asString(args['player']),
        kind: 'chooseOne',
        prompt,
        options: from.map((item) => {
          const opt: DecisionOption = { value: valueOf(item), label: labelOf(item) }
          const w = weight ? optionHint(evalOverItem(ctx, weight, item)) : undefined
          if (w !== undefined) opt.weight = w
          return opt
        }),
      })
      const match = from.find((item) => valueOf(item) === picked)
      return match ?? picked
    },
  })

  definePrimitive({
    name: 'modify',
    params: {
      target: { type: { kind: 'entity' } },
      stat: { type: { kind: 'stat' } },
      value: { type: { kind: 'number' } },
      until: { type: { kind: 'string' }, optional: true },
    },
    returns: { kind: 'number' },
    run(ctx, args) {
      const target = asEntityId(args['target'])
      const stat = asString(args['stat'])
      const value = asNumber(args['value'])
      const until = args['until'] === undefined ? undefined : asString(args['until'])
      const modifier: Modifier = {
        id: `mod_${ctx.state.modifiers.length + 1}`,
        statId: stat,
        target,
        layer: 'add',
        value,
        source: ctx.actor,
        scope: until === undefined
          ? { type: 'permanent' }
          : { type: 'until_event', event: until },
      }
      ctx.emit({
        type: 'stat_modified',
        payload: { modifier, target, stat, value, until: until ?? null },
      })
      return ctx.getStat(stat, target)
    },
  })

  definePrimitive({
    name: 'roll',
    params: {
      spec: { type: { kind: 'string' } },
    },
    returns: { kind: 'number' },
    run(ctx, args) {
      const spec = asString(args['spec'])
      const parsed = parseDice(spec)
      const faces: number[] = []
      let total = 0
      for (let i = 0; i < parsed.count; i++) {
        const face = ctx.randomInt(1, parsed.sides)
        faces.push(face)
        total += face
      }
      ctx.emit({
        type: 'dice_rolled',
        payload: { spec, faces, total, actor: ctx.actor },
      })
      return total
    },
  })

  definePrimitive({
    name: 'fizzle',
    params: {},
    returns: { kind: 'any' },
    run(ctx) {
      ctx.fizzle()
    },
  })

  // --- Deck primitives (BOO-149) ---------------------------------------------

  definePrimitive({
    name: 'shuffle',
    params: {
      space: { type: { kind: 'space' } },
    },
    returns: { kind: 'space' },
    run(ctx, args) {
      const space = asString(args['space'])
      shuffleSpace(ctx, space)
      return space
    },
  })

  definePrimitive({
    name: 'recycle',
    params: {
      from: { type: { kind: 'space' } },
      to: { type: { kind: 'space' } },
    },
    returns: { kind: 'space' },
    run(ctx, args) {
      const from = asString(args['from'])
      const to = asString(args['to'])
      recycleSpace(ctx, from, to)
      return to
    },
  })

  definePrimitive({
    name: 'draw',
    params: {
      from: { type: { kind: 'space' } },
      to: { type: { kind: 'space' } },
      n: { type: { kind: 'number' }, optional: true, default: 1 },
    },
    returns: { kind: 'any' },
    run(ctx, args) {
      const from = asString(args['from'])
      const to = asString(args['to'])
      const n = args['n'] === undefined ? 1 : asNumber(args['n'])
      const drawn = drawCards(ctx, from, to, n)
      if (n === 1) return drawn[0] ?? null
      return drawn
    },
  })

  definePrimitive({
    name: 'deal',
    params: {
      from: { type: { kind: 'space' } },
      toEach: { type: { kind: 'list', of: { kind: 'space' } } },
      n: { type: { kind: 'number' } },
    },
    returns: { kind: 'any' },
    run(ctx, args) {
      const from = asString(args['from'])
      const destinations = asList(args['toEach']).map(asString)
      const n = asNumber(args['n'])
      const dealt: unknown[] = []
      for (let i = 0; i < n; i++) {
        for (const to of destinations) {
          const card = drawCards(ctx, from, to, 1)[0]
          if (card) dealt.push(card)
        }
      }
      return dealt
    },
  })

  definePrimitive({
    name: 'reveal',
    params: {
      from: { type: { kind: 'space' } },
      // One-off reveal to a single seat; omitted = shown to everyone.
      to: { type: { kind: 'player' }, optional: true },
    },
    returns: { kind: 'any' },
    run(ctx, args) {
      const from = asString(args['from'])
      const space = ctx.state.spaces.get(from)
      const id = space?.entities[0]
      if (!id) return null
      const entity = ctx.state.entities.get(id) ?? null
      const payload: Record<string, unknown> = {
        space: from,
        entity: id,
        entityType: entity?.type ?? 'unknown',
        props: { ...(entity?.props ?? {}) },
        turn: ctx.state.flowState.turn,
      }
      if (args['to'] !== undefined) payload['to'] = asString(args['to'])
      ctx.emit({ type: 'entity_revealed', payload })
      return entity
    },
  })

  // --- Query / collection primitives (BOO-150) --------------------------------

  definePrimitive({
    name: 'eq',
    params: {
      left: { type: { kind: 'any' } },
      right: { type: { kind: 'any' } },
    },
    returns: { kind: 'boolean' },
    run(_ctx, args) {
      return valueOf(args['left']) === valueOf(args['right'])
    },
  })

  definePrimitive({
    name: 'getStat',
    params: {
      target: { type: { kind: 'entity' } },
      stat: { type: { kind: 'stat' } },
    },
    returns: { kind: 'number' },
    run(ctx, args) {
      return ctx.getStat(asString(args['stat']), asEntityId(args['target']))
    },
  })

  definePrimitive({
    name: 'count',
    params: {
      collection: { type: LIST_ANY },
      pred: { type: { kind: 'expr' }, optional: true },
    },
    returns: { kind: 'number' },
    run(ctx, args) {
      const items = asList(args['collection'])
      const pred = args['pred'] as EffectNode | undefined
      if (!pred) return items.length
      return items.filter((item) => isTruthy(evalOverItem(ctx, pred, item))).length
    },
  })

  definePrimitive({
    name: 'filter',
    params: {
      collection: { type: LIST_ANY },
      pred: { type: { kind: 'expr' } },
    },
    returns: LIST_ANY,
    run(ctx, args) {
      const items = asList(args['collection'])
      const pred = args['pred'] as EffectNode
      return items.filter((item) => isTruthy(evalOverItem(ctx, pred, item)))
    },
  })

  definePrimitive({
    name: 'sum',
    params: {
      collection: { type: LIST_ANY },
      expr: { type: { kind: 'expr' } },
    },
    returns: { kind: 'number' },
    run(ctx, args) {
      const items = asList(args['collection'])
      const expr = args['expr'] as EffectNode
      let total = 0
      for (const item of items) {
        total += asNumber(evalOverItem(ctx, expr, item))
      }
      return total
    },
  })

  definePrimitive({
    name: 'any',
    params: {
      collection: { type: LIST_ANY },
      pred: { type: { kind: 'expr' } },
    },
    returns: { kind: 'boolean' },
    run(ctx, args) {
      const items = asList(args['collection'])
      const pred = args['pred'] as EffectNode
      return items.some((item) => isTruthy(evalOverItem(ctx, pred, item)))
    },
  })

  definePrimitive({
    name: 'all',
    params: {
      collection: { type: LIST_ANY },
      pred: { type: { kind: 'expr' } },
    },
    returns: { kind: 'boolean' },
    run(ctx, args) {
      const items = asList(args['collection'])
      const pred = args['pred'] as EffectNode
      return items.every((item) => isTruthy(evalOverItem(ctx, pred, item)))
    },
  })

  definePrimitive({
    name: 'max_by',
    params: {
      collection: { type: LIST_ANY },
      expr: { type: { kind: 'expr' } },
    },
    returns: { kind: 'any' },
    run(ctx, args) {
      return extremeBy(ctx, asList(args['collection']), args['expr'] as EffectNode, 'max')
    },
  })

  definePrimitive({
    name: 'min_by',
    params: {
      collection: { type: LIST_ANY },
      expr: { type: { kind: 'expr' } },
    },
    returns: { kind: 'any' },
    run(ctx, args) {
      return extremeBy(ctx, asList(args['collection']), args['expr'] as EffectNode, 'min')
    },
  })

  definePrimitive({
    name: 'forEach',
    params: {
      collection: { type: LIST_ANY },
      body: { type: { kind: 'expr' } },
    },
    returns: { kind: 'any' },
    run(ctx, args) {
      const items = asList(args['collection'])
      const body = args['body'] as EffectNode
      let last: unknown
      for (const item of items) {
        last = evalOverItem(ctx, body, item)
      }
      return last
    },
  })

  definePrimitive({
    name: 'chooseUpTo',
    params: {
      n: { type: { kind: 'number' } },
      from: { type: LIST_ANY },
      prompt: { type: { kind: 'string' }, optional: true },
    },
    returns: LIST_ANY,
    isPausePoint: true,
    run(ctx, args) {
      const n = Math.max(0, Math.floor(asNumber(args['n'])))
      const from = asList(args['from'])
      if (n === 0) return []
      if (from.length === 0) return []
      const max = Math.min(n, from.length)
      const prompt = args['prompt'] === undefined
        ? `Choose up to ${max}`
        : asString(args['prompt'])
      const picked = ctx.ask({
        type: 'decision',
        player: ctx.actor,
        kind: 'chooseMany',
        prompt,
        options: from.map((item) => ({
          value: valueOf(item),
          label: labelOf(item),
        })),
        min: 0,
        max,
      })
      return resolveMany(from, picked)
    },
  })

  definePrimitive({
    name: 'chooseMany',
    params: {
      from: { type: LIST_ANY },
      min: { type: { kind: 'number' }, optional: true, default: 1 },
      max: { type: { kind: 'number' }, optional: true },
      prompt: { type: { kind: 'string' }, optional: true },
    },
    returns: LIST_ANY,
    isPausePoint: true,
    run(ctx, args) {
      const from = asList(args['from'])
      const min = Math.max(0, Math.floor(asNumber(args['min'] ?? 1)))
      const maxRaw = args['max'] === undefined ? from.length : asNumber(args['max'])
      const max = Math.max(min, Math.min(Math.floor(maxRaw), from.length))
      if (from.length === 0) {
        if (min === 0) return []
        ctx.fizzle()
      }
      const prompt = args['prompt'] === undefined
        ? `Choose ${min === max ? String(min) : `${min}–${max}`}`
        : asString(args['prompt'])
      const picked = ctx.ask({
        type: 'decision',
        player: ctx.actor,
        kind: 'chooseMany',
        prompt,
        options: from.map((item) => ({
          value: valueOf(item),
          label: labelOf(item),
        })),
        min,
        max,
      })
      return resolveMany(from, picked)
    },
  })

  // --- Player seat management (BOO-157) -------------------------------------

  definePrimitive({
    name: 'eliminate',
    params: {
      player: { type: { kind: 'string' } },
    },
    returns: { kind: 'any' },
    run(ctx, args) {
      const playerId = asString(args['player'])
      const player = ctx.state.players.find((p) => p.id === playerId)
      if (!player) throw new Error(`Unknown player "${playerId}"`)
      if (player.status !== 'eliminated') {
        ctx.emit({ type: 'player_eliminated', payload: { player: playerId } })
      }
    },
  })

  // --- Board / graph primitives (BOO-154) ------------------------------------

  definePrimitive({
    name: 'line_of',
    params: {
      n: { type: { kind: 'number' } },
      cells: { type: LIST_ANY, optional: true },
      width: { type: { kind: 'number' }, optional: true },
      height: { type: { kind: 'number' }, optional: true },
    },
    returns: { kind: 'any' },
    run(_ctx, args) {
      const n = Math.floor(asNumber(args['n']))
      const width = args['width'] === undefined ? n : Math.floor(asNumber(args['width']))
      const height = args['height'] === undefined ? n : Math.floor(asNumber(args['height']))
      const lines = winningLines(width, height, n)
      if (args['cells'] === undefined) return lines
      return lineWinner(asList(args['cells']) as Array<unknown | null>, lines)
    },
  })

  definePrimitive({
    name: 'winningLines',
    params: {
      width: { type: { kind: 'number' } },
      height: { type: { kind: 'number' } },
      n: { type: { kind: 'number' } },
    },
    returns: LIST_ANY,
    run(_ctx, args) {
      return winningLines(
        Math.floor(asNumber(args['width'])),
        Math.floor(asNumber(args['height'])),
        Math.floor(asNumber(args['n'])),
      )
    },
  })

  definePrimitive({
    name: 'dropInColumn',
    params: {
      cells: { type: LIST_ANY },
      width: { type: { kind: 'number' } },
      height: { type: { kind: 'number' } },
      column: { type: { kind: 'number' } },
    },
    returns: { kind: 'number' },
    run(_ctx, args) {
      return dropInColumn(
        asList(args['cells']) as Array<unknown | null>,
        Math.floor(asNumber(args['width'])),
        Math.floor(asNumber(args['height'])),
        Math.floor(asNumber(args['column'])),
      )
    },
  })

  definePrimitive({
    name: 'connected',
    params: {
      from: { type: { kind: 'any' } },
      to: { type: { kind: 'any' } },
      using: { type: LIST_ANY },
    },
    returns: { kind: 'boolean' },
    run(ctx, args) {
      return connected(
        asEdges(asList(args['using']), ctx),
        asString(args['from']),
        asString(args['to']),
      )
    },
  })

  definePrimitive({
    name: 'longestPath',
    params: {
      edges: { type: LIST_ANY },
      blocked_by: { type: LIST_ANY, optional: true },
    },
    returns: { kind: 'number' },
    run(ctx, args) {
      const blocked = args['blocked_by'] === undefined ? [] : asList(args['blocked_by']).map(asSpaceId)
      return longestPath(asEdges(asList(args['edges']), ctx), { blocked })
    },
  })

  definePrimitive({
    name: 'adjacency',
    params: {
      graph: { type: LIST_ANY },
    },
    returns: { kind: 'any' },
    run(ctx, args) {
      const adj = adjacency(asEdges(asList(args['graph']), ctx))
      const out: Record<string, string[]> = {}
      for (const [node, neighbors] of adj) out[node] = neighbors
      return out
    },
  })

  // --- End-condition primitive (BOO-152) ------------------------------------

  definePrimitive({
    name: 'check_end',
    params: {},
    returns: { kind: 'boolean' },
    run(ctx) {
      if (ctx.state.ended) return false
      const cond = ctx.definition.endCondition
      if (cond.kind === 'literal' && !cond.value) return false

      let ended: unknown
      try {
        ended = ctx.eval(cond)
      } catch {
        return false
      }
      if (!isTruthy(ended)) return false

      let winnerRaw: unknown = null
      try {
        winnerRaw = ctx.eval(ctx.definition.winner)
      } catch {
        winnerRaw = null
      }
      ctx.emit({ type: 'game_ended', payload: { winner: normalizeWinner(winnerRaw) } })
      return true
    },
  })

  // --- Effect apply (BOO-164) ------------------------------------------------

  definePrimitive({
    name: 'apply',
    params: {
      ref: { type: { kind: 'string' } },
    },
    returns: { kind: 'any' },
    run(ctx, args) {
      const ref = asString(args['ref'])
      // Support "entityId.bad_stuff" or "entityId.on_play" dot notation.
      // A live card (spawned from a table row) applies its row's effect.
      const dotIdx = ref.lastIndexOf('.')
      const refId = dotIdx >= 0 ? ref.slice(0, dotIdx) : ref
      const field = dotIdx >= 0 ? ref.slice(dotIdx + 1) : 'effect'
      const live = ctx.state.entities.get(refId)
      const rowId = live?.props['template']
      const entityId = typeof rowId === 'string' ? rowId : refId

      const compiledKey =
        field === 'bad_stuff' ? '_compiled_bad_stuff'
        : field === 'on_play' ? '_compiled_on_play'
        : '_compiled_effect'

      // A spawned card carries `props.template`; its effect is its template's.
      const entityTemplate = ctx.state.entities.get(entityId)?.props['template']
      const templateId = typeof entityTemplate === 'string' ? entityTemplate : entityId
      const template = ctx.definition.entityTemplates.find((t) => t.id === templateId)
      if (!template) return undefined

      const effect = template.props[compiledKey]
      if (effect === null || effect === undefined) return undefined

      return ctx.eval(effect as EffectNode)
    },
  })
}

/** A bot hint is a finite, non-negative number; anything else is no hint. */
function optionHint(value: unknown): number | undefined {
  const n = typeof value === 'number' ? value : typeof value === 'boolean' ? Number(value) : NaN
  return Number.isFinite(n) ? Math.max(0, n) : undefined
}

function extremeBy(
  ctx: PrimitiveContext,
  items: unknown[],
  expr: EffectNode,
  mode: 'max' | 'min',
): unknown {
  if (items.length === 0) return null
  let best = items[0]
  let bestKey = asNumber(evalOverItem(ctx, expr, best))
  for (let i = 1; i < items.length; i++) {
    const item = items[i]
    const key = asNumber(evalOverItem(ctx, expr, item))
    if (mode === 'max' ? key > bestKey : key < bestKey) {
      best = item
      bestKey = key
    }
  }
  return best
}

function resolveMany(from: unknown[], picked: unknown): unknown[] {
  const values = Array.isArray(picked) ? picked : [picked]
  const out: unknown[] = []
  for (const value of values) {
    const match = from.find((item) => valueOf(item) === value)
    out.push(match ?? value)
  }
  return out
}

function spaceOwner(ctx: PrimitiveContext, spaceId: string): string | null | undefined {
  return ownerOfSpace(ctx.definition.spaceDefinitions, spaceId)
}

function refillFromOf(ctx: PrimitiveContext, spaceId: string): string | null {
  return refillSource(ctx.definition.spaceDefinitions, spaceId)
}

function fisherYates(ids: string[], randomInt: (min: number, max: number) => number): string[] {
  const a = [...ids]
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(0, i)
    const tmp = a[i]!
    a[i] = a[j]!
    a[j] = tmp
  }
  return a
}

function shuffleSpace(ctx: PrimitiveContext, spaceId: string): void {
  const space = ctx.state.spaces.get(spaceId)
  const ids = space ? [...space.entities] : []
  const order = fisherYates(ids, (min, max) => ctx.randomInt(min, max))
  ctx.emit({
    type: 'deck_shuffled',
    payload: { space: spaceId, order },
  })
}

function recycleSpace(ctx: PrimitiveContext, from: string, to: string): void {
  const source = ctx.state.spaces.get(from)
  const ids = source ? [...source.entities] : []
  if (ids.length === 0) return
  // A per-player deck keeps its cards with their seat when it refills.
  const owner = ownerOfSpace(ctx.definition.spaceDefinitions, to) ?? null
  for (const id of ids) {
    ctx.emit({
      type: 'entity_moved',
      payload: { entity: id, from, to, owner },
    })
  }
  shuffleSpace(ctx, to)
}

function ensureDrawable(ctx: PrimitiveContext, from: string): void {
  const space = ctx.state.spaces.get(from)
  if (space && space.entities.length > 0) return
  const refill = refillFromOf(ctx, from)
  if (!refill) return
  const pile = ctx.state.spaces.get(refill)
  if (!pile || pile.entities.length === 0) return
  recycleSpace(ctx, refill, from)
}

function drawCards(
  ctx: PrimitiveContext,
  from: string,
  to: string,
  n: number,
): unknown[] {
  const drawn: unknown[] = []
  const owner = spaceOwner(ctx, to)
  for (let i = 0; i < n; i++) {
    // A full destination (declared `capacity`) takes no more cards.
    if (!spaceHasRoom(ctx.definition.spaceDefinitions, ctx.state, to)) break
    ensureDrawable(ctx, from)
    const space = ctx.state.spaces.get(from)
    const id = space?.entities[0]
    if (!id) break
    const payload: Record<string, unknown> = { entity: id, from, to }
    if (owner !== undefined) payload['owner'] = owner
    ctx.emit({ type: 'entity_moved', payload })
    drawn.push(ctx.state.entities.get(id) ?? id)
  }
  return drawn
}

function parseDice(spec: string): { count: number; sides: number } {
  const m = /^(\d+)d(\d+)$/i.exec(spec.trim())
  if (!m) throw new Error(`Invalid dice spec "${spec}". Expected NdM, e.g. 2d6.`)
  return { count: Number(m[1]), sides: Number(m[2]) }
}

registerBuiltins()
registerCostPrimitives()
registerDealPrimitives()
registerBoardPrimitives()
registerLogicPrimitives()
registerListPrimitives()
registerGameOps()
registerSpaceOps()
registerEntityPrimitives()
registerPlacementPrimitives()
