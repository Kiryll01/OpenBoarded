/**
 * Generator-backed Playable: packs yield DecisionRequest, core drives pause/resume.
 * Game rules stay in the pack; this is only the decision protocol.
 */

import { SeededRng } from '../rng.js'
import type { DecisionAnswer, DecisionOption, DecisionRequest } from '../types/decisions.js'
import type { Winner } from '../types/winner.js'
import { formatWinner } from '../types/winner.js'
import type { DriveResult, Playable } from './session.js'

export interface Seat {
  id: string
  name: string
  kind: 'human' | 'bot'
}

export interface GeneratorGameOptions {
  seed: string
  players: Seat[]
}

export interface SessionState {
  players: Seat[]
  winner: Winner | null
  ended: boolean
  log: string[]
}

export function option(
  value: unknown,
  label: string,
  disabled = false,
  reason?: string,
  weight?: number,
): DecisionOption {
  const opt: DecisionOption = { value, label }
  if (disabled) opt.disabled = true
  if (reason !== undefined) opt.reason = reason
  if (weight !== undefined) opt.weight = weight
  return opt
}

export function matchOption(options: DecisionOption[], raw: unknown): DecisionOption | undefined {
  if (raw && typeof raw === 'object' && 'op' in (raw as object)) {
    return options.find((o) => JSON.stringify(o.value) === JSON.stringify(raw))
  }
  if (typeof raw === 'number' && options[raw] && !options[raw]!.disabled) return options[raw]
  if (typeof raw === 'string') {
    const byLabel = options.find((o) => !o.disabled && o.label === raw)
    if (byLabel) return byLabel
    const asIndex = Number(raw)
    if (Number.isInteger(asIndex) && asIndex >= 1 && asIndex <= options.length) {
      const opt = options[asIndex - 1]
      if (opt && !opt.disabled) return opt
    }
  }
  return undefined
}

function isAnswer(v: unknown): v is DecisionAnswer {
  return Boolean(v && typeof v === 'object' && (v as DecisionAnswer).type === 'answer')
}

export abstract class GeneratorGame<TView> implements Playable<TView> {
  readonly rng: SeededRng
  readonly players: Seat[]
  readonly log: string[] = []
  ended = false
  winner: Winner | null = null

  private seq = 0
  private gen: Generator<DecisionRequest, void, unknown> | null = null
  private pending: DecisionRequest | null = null

  constructor(opts: GeneratorGameOptions) {
    if (opts.players.length < 2) throw new Error('Need at least two players')
    this.rng = new SeededRng(opts.seed)
    this.players = opts.players
  }

  get state(): SessionState {
    return {
      players: this.players,
      winner: this.winner,
      ended: this.ended,
      log: this.log,
    }
  }

  start(): DriveResult {
    this.gen = this.play()
    return this.step(undefined)
  }

  submit(answer: DecisionAnswer | unknown): DriveResult {
    const value = isAnswer(answer) ? answer.value : answer
    if (this.pending && isAnswer(answer)) {
      if (answer.id !== this.pending.id) {
        throw new Error(`Answer id "${answer.id}" does not match pending "${this.pending.id}"`)
      }
      if (answer.player !== this.pending.player) {
        throw new Error(`Answer player "${answer.player}" does not match pending "${this.pending.player}"`)
      }
    }
    return this.step(value)
  }

  abstract view(playerId: string): TView
  protected abstract play(): Generator<DecisionRequest, void, unknown>

  protected note(line: string): void {
    this.log.push(line)
  }

  protected finish(winner: Winner | null): void {
    this.ended = true
    this.winner = winner
    if (winner?.kind === 'all') {
      this.note('All players win.')
    } else if (winner?.kind === 'draw') {
      this.note('Draw.')
    } else if (winner?.kind === 'team') {
      const names = winner.ids.map((id) => this.players.find((p) => p.id === id)?.name ?? id)
      this.note(`Team (${names.join(', ')}) wins.`)
    } else if (winner?.kind === 'player' && winner.ids.length > 0) {
      const names = winner.ids.map((id) => this.players.find((p) => p.id === id)?.name ?? id)
      this.note(`${names.join(', ')} wins.`)
    } else if (winner) {
      this.note(`${formatWinner(winner)} wins.`)
    } else {
      this.note('No winner.')
    }
  }

  protected shuffle<T>(items: T[]): T[] {
    const a = [...items]
    for (let i = a.length - 1; i > 0; i--) {
      const j = this.rng.randomInt(0, i)
      const tmp = a[i]!
      a[i] = a[j]!
      a[j] = tmp
    }
    return a
  }

  protected *ask(
    playerId: string,
    prompt: string,
    options: DecisionOption[],
  ): Generator<DecisionRequest, unknown, unknown> {
    const selectable = options.filter((o) => !o.disabled)
    if (selectable.length === 0) {
      throw new Error(`No legal options for ${prompt}`)
    }
    const id = `d${++this.seq}`
    const request: DecisionRequest = {
      type: 'decision',
      id,
      player: playerId,
      kind: 'chooseOne',
      prompt,
      options,
    }
    for (;;) {
      const raw = yield request
      const matched = matchOption(selectable, raw)
      if (matched) return matched.value
    }
  }

  private step(value: unknown): DriveResult {
    if (!this.gen) throw new Error('Game has not started')
    const result = this.gen.next(value)
    if (result.done) {
      this.pending = null
      this.ended = true
      return this.result()
    }
    this.pending = result.value
    return this.result()
  }

  private result(): DriveResult {
    return {
      pendingDecision: this.pending,
      ended: this.ended,
      winner: this.winner,
      log: this.log,
    }
  }
}
