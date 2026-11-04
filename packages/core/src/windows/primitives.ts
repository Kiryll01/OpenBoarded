/**
 * `open_window(name)` — push a window frame on the LIFO stack (D21).
 *
 * Callable from flow YAML or any effect. The FlowGame interpreter then asks the
 * eligible seats, in priority order, to act or pass until the top frame closes.
 * A window name with no definition opens with defaults: open to all players,
 * closes on all-pass.
 */

import type { Window } from '../types/concepts.js'
import { definePrimitive, getPrimitive, type PrimitiveContext } from '../primitives/registry.js'
import { asString } from '../primitives/values.js'

/** Seats eligible for `def`, in priority order starting from the actor. */
export function resolveWindowAudience(
  ctx: PrimitiveContext,
  def: Window | undefined,
): string[] {
  const active = ctx.state.players.filter((p) => p.status === 'active').map((p) => p.id)
  const at = active.indexOf(ctx.actor)
  const ordered = at < 0 ? active : [...active.slice(at), ...active.slice(0, at)]
  const openTo = def?.openTo ?? 'all_players'
  if (openTo === 'all_players') return ordered
  if (openTo === 'current_player') return at < 0 ? [] : [ctx.actor]
  if (openTo === 'opponents') return ordered.filter((id) => id !== ctx.actor)
  // Dynamic audience: an expression evaluating to a list of seat ids / entities.
  const value = ctx.eval(openTo)
  if (!Array.isArray(value)) return ordered
  const ids = value
    .map((v) =>
      typeof v === 'string'
        ? v
        : v && typeof v === 'object' && typeof (v as { id?: unknown }).id === 'string'
          ? (v as { id: string }).id
          : '',
    )
    .filter((id) => id !== '')
  return ordered.filter((id) => ids.includes(id))
}

export function registerWindowPrimitives(): void {
  if (getPrimitive('open_window')) return

  definePrimitive({
    name: 'open_window',
    params: {
      name: { type: { kind: 'string' } },
    },
    returns: { kind: 'string' },
    run(ctx, args) {
      const name = asString(args['name'])
      const def = ctx.definition.windowDefinitions.find((w) => w.id === name)
      const eligible = resolveWindowAudience(ctx, def)
      ctx.emit({
        type: 'window_opened',
        payload: {
          name,
          eligible,
          closesWhen: def?.closesWhen ?? 'all_pass',
          priority: eligible[0] ?? '',
          opener: ctx.actor,
        },
      })
      return name
    },
  })
}

registerWindowPrimitives()
