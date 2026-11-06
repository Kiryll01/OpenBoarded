/**
 * Storyteller / npc actor (D23).
 *
 * A storyteller is not a seat: it is absent from `state.players`, turn order,
 * decision routing and player views. It listens for flow boundaries and engine
 * events, rolls each flow's chance, runs the flow's effect with itself as the
 * actor, and answers any decision that effect raises from its declared policy
 * (random or scripted). It never wins unless a pack effect says so
 * (e.g. `end_game(disease)`).
 */

import type { Engine, EngineResult } from '../engine.js'
import type { DecisionRequest } from '../types/decisions.js'
import type { Effect, Expression, Storyteller, StorytellerFlow } from '../types/concepts.js'
import type { GameEvent } from '../types/events.js'
import { definePrimitive, getPrimitive } from '../primitives/registry.js'
import { asString } from '../primitives/values.js'
import { SeededRng } from '../rng.js'
import type { StorytellerBrain } from '../play/actors.js'

// ---------------------------------------------------------------------------
// `fire_trigger(name)` — emit `custom:<name>` so triggers (and storyteller
// flows) listening for it run. This is how a flow "fires a trigger".
// ---------------------------------------------------------------------------

if (!getPrimitive('fire_trigger')) {
  definePrimitive({
    name: 'fire_trigger',
    params: { name: { type: { kind: 'string' } } },
    returns: { kind: 'string' },
    openArgs: true,
    run(ctx, args) {
      const name = asString(args['name'])
      // Extra named args (`fire_trigger(outbreak, city: c)`) ride along as payload.
      const { name: _name, ...extra } = args
      ctx.emit({ type: `custom:${name}`, payload: { ...extra, source: ctx.actor } })
      return name
    },
  })
}

// ---------------------------------------------------------------------------
// Flow boundaries
// ---------------------------------------------------------------------------

export type FlowBoundary =
  | 'phase_started'
  | 'round_started'
  | 'round_ended'
  | 'turn_started'
  | 'turn_ended'

const BOUNDARY_ALIASES: Record<string, FlowBoundary> = {
  phase_started: 'phase_started',
  phase_start: 'phase_started',
  round_started: 'round_started',
  round_start: 'round_started',
  round_ended: 'round_ended',
  round_end: 'round_ended',
  turn_started: 'turn_started',
  turn_start: 'turn_started',
  player_turn_start: 'turn_started',
  turn_ended: 'turn_ended',
  turn_end: 'turn_ended',
  player_turn_end: 'turn_ended',
}

/** Does a flow's `on` name match an observed event name? */
export function matchesEvent(on: string, eventName: string): boolean {
  const boundary = BOUNDARY_ALIASES[on]
  if (boundary) return boundary === eventName
  return on === eventName || `custom:${on}` === eventName
}

// ---------------------------------------------------------------------------
// Runner
// ---------------------------------------------------------------------------

export interface StorytellerHost {
  engine: Engine
  seed: string
  /** Pack-supplied decider; replaces the declared `policy` when present. */
  brain?: StorytellerBrain
  note(line: string): void
  /** Log a completed storyteller run (e.g. a `game_ended` it caused). */
  logResult(result: EngineResult): void
  /** Evaluate a `when` expression with the storyteller as actor. */
  evalExpr(expr: Expression, actor: string): unknown
}

interface Job {
  flow: StorytellerFlow
  eventName: string
  /** Flows that (transitively) caused this job; blocks self-feeding loops. */
  chain: StorytellerFlow[]
}

const MAX_JOBS_PER_DRAIN = 1000

export class StorytellerRunner {
  private readonly rng: SeededRng
  private readonly queue: Job[] = []
  private scriptIndex = 0
  private draining = false

  constructor(
    private readonly storyteller: Storyteller,
    private readonly host: StorytellerHost,
  ) {
    this.rng = new SeededRng(`${host.seed}:storyteller:${storyteller.id}`)
  }

  get id(): string {
    return this.storyteller.id
  }

  /** Queue flows for engine events from one *completed* effect run. */
  observe(events: GameEvent[], chain: StorytellerFlow[] = []): void {
    for (const event of events) this.enqueue(event.type, chain)
  }

  /** Queue flows for a flow boundary, then run everything queued. */
  fire(boundary: FlowBoundary): void {
    this.enqueue(boundary, [])
    this.drain()
  }

  hasPending(): boolean {
    return this.queue.length > 0
  }

  /** Run queued jobs in order. Safe to call when empty or re-entrantly. */
  drain(): void {
    if (this.draining) return
    this.draining = true
    try {
      let ran = 0
      while (this.queue.length > 0) {
        if (++ran > MAX_JOBS_PER_DRAIN) {
          this.queue.length = 0
          throw new Error(
            `Storyteller "${this.id}" exceeded ${MAX_JOBS_PER_DRAIN} flow runs in one pass (runaway trigger chain?)`,
          )
        }
        const job = this.queue.shift()!
        this.runJob(job)
        if (this.host.engine.getState().ended) {
          this.queue.length = 0
          return
        }
      }
    } finally {
      this.draining = false
    }
  }

