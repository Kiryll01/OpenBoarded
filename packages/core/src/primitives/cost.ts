import { definePrimitive, getPrimitive, type PrimitiveContext } from './registry.js'
import { ownerOfSpace } from '../spaces.js'
import { asNumber, asString } from './values.js'
import {
  canPay,
  paymentGroups,
  type PaymentGroup,
  type PaymentQuery,
} from '../rules/helpers.js'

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
 *
 * Both are thin wrappers over the typed helpers `paymentGroups` / `canPay`
 * (BOO-184) — one implementation, callable from TypeScript rules directly.
 */

/** Translate evaluated primitive args into a typed PaymentQuery. */
function queryFromArgs(args: Record<string, unknown>): PaymentQuery {
  return {
    n: asNumber(args['n']),
    from: asString(args['from']),
    matching: asString(args['matching']),
    ...(args['wilds'] !== undefined ? { wilds: asString(args['wilds']) } : {}),
    ...(args['only'] !== undefined ? { only: args['only'] } : {}),
  }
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
      const { n, fromSpace, matchingKey, groups: validGroups } = paymentGroups(ctx, queryFromArgs(args))

      if (validGroups.length === 0) {
        ctx.fizzle()
      }

      let chosen: PaymentGroup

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
      const owner = discardId ? (ownerOfSpace(ctx.definition.spaceDefinitions, discardId) ?? null) : null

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
    run: (ctx, args) => canPay(ctx, queryFromArgs(args)),
  })
}

function findPile(ctx: PrimitiveContext, fromSpace: string): string | null {
  for (const space of ctx.definition.spaceDefinitions) {
    if (space.id === fromSpace) continue
    if (space.type === 'pile') return space.id
  }
  return null
}
