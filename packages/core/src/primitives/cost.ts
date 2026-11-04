import type { Entity } from '../types/concepts.js'
import { definePrimitive, getPrimitive, type PrimitiveContext } from './registry.js'
import { resolveSpaceDef } from './seat-spaces.js'
import { asNumber, asString, isTruthy, valueOf } from './values.js'

/**
 * pay(n, from, matching, wilds?, to?, only?)
 *
 * Spend n cards from `from` space that share the same value of property `matching`.
 * Cards tagged with `wilds` count as any value.
 *
 * - `only` restricts payment to one value of `matching` (a colored route); omit it, or pass
 *   a falsy value, to let any single value pay (a gray route: "any single color").
 * - Fizzles if no valid n-card group exists.
 * - Pays automatically when exactly one valid group exists.
 * - Asks the player to choose a color group when multiple valid groups exist.
 * - `only` (optional list of values, or entities whose ids are the values)
 *   restricts which groups may be paid: `pay(3, hand, matching: color, only: uncured)`.
 * - Emits `custom:cost_paid` after moving the cards to `to` (or first pile space found).
 *
 * can_pay(n, from, matching, wilds?, only?) is the same check without paying.
 */
interface PayGroup {
  label: string
  value: string
  entities: Entity[]
}

/** Every way to pay `n` cards of one `matching` value, topped up with wilds. */
function payGroups(
  ctx: PrimitiveContext,
  args: Record<string, unknown>,
): { n: number; fromSpace: string; matchingKey: string; groups: PayGroup[] } {
  const n = Math.floor(asNumber(args['n']))
  const fromSpace = asString(args['from'])
  const matchingKey = asString(args['matching'])
  const wildsTag = args['wilds'] !== undefined ? asString(args['wilds']) : null
  const onlyArg = args['only']
  const only: Set<string> | null =
    onlyArg === undefined || onlyArg === null || onlyArg === ''
      ? null
      : Array.isArray(onlyArg)
        ? new Set(onlyArg.map((v) => asString(valueOf(v))))
        : isTruthy(onlyArg)
          ? new Set([asString(valueOf(onlyArg))])
          : null

  const spaceState = ctx.state.spaces.get(fromSpace)
  const entityIds = spaceState?.entities ?? []

  const wilds: Entity[] = []
  const byValue = new Map<string, Entity[]>()

  for (const id of entityIds) {
    const entity = ctx.state.entities.get(id)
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
  const groups: PayGroup[] = []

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

const CHECK_PARAMS = {
  n: { type: { kind: 'number' as const } },
  from: { type: { kind: 'space' as const } },
  matching: { type: { kind: 'string' as const } },
  wilds: { type: { kind: 'string' as const }, optional: true },
  only: { type: { kind: 'any' as const }, optional: true },
}

export function registerCostPrimitives(): void {
  if (getPrimitive('pay')) return

  definePrimitive({
    name: 'pay',
    // Positional order stays n, from, matching, wilds, to; `only` is appended.
    params: {
      n: CHECK_PARAMS.n,
      from: CHECK_PARAMS.from,
      matching: CHECK_PARAMS.matching,
      wilds: CHECK_PARAMS.wilds,
      to: { type: { kind: 'space' }, optional: true },
      only: CHECK_PARAMS.only,
    },
    returns: { kind: 'any' },
    isPausePoint: true,
    run(ctx, args) {
      const { n, fromSpace, matchingKey, groups: validGroups } = payGroups(ctx, args)

      if (validGroups.length === 0) {
        ctx.fizzle()
      }

      let chosen: PayGroup

      if (validGroups.length === 1) {
        chosen = validGroups[0]!
      } else {
        const picked = ctx.ask({
          type: 'decision',
          player: ctx.actor,
          kind: 'chooseOne',
          prompt: `Choose which ${matchingKey} to pay`,
          options: validGroups.map((g) => ({ value: g.value, label: g.label })),
        })
        chosen = validGroups.find((g) => g.value === picked) ?? validGroups[0]!
      }

      const discardId = args['to'] !== undefined
        ? asString(args['to'])
        : findPile(ctx, fromSpace)

      const paidIds = chosen.entities.map((e) => e.id)
      // Paid cards leave their payer: owner follows the destination space.
      const owner = discardId ? (resolveSpaceDef(ctx.definition.spaceDefinitions, discardId)?.owner ?? null) : null

      for (const id of paidIds) {
        if (discardId) {
          ctx.emit({ type: 'entity_moved', payload: { entity: id, from: fromSpace, to: discardId, owner } })
        } else {
          ctx.emit({ type: 'entity_destroyed', payload: { entity: id, from: fromSpace } })
        }
      }

      ctx.emit({
        type: 'custom:cost_paid',
        payload: {
          n,
          from: fromSpace,
          matching: matchingKey,
          paidValue: chosen.value,
          entities: paidIds,
        },
      })

      return paidIds
    },
  })

  definePrimitive({
    name: 'can_pay',
    params: CHECK_PARAMS,
    returns: { kind: 'boolean' },
    run: (ctx, args) => payGroups(ctx, args).groups.length > 0,
  })
}

function findPile(ctx: PrimitiveContext, fromSpace: string): string | null {
  for (const space of ctx.definition.spaceDefinitions) {
    if (space.id === fromSpace) continue
    if (space.type === 'pile') return space.id
  }
  return null
}
