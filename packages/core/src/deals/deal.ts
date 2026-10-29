import type { ActiveDeal } from '../types/state.js'
import { definePrimitive, getPrimitive } from '../primitives/registry.js'
import { asEntityId, asString, asList } from '../primitives/values.js'

const LIST_ANY = { kind: 'list' as const, of: { kind: 'any' as const } }

export function registerDealPrimitives(): void {
  if (getPrimitive('give')) return

  definePrimitive({
    name: 'give',
    params: {
      entity: { type: { kind: 'entity' } },
      to: { type: { kind: 'player' } },
    },
    returns: { kind: 'entity' },
    run(ctx, args) {
      const entityId = asEntityId(args['entity'])
      const toPlayerId = asString(args['to'])
      const entity = ctx.state.entities.get(entityId)
      if (!entity) throw new Error(`Unknown entity "${entityId}"`)

      const handSpace = ctx.definition.spaceDefinitions.find(
        (s) => s.owner === toPlayerId && s.type === 'hand',
      )
      const to = handSpace?.id ?? `hand:${toPlayerId}`
      const from = entity.space

      ctx.emit({
        type: 'entity_moved',
        payload: { entity: entityId, from, to, owner: toPlayerId },
      })
      return ctx.state.entities.get(entityId)
    },
  })

  definePrimitive({
    name: 'propose_deal',
    params: {
      dealId: { type: { kind: 'string' } },
      from: { type: { kind: 'player' } },
      to: { type: { kind: 'player' } },
      terms: { type: LIST_ANY },
    },
    returns: { kind: 'boolean' },
    isPausePoint: true,
    run(ctx, args) {
      const dealId = asString(args['dealId'])
      const from = asString(args['from'])
      const to = asString(args['to'])
      const terms = asList(args['terms'])

      ctx.emit({
        type: 'deal_proposed',
        payload: { dealId, from, to, terms },
      })

      const accepted = ctx.ask({
        type: 'decision',
        player: to,
        kind: 'confirm',
        prompt: `Accept deal "${dealId}" from ${from}?`,
      })

      if (accepted) {
        const deal: ActiveDeal = {
          dealId,
          from,
          to,
          terms,
          proposedAt: ctx.state.log.length,
        }
        ctx.emit({
          type: 'deal_accepted',
          payload: { deal },
        })
      } else {
        ctx.emit({
          type: 'deal_rejected',
          payload: { dealId, from, to },
        })
      }

      return !!accepted
    },
  })

  definePrimitive({
    name: 'settle_deals',
    params: {},
    returns: { kind: 'any' },
    run(ctx) {
      for (const deal of [...ctx.state.activeDeals]) {
        ctx.emit({
          type: 'deal_settled',
          payload: { dealId: deal.dealId, from: deal.from, to: deal.to, terms: deal.terms },
        })
      }
    },
  })
}
