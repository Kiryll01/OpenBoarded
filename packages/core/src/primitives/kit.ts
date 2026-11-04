/**
 * Rule-writing kit: small, genre-free primitives that let pack YAML read as
 * rules instead of calling pack scripts for every condition.
 *
 *   logic    and(a, b, ...) or(a, b, ...) not(x) gt/gte/lt/lte(a, b)
 *   lookup   seats()  owned(type, owner?)  where(type, owner?)  first(list)
 *            contents(space)  owned_space(space, player)  prop(x, key, fallback?)
 *            round()
 *   effects  populate_into(into, type, owner?)   — spawn an entity table into a space
 *            log(text, a?, b?, c?, d?)      — add a line to the game log
 *
 * `and` / `or` short-circuit and take up to four operands; nest for more.
 */

import type { EffectNode } from '../types/concepts.js'
import { definePrimitive, getPrimitive, type PrimitiveDef } from './registry.js'
import { asList, asNumber, asString, isEntity, isTruthy, valueOf } from './values.js'

const LIST_ANY = { kind: 'list' as const, of: { kind: 'any' as const } }

/** Register once; a repeated import (or another module's copy) is a no-op. */
function define(def: PrimitiveDef): void {
  if (!getPrimitive(def.name)) definePrimitive(def)
}

export function registerKitPrimitives(): void {
  registerLogic()
  registerLookups()
  registerEffects()
}

// ---------------------------------------------------------------------------
// Logic
// ---------------------------------------------------------------------------

const OPERANDS = ['a', 'b', 'c', 'd'] as const

function registerLogic(): void {
  const operandParams = Object.fromEntries(
    OPERANDS.map((name, i) => [name, { type: { kind: 'expr' as const }, optional: i >= 2 }]),
  )

  define({
    name: 'and',
    params: operandParams,
    returns: { kind: 'boolean' },
    run(ctx, args) {
      for (const name of OPERANDS) {
        const node = args[name] as EffectNode | undefined
        if (node && !isTruthy(ctx.eval(node))) return false
      }
      return true
    },
  })

  define({
    name: 'or',
    params: operandParams,
    returns: { kind: 'boolean' },
    run(ctx, args) {
      for (const name of OPERANDS) {
        const node = args[name] as EffectNode | undefined
        if (node && isTruthy(ctx.eval(node))) return true
      }
      return false
    },
  })

  define({
    name: 'not',
    params: { a: { type: { kind: 'any' } } },
    returns: { kind: 'boolean' },
    run: (_ctx, args) => !isTruthy(args['a']),
  })

  const compare = (name: string, test: (a: number, b: number) => boolean): void =>
    define({
      name,
      params: { a: { type: { kind: 'number' } }, b: { type: { kind: 'number' } } },
      returns: { kind: 'boolean' },
      run: (_ctx, args) => test(asNumber(args['a']), asNumber(args['b'])),
    })
  compare('gt', (a, b) => a > b)
  compare('gte', (a, b) => a >= b)
  compare('lt', (a, b) => a < b)
  compare('lte', (a, b) => a <= b)
}

// ---------------------------------------------------------------------------
// Lookups
// ---------------------------------------------------------------------------