  private enqueue(eventName: string, chain: StorytellerFlow[]): void {
    for (const flow of this.storyteller.flows) {
      if (!matchesEvent(flow.on, eventName)) continue
      if (chain.includes(flow)) continue
      this.queue.push({ flow, eventName, chain })
    }
  }

  private runJob(job: Job): void {
    const { flow } = job
    const id = this.id
    if (flow.when && !isTruthy(this.host.evalExpr(flow.when, id))) return
    if (flow.chance < 100 && this.rng.random() * 100 >= flow.chance) return

    const effect = flow.table ? this.pickFromTable(flow) : flow.do
    if (!effect) return

    this.host.note(`${this.storyteller.name ?? id} acts (${job.eventName})`)
    const engine = this.host.engine
    let result = engine.runEffect(effect, id)
    while (result.pendingDecision) {
      const request = result.pendingDecision
      if (request.player !== id) {
        throw new Error(
          `Storyteller "${id}" effect asked "${request.player}" to decide ("${request.prompt}"); ` +
            'storyteller flows may only make storyteller decisions',
        )
      }
      result = engine.submitAnswer({
        type: 'answer',
        id: request.id,
        player: id,
        value: this.answer(request),
      })
    }
    // Only the completed run's events count: paused runs are replayed.
    this.host.logResult(result)
    this.observe(result.events, [...job.chain, flow])
  }

  private pickFromTable(flow: StorytellerFlow): Effect | null {
    const table = flow.table ?? []
    const total = table.reduce((n, e) => n + e.weight, 0)
    if (total <= 0) return null
    let roll = this.rng.random() * total
    for (const entry of table) {
      if (roll < entry.weight) return entry.do
      roll -= entry.weight
    }
    return table[table.length - 1]!.do
  }

  // -- Policy -----------------------------------------------------------------

  private answer(request: DecisionRequest): unknown {
    if (this.host.brain) return this.host.brain.decide(this.host.engine.getState(), request)
    const policy = this.storyteller.policy
    const scripted =
      policy.kind === 'scripted' && this.scriptIndex < policy.script.length
        ? { value: policy.script[this.scriptIndex++] }
        : null
    const random = policy.kind === 'random' || (policy.kind === 'scripted' && policy.fallback === 'random')

    if (request.kind === 'chooseMany') return this.answerMany(request, scripted, random)

    const options = (request.options ?? []).filter((o) => !o.disabled)
    if (options.length > 0) {
      if (scripted) {
        const hit = matchScripted(options, scripted.value)
        if (hit) return hit.value
      }
      return random ? options[this.rng.randomInt(0, options.length - 1)]!.value : options[0]!.value
    }

    switch (request.kind) {
      case 'confirm':
        return scripted ? Boolean(scripted.value) : true
      case 'chooseNumber': {
        const lo = request.range?.lo ?? request.min ?? 0
        const hi = request.range?.hi ?? request.max ?? lo
        if (scripted && typeof scripted.value === 'number') return scripted.value
        return random ? this.rng.randomInt(lo, hi) : lo
      }
      default:
        throw new Error(
          `Storyteller "${this.id}" cannot answer a "${request.kind}" decision without options ("${request.prompt}")`,
        )
    }
  }

  private answerMany(
    request: DecisionRequest,
    scripted: { value: unknown } | null,
    random: boolean,
  ): unknown[] {
    const options = (request.options ?? []).filter((o) => !o.disabled)
    const min = Math.max(0, request.min ?? 1)
    const max = Math.min(options.length, Math.max(min, request.max ?? options.length))
    if (scripted && Array.isArray(scripted.value)) {
      const picked: unknown[] = []
      for (const item of scripted.value) {
        const hit = matchScripted(options, item)
        if (hit && !picked.includes(hit.value)) picked.push(hit.value)
      }
      if (picked.length >= min && picked.length <= max) return picked
    }
    const count = random ? this.rng.randomInt(Math.min(min, max), max) : Math.min(min, max)
    const pool = [...options]
    const out: unknown[] = []
    for (let i = 0; i < count; i++) {
      const k = random ? this.rng.randomInt(0, pool.length - 1) : 0
      out.push(pool.splice(k, 1)[0]!.value)
    }
    return out
  }
}

function matchScripted<T extends { value: unknown; label: string }>(
  options: T[],
  wanted: unknown,
): T | undefined {
  const key = JSON.stringify(wanted)
  return (
    options.find((o) => JSON.stringify(o.value) === key) ??
    options.find((o) => o.label === wanted)
  )
}

function isTruthy(value: unknown): boolean {
  return !(value === false || value === 0 || value === '' || value === null || value === undefined)
}
