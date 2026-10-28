/**
 * Flow-control builtins. Registered from this module so pack YAML can call
 * `start(subflow, …)` and `end_game(winner)` without depending on builtins.ts edits.
 */

import { definePrimitive, getPrimitive } from '../primitives/registry.js'
import { asString } from '../primitives/values.js'
import '../primitives/builtins.js'

export function registerFlowPrimitives(): void {
  if (!getPrimitive('start')) {
    definePrimitive({
      name: 'start',
      params: {
        kind: { type: { kind: 'string' } },
        name: { type: { kind: 'string' } },
      },
      returns: { kind: 'any' },
      run(ctx, args) {
        const kind = asString(args['kind'])
        if (kind !== 'subflow') {
          throw new Error(`start: unsupported kind "${kind}" (expected subflow)`)
        }
        const name = asString(args['name'])
        const subArgs: Record<string, unknown> = {}
        for (const [key, value] of Object.entries(args)) {
          if (key === 'kind' || key === 'name') continue
          subArgs[key] = value
        }
        ctx.emit({
          type: 'subflow_started',
          payload: {
            name,
            args: subArgs,
            resumeStepIndex: ctx.state.flowState.stepIndex,
          },
        })
        return name
      },
    })
  }

  if (!getPrimitive('end_game')) {
    definePrimitive({
      name: 'end_game',
      params: {
        winner: { type: { kind: 'any' }, optional: true },
      },
      returns: { kind: 'any' },
      run(ctx, args) {
        const raw = args['winner']
        const winner =
          raw === undefined || raw === null || raw === false
            ? null
            : asString(raw)
        ctx.emit({
          type: 'game_ended',
          payload: { winner },
        })
        return winner
      },
    })
  }
}

registerFlowPrimitives()
