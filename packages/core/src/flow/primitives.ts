/**
 * Flow-control builtins. Registered from this module so pack YAML can call
 * `start(subflow, …)`, `end_game(winner)`, and turn-order mutations
 * (`skip`, `reverse`, `last_round`) without depending on builtins.ts edits.
 */

import { registerEventStrategy } from '../events/apply.js'
import { definePrimitive, getPrimitive } from '../primitives/registry.js'
import { asNumber, asString } from '../primitives/values.js'
import { normalizeWinner } from '../end-condition/evaluate.js'
import '../primitives/builtins.js'

let turnOrderEventsRegistered = false

function registerTurnOrderEvents(): void {
  if (turnOrderEventsRegistered) return
  turnOrderEventsRegistered = true

  registerEventStrategy('custom:turn_skipped', (state, payload) => {
    const n = typeof payload['n'] === 'number' ? payload['n'] : 1
    state.flowState.skips += Math.max(0, Math.floor(n))
  })

  registerEventStrategy('custom:direction_reversed', (state, _payload) => {
    const dir = state.flowState.direction === 0 ? 1 : state.flowState.direction
    state.flowState.direction = -dir
  })

  registerEventStrategy('custom:last_round_triggered', (state, payload) => {
    const n = Math.max(0, Math.floor(typeof payload['n'] === 'number' ? payload['n'] : 0))
    // A countdown already running can be shortened, never extended.
    const current = state.flowState.remainingTurns
    if (current === undefined || n < current) state.flowState.remainingTurns = n
  })
}

export function registerFlowPrimitives(): void {
  registerTurnOrderEvents()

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
            : Array.isArray(raw)
              ? normalizeWinner(raw)
              : asString(raw)
        ctx.emit({
          type: 'game_ended',
          payload: { winner },
        })
        return winner
      },
    })
  }

  // --- Turn-order mutations (BOO-155) ----------------------------------------

  if (!getPrimitive('skip')) {
    definePrimitive({
      name: 'skip',
      params: {
        n: { type: { kind: 'number' }, optional: true, default: 1 },
      },
      returns: { kind: 'number' },
      run(ctx, args) {
        const n = args['n'] === undefined ? 1 : asNumber(args['n'])
        const seats = Math.max(0, Math.floor(n))
        ctx.emit({ type: 'custom:turn_skipped', payload: { n: seats } })
        return seats
      },
    })
  }

  if (!getPrimitive('reverse')) {
    definePrimitive({
      name: 'reverse',
      params: {},
      returns: { kind: 'number' },
      run(ctx) {
        ctx.emit({ type: 'custom:direction_reversed', payload: {} })
        const dir = ctx.state.flowState.direction === 0 ? 1 : ctx.state.flowState.direction
        // Emit applies after return; report the post-flip value.
        return -dir
      },
    })
  }

  if (!getPrimitive('last_round')) {
    definePrimitive({
      name: 'last_round',
      params: {
        n: { type: { kind: 'number' } },
      },
      returns: { kind: 'number' },
      run(ctx, args) {
        const n = Math.max(0, Math.floor(asNumber(args['n'])))
        ctx.emit({ type: 'custom:last_round_triggered', payload: { n } })
        return n
      },
    })
  }
}

registerFlowPrimitives()