function registerLookups(): void {
  define({
    name: 'seats',
    params: {},
    returns: LIST_ANY,
    run: (ctx) => ctx.state.players.filter((p) => p.status === 'active').map((p) => p.id),
  })

  define({
    name: 'owned',
    params: {
      type: { type: { kind: 'string' } },
      owner: { type: { kind: 'player' }, optional: true },
    },
    returns: LIST_ANY,
    run(ctx, args) {
      const type = asString(args['type'])
      const owner = args['owner'] === undefined ? ctx.actor : asString(args['owner'])
      return [...ctx.state.entities.values()].filter((e) => e.type === type && e.owner === owner)
    },
  })

  define({
    name: 'where',
    params: {
      type: { type: { kind: 'string' } },
      owner: { type: { kind: 'player' }, optional: true },
    },
    returns: { kind: 'any' },
    run(ctx, args) {
      const type = asString(args['type'])
      const owner = args['owner'] === undefined ? ctx.actor : asString(args['owner'])
      const found = [...ctx.state.entities.values()].find(
        (e) => e.type === type && e.owner === owner,
      )
      return found ? found.space : null
    },
  })

  define({
    name: 'first',
    params: { list: { type: LIST_ANY } },
    returns: { kind: 'any' },
    run: (_ctx, args) => asList(args['list'])[0] ?? null,
  })

  define({
    name: 'contents',
    params: { space: { type: { kind: 'space' } } },
    returns: LIST_ANY,
    run(ctx, args) {
      const ids = ctx.state.spaces.get(asString(args['space']))?.entities ?? []
      return ids.flatMap((id) => {
        const e = ctx.state.entities.get(id)
        return e ? [e] : []
      })
    },
  })

  // Per-player spaces are named `<space>:<player>` (`hand:you`), as `give` uses.
  define({
    name: 'owned_space',
    params: { space: { type: { kind: 'space' } }, player: { type: { kind: 'player' } } },
    returns: { kind: 'string' },
    run: (_ctx, args) => `${asString(args['space'])}:${asString(args['player'])}`,
  })

  define({
    name: 'prop',
    params: {
      from: { type: { kind: 'any' } },
      key: { type: { kind: 'string' } },
      fallback: { type: { kind: 'any' }, optional: true },
    },
    returns: { kind: 'any' },
    run(ctx, args) {
      const from = args['from']
      const key = asString(args['key'])
      let props: Record<string, unknown> | undefined
      if (isEntity(from)) {
        props = from.props
      } else if (from !== null && from !== undefined && from !== false) {
        const id = asString(from)
        props = ctx.state.entities.get(id)?.props ?? boardProps(ctx.definition.board, id)
      }
      const value = props?.[key]
      if (value !== undefined) return value
      return args['fallback'] === undefined ? null : args['fallback']
    },
  })

  define({
    name: 'round',
    params: {},
    returns: { kind: 'number' },
    run: (ctx) => ctx.state.flowState.round,
  })
}

/** Author data on a board node or edge (`{ id: lab, research: true }`). */
function boardProps(
  board: { nodes?: { id: string; props?: Record<string, unknown> }[]; edges?: { id?: string; a: string; b: string; props?: Record<string, unknown> }[] } | undefined,
  id: string,
): Record<string, unknown> | undefined {
  const node = board?.nodes?.find((n) => n.id === id)
  if (node) return node.props
  return board?.edges?.find((e) => (e.id ?? `${e.a}-${e.b}`) === id)?.props
}

// ---------------------------------------------------------------------------
// Effects
// ---------------------------------------------------------------------------

function registerEffects(): void {
  // Spawn every row of an entity type's tables (x `copies`) into a space.
  // Ids are the row id; `copies > 1` adds `#n`, and an `owner` adds `:owner`.
  define({
    name: 'populate_into',
    params: {
      into: { type: { kind: 'space' } },
      type: { type: { kind: 'string' } },
      owner: { type: { kind: 'player' }, optional: true },
    },
    returns: { kind: 'number' },
    run(ctx, args) {
      const into = asString(args['into'])
      const type = asString(args['type'])
      const owner = args['owner'] === undefined ? null : asString(args['owner'])
      if (!ctx.definition.entityTypes[type]) throw new Error(`populate: unknown entity type "${type}"`)
      let made = 0
      for (const template of ctx.definition.entityTemplates) {
        if (template.type !== type) continue
        for (let i = 0; i < template.copies; i++) {
          const base = owner === null ? template.id : `${template.id}:${owner}`
          const id = template.copies > 1 ? `${base}#${i + 1}` : base
          if (ctx.state.entities.has(id)) throw new Error(`populate: entity "${id}" already exists`)
          ctx.emit({
            type: 'entity_created',
            payload: {
              entity: { id, type, tags: [...template.tags], props: { ...template.props }, space: into, owner },
            },
          })
          made += 1
        }
      }
      return made
    },
  })

  // log('{} moves to {}', current_player, dest) — `{}` takes the next argument.
  define({
    name: 'log',
    params: {
      text: { type: { kind: 'string' } },
      a: { type: { kind: 'any' }, optional: true },
      b: { type: { kind: 'any' }, optional: true },
      c: { type: { kind: 'any' }, optional: true },
      d: { type: { kind: 'any' }, optional: true },
    },
    returns: { kind: 'string' },
    run(ctx, args) {
      const fill = OPERANDS.map((name) => args[name]).filter((v) => v !== undefined)
      let i = 0
      const text = asString(args['text']).replace(/\{\}/g, () =>
        i < fill.length ? asString(valueOf(fill[i++])) : '',
      )
      ctx.emit({ type: 'custom:log', payload: { text } })
      return text
    },
  })
}
