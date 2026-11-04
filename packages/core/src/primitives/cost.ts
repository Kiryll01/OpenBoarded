import type { Entity } from '../types/concepts.js'
import { definePrimitive, getPrimitive, type PrimitiveContext } from './registry.js'
import { asList, asNumber, asString, valueOf } from './values.js'

/**
 * pay(n, from, matching, wilds?, to?)
 *
 * Spend n cards from `from` space that share the same value of property `matching`.
 * Cards tagged with `wilds` count as any value.
 *
 * - Fizzles if no valid n-card group exists.
 * - Pays automatically when exactly one valid group exists.
 * - Asks the player to choose a color group when multiple valid groups exist.
 * - `only` (optional list of values, or entities whose ids are the values)
 *   restricts which groups may be paid: `pay(3, hand, matching: color, only: uncured)`.
 * - Emits `custom:cost_paid` after moving the cards to `to` (or first pile space found).
 */
export function registerCostPrimitives(): void {
  if (getPrimitive('pay')) return

  definePrimitive({
    name: 'pay',
    params: {
      n: { type: { kind: 'number' } },
      from: { type: { kind: 'space' } },
      matching: { type: { kind: 'string' } },
      wilds: { type: { kind: 'string' }, optional: true },
      to: { type: { kind: 'space' }, optional: true },
      only: { type: { kind: 'list', of: { kind: 'any' } }, optional: true },
    },
    returns: { kind: 'any' },
    isPausePoint: true,
    run(ctx, args) {
      const n = Math.floor(asNumber(args['n']))
      const fromSpace = asString(args['from'])
      const matchingKey = asString(args['matching'])
      const wildsTag = args['wilds'] !== undefined ? asString(args['wilds']) : null
      const only =
        args['only'] === undefined
          ? null
          : new Set(asList(args['only']).map((v) => asString(valueOf(v))))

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
      const validGroups: { label: string; value: string; entities: Entity[] }[] = []

      for (const [colorValue, colorCards] of byValue) {
        if (only && !only.has(colorValue)) continue
        const needed = n - colorCards.length
        if (needed > wilds.length) continue
        const group = [
          ...colorCards.slice(0, n),
          ...wilds.slice(0, Math.max(0, needed)),
        ]
        if (group.length >= n) {
          validGroups.push({ label: colorValue, value: colorValue, entities: group.slice(0, n) })
        }
      }

      // Wilds-only group (only needed when no typed group was found).
      if (validGroups.length === 0 && wilds.length >= n && (!only || only.has('wild'))) {
        validGroups.push({ label: 'wild', value: 'wild', entities: wilds.slice(0, n) })
      }

      if (validGroups.length === 0) {
        ctx.fizzle()
      }

      let chosen: (typeof validGroups)[0]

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

      for (const id of paidIds) {
        if (discardId) {
          ctx.emit({ type: 'entity_moved', payload: { entity: id, from: fromSpace, to: discardId } })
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
}

function findPile(ctx: PrimitiveContext, fromSpace: string): string | null {
  for (const space of ctx.definition.spaceDefinitions) {
    if (space.id === fromSpace) continue
    if (space.type === 'pile') return space.id
  }
  return null
}
