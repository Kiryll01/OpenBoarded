/**
 * Generic “play this pack until it ends” loop.
 * Games implement Playable; clients implement Controller. No genre knowledge.
 */

import type { DecisionAnswer, DecisionRequest } from '../types/decisions.js'
import type { Winner } from '../types/winner.js'

export interface DriveResult {
  pendingDecision: DecisionRequest | null
  ended: boolean
  winner: Winner | null
  log: string[]
}

export interface Playable<TView = unknown> {
  start(): DriveResult
  submit(answer: DecisionAnswer | unknown): DriveResult
  view(playerId: string): TView
  /**
   * Optional richer view for bots (D20): the player's own view plus legal
   * actions and any pack-declared extras. Never exposes hidden information
   * unless the pack opts in.
   */
  botView?(playerId: string): TView
}

export interface Controller<TView = unknown, TValue = unknown> {
  decide(view: TView, request: DecisionRequest): TValue | Promise<TValue>
  /** Ask the game for its richer bot view instead of the plain player view. */
  richView?: boolean
}

function viewFor<TView>(
  game: Playable<TView>,
  controller: Controller<TView, unknown>,
  playerId: string,
): TView {
  return controller.richView && game.botView ? game.botView(playerId) : game.view(playerId)
}

export interface DriveHooks<TView = unknown, TValue = unknown> {
  onDecision?: (view: TView, request: DecisionRequest, value: TValue) => void
  maxDecisions?: number
}

export async function drive<TView, TValue>(
  game: Playable<TView>,
  controllers: Record<string, Controller<TView, TValue>>,
  hooks: DriveHooks<TView, TValue> = {},
): Promise<DriveResult> {
  let result = game.start()
  let n = 0
  const cap = hooks.maxDecisions ?? 4000
  while (result.pendingDecision) {
    n += 1
    if (n > cap) throw new Error(`Decision cap (${cap}) exceeded`)
    const request = result.pendingDecision
    const controller = controllers[request.player]
    if (!controller) throw new Error(`No controller for ${request.player}`)
    const view = viewFor(game, controller, request.player)
    const value = await controller.decide(view, request)
    hooks.onDecision?.(view, request, value)
    result = game.submit({
      type: 'answer',
      id: request.id,
      player: request.player,
      value,
    })
  }
  return result
}

export function driveSync<TView, TValue>(
  game: Playable<TView>,
  controllers: Record<string, Controller<TView, TValue>>,
  hooks: DriveHooks<TView, TValue> = {},
): DriveResult {
  let result = game.start()
  let n = 0
  const cap = hooks.maxDecisions ?? 4000
  while (result.pendingDecision) {
    n += 1
    if (n > cap) throw new Error(`Decision cap (${cap}) exceeded`)
    const request = result.pendingDecision
    const controller = controllers[request.player]
    if (!controller) throw new Error(`No controller for ${request.player}`)
    const view = viewFor(game, controller, request.player)
    const value = controller.decide(view, request)
    if (value instanceof Promise) throw new Error('Use drive() for async controllers')
    hooks.onDecision?.(view, request, value)
    result = game.submit({
      type: 'answer',
      id: request.id,
      player: request.player,
      value,
    })
  }
  return result
}

export function driveUntil<TView, TValue, TGame extends Playable<TView>>(
  game: TGame,
  controllers: Record<string, Controller<TView, TValue>>,
  predicate: (game: TGame) => boolean,
  cap = 400,
): DriveResult {
  let result = game.start()
  let n = 0
  while (result.pendingDecision && n < cap && !predicate(game)) {
    n += 1
    const request = result.pendingDecision
    const controller = controllers[request.player]
    if (!controller) throw new Error(`No controller for ${request.player}`)
    const view = viewFor(game, controller, request.player)
    const value = controller.decide(view, request)
    if (value instanceof Promise) throw new Error('Use drive() for async controllers')
    result = game.submit({
      type: 'answer',
      id: request.id,
      player: request.player,
      value,
    })
  }
  if (!predicate(game)) {
    throw new Error(`Predicate not met in ${n} decisions`)
  }
  return result
}

export class BotController<TView = unknown, TValue = unknown> implements Controller<TView, TValue> {
  readonly richView: boolean

  private readonly decideFn: (view: TView, request: DecisionRequest) => TValue

  /** Accepts a decide function, or a bot object (its `richView` is honoured). */
  constructor(
    decider:
      | ((view: TView, request: DecisionRequest) => TValue)
      | { decide(view: TView, request: DecisionRequest): TValue; richView?: boolean },
    opts: { richView?: boolean } = {},
  ) {
    if (typeof decider === 'function') {
      this.decideFn = decider
      this.richView = opts.richView === true
    } else {
      this.decideFn = (view, request) => decider.decide(view, request)
      this.richView = opts.richView ?? decider.richView === true
    }
  }

  decide(view: TView, request: DecisionRequest): TValue {
    return this.decideFn(view, request)
  }
}

export class ScriptController<TView = unknown, TValue = unknown> implements Controller<TView, TValue> {
  constructor(
    private readonly picks: Array<(view: TView, request: DecisionRequest) => TValue | undefined>,
    private readonly fallback: (view: TView, request: DecisionRequest) => TValue,
  ) {}

  decide(view: TView, request: DecisionRequest): TValue {
    const next = this.picks.shift()
    const picked = next?.(view, request)
    if (picked !== undefined) return picked
    return this.fallback(view, request)
  }
}

/** Default bot: first enabled option. Packs should pass a smarter function. */
export function legalActionBot(_view: unknown, request: DecisionRequest): unknown {
  const options = (request.options ?? []).filter((o) => !o.disabled)
  if (options.length === 0) throw new Error(`No legal actions for: ${request.prompt}`)
  return options[0]!.value
}
