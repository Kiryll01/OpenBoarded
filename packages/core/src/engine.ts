/**
 * Engine entry point (DECISIONS.md D5 — The pipeline).
 *
 * createEngine() takes a validated GameDefinition and returns an Engine.
 * Pause/resume uses replay: on each answer we restore the pre-effect
 * snapshot and re-run the AST, feeding recorded answers (DECISIONS.md D7).
 */

import type { Effect, Entity } from './types/concepts.js'
import type { GameDefinition, GameState, PlayerView, SpaceView } from './types/state.js'
import type { DecisionAnswer, DecisionRequest } from './types/decisions.js'
import type { GameEvent } from './types/events.js'
import type { Winner } from './types/winner.js'
import { emptyDefinition } from './definition.js'
import { EventLog } from './events/log.js'
import { parseEffect } from './parser/index.js'
import { checkEffect } from './checker/index.js'
import { evalEffect } from './interpreter/eval.js'
import { FizzleSignal, PauseError } from './interpreter/signals.js'
import { SeededRng } from './rng.js'
import { cloneState } from './state/clone.js'
import { computeStat } from './stats.js'
import { evaluateEndCondition } from './end-condition/evaluate.js'
import './primitives/builtins.js'

export interface Engine {
  startGame(players: { id: string; name: string }[], seed?: string): EngineResult
  submitAnswer(answer: DecisionAnswer): EngineResult
  getState(): GameState
  getView(playerId: string): PlayerView

  /** Run (or re-run) an effect until the next pause or completion. */
  runEffect(effect: string | Effect, actor: string): EngineResult
  addEntity(entity: Entity): void
  setBinding(name: string, value: unknown): void
  getStat(targetId: string, statId: string): number
  emitCustom(name: string, payload?: Record<string, unknown>): EngineResult

  /** Signal that the next runEffect call is for an undoable action. Saves a checkpoint. */
  markNextEffectUndoable(): void
  /** Restore state to before the last undoable action. Throws if no checkpoint exists. */
  undoLastAction(): EngineResult
}

export interface EngineResult {
  events: GameEvent[]
  pendingDecision: DecisionRequest | null
  ended: boolean
  winner: Winner | null
  fizzled?: boolean
  /** Return value of the last completed effect (queries, rolls, …). */
  value?: unknown
}

export interface SandboxSpec {
  id?: string
  name?: string
  seed?: string
  players: { id: string; name: string }[]
  entities?: Entity[]
  bindings?: Record<string, unknown>
}

export function createEngine(definition: GameDefinition): Engine {
  return new EngineImpl(definition)
}

export function createSandbox(spec: SandboxSpec): Engine {
  const definition = emptyDefinition({
    id: spec.id ?? 'sandbox',
    name: spec.name ?? 'Sandbox',
  })
  const engine = createEngine(definition)
  engine.startGame(spec.players, spec.seed)
  for (const entity of spec.entities ?? []) engine.addEntity(entity)
  for (const [name, value] of Object.entries(spec.bindings ?? {})) {
    engine.setBinding(name, value)
  }
  return engine
}

interface EffectSnapshot {
  state: GameState
  rng: number
}

class EngineImpl implements Engine {
  private state: GameState
  private readonly log: EventLog
  private rng: SeededRng
  private bindings: Record<string, unknown> = {}
  private currentEffect: Effect | null = null
  private currentActor: string | null = null
  private snapshot: EffectSnapshot | null = null
  private recorded: unknown[] = []
  private started = false
  private _undoPending = false
  private _undoCheckpoint: EffectSnapshot | null = null

  constructor(private readonly definition: GameDefinition) {
    this.rng = new SeededRng('0')
    this.state = this.blankState('0')
    this.log = new EventLog(this.state)
  }

  startGame(players: { id: string; name: string }[], seed = '0'): EngineResult {
    this.rng = new SeededRng(seed)
    this.state = this.blankState(seed)
    this.state.players = players.map((p) => ({ ...p, kind: 'human' as const }))
    this.log.rebind(this.state)
    this.started = true
    this.log.emit({
      type: 'game_started',
      payload: { seed, players: players.map((p) => p.id) },
    })
    return this.result()
  }

  addEntity(entity: Entity): void {
    this.ensureStarted()
    this.log.emit({ type: 'entity_created', payload: { entity: { ...entity, tags: [...entity.tags], props: { ...entity.props } } } })
  }

  setBinding(name: string, value: unknown): void {
    this.bindings[name] = value
  }

  getStat(targetId: string, statId: string): number {
    return computeStat(this.state, targetId, statId)
  }

  emitCustom(name: string, payload: Record<string, unknown> = {}): EngineResult {
    this.ensureStarted()
    this.log.emit({
      type: `custom:${name}`,
      payload,
    })
    return this.result()
  }

  runEffect(effect: string | Effect, actor: string): EngineResult {
    this.ensureStarted()
    const node = typeof effect === 'string' ? parseEffect(effect) : effect
    const errors = checkEffect(node).filter((d) => d.severity === 'error')
    if (errors.length > 0) {
      const first = errors[0]!
      const hint = first.suggestion ? ` ${first.suggestion}` : ''
      throw new Error(`${first.message}${hint}`)
    }
    this.currentEffect = node
    this.currentActor = actor
    this.recorded = []
    if (this._undoPending) {
      this._undoCheckpoint = { state: cloneState(this.state), rng: this.rng.getState() }
      this._undoPending = false
    } else {
      this._undoCheckpoint = null
    }
    this.snapshot = { state: cloneState(this.state), rng: this.rng.getState() }
    return this.continueEffect()
  }

  markNextEffectUndoable(): void {
    this._undoPending = true
  }

  undoLastAction(): EngineResult {
    if (!this._undoCheckpoint) {
      throw new Error('No undoable action to undo')
    }
    const { state, rng } = this._undoCheckpoint
    this.state = cloneState(state)
    this.rng.setState(rng)
    this.log.rebind(this.state)
    this._undoCheckpoint = null
    this.currentEffect = null
    this.currentActor = null
    this.snapshot = null
    this.recorded = []
    return this.result()
  }

  submitAnswer(answer: DecisionAnswer): EngineResult {
    this.ensureStarted()
    const pending = this.state.pendingDecision
    if (!pending) throw new Error('No pending decision')
    if (answer.id !== pending.id) {
      throw new Error(`Answer id "${answer.id}" does not match pending decision "${pending.id}"`)
    }
    if (answer.player !== pending.player) {
      throw new Error(`Answer player "${answer.player}" does not match pending decision "${pending.player}"`)
    }
    this.recorded.push(answer.value)
    return this.continueEffect()
  }

  getState(): GameState {
    return this.state
  }

  getView(playerId: string): PlayerView {
    const spaces: Record<string, SpaceView> = {}
    for (const [id, space] of this.state.spaces) {
      const def = this.definition.spaceDefinitions.find((s) => s.id === id)
      const visibility = def?.visibility ?? 'public'
      const hidden = visibility === 'hidden' || (visibility === 'owner' && def?.owner !== playerId)
      spaces[id] = {
        id,
        count: space.entities.length,
        entities: space.entities.map((eid) => {
          const entity = this.state.entities.get(eid)
          if (!entity) {
            return { id: eid, revealed: false, props: {}, type: 'unknown' }
          }
          return {
            id: eid,
            revealed: !hidden,
            props: hidden ? {} : { ...entity.props },
            type: entity.type,
          }
        }),
      }
    }
    return {
      forPlayer: playerId,
      players: this.state.players.map((p) => ({
        id: p.id,
        name: p.name,
        stats: {},
      })),
      spaces,
      openWindows: this.state.openWindows.map((w) => w.windowId),
      pendingDecision:
        this.state.pendingDecision?.player === playerId ? this.state.pendingDecision : null,
      flowState: this.state.flowState,
      ended: this.state.ended,
      winner: this.state.winner,
    }
  }

  private continueEffect(): EngineResult {
    const effect = this.currentEffect
    const actor = this.currentActor
    const snapshot = this.snapshot
    if (!effect || !actor || !snapshot) {
      throw new Error('No effect in progress')
    }

    this.state = cloneState(snapshot.state)
    this.rng.setState(snapshot.rng)
    this.log.rebind(this.state)
    this.state.pendingDecision = null

    try {
      const value = evalEffect(effect, {
        state: this.state,
        definition: this.definition,
        actor,
        bindings: this.bindings,
        log: this.log,
        rng: this.rng,
        recorded: this.recorded,
        askIndex: { n: 0 },
      })
      this.commitDecisions()
      evaluateEndCondition({
        state: this.state,
        definition: this.definition,
        actor,
        bindings: this.bindings,
        log: this.log,
        rng: this.rng,
      })
      this.currentEffect = null
      this.currentActor = null
      this.snapshot = null
      this.recorded = []
      return { ...this.result(), value }
    } catch (err) {
      if (err instanceof PauseError) {
        this.state = cloneState(snapshot.state)
        this.rng.setState(snapshot.rng)
        this.log.rebind(this.state)
        this.state.pendingDecision = err.request
        this.log.emit({
          type: 'decision_requested',
          payload: {
            id: err.request.id,
            player: err.request.player,
            kind: err.request.kind,
            prompt: err.request.prompt,
          },
        })
        return this.result()
      }
      if (err instanceof FizzleSignal) {
        this.currentEffect = null
        this.currentActor = null
        this.snapshot = null
        this.recorded = []
        return { ...this.result(), fizzled: true }
      }
      throw err
    }
  }

  private commitDecisions(): void {
    const actor = this.currentActor ?? ''
    for (let i = 0; i < this.recorded.length; i++) {
      const id = `d${i + 1}`
      const value = this.recorded[i]
      this.state.decisionLog.push({
        decisionId: id,
        player: actor,
        answer: value,
        tick: this.state.log.length,
      })
      this.log.emit({
        type: 'decision_answered',
        payload: { id, player: actor, value },
      })
    }
  }

  private result(): EngineResult {
    return {
      events: this.log.drain(),
      pendingDecision: this.state.pendingDecision,
      ended: this.state.ended,
      winner: this.state.winner,
    }
  }

  private ensureStarted(): void {
    if (!this.started) throw new Error('Game has not started. Call startGame() first.')
  }

  private blankState(seed: string): GameState {
    return {
      gameId: `${this.definition.id}:${seed}`,
      definitionId: this.definition.id,
      seed,
      players: [],
      entities: new Map(),
      spaces: new Map(),
      modifiers: [],
      ruleOverrides: [],
      flowState: {
        phase: 'main',
        round: 1,
        turn: 1,
        activePlayer: '',
        stepIndex: 0,
        direction: 1,
        skips: 0,
        subflow: null,
      },
      openWindows: [],
      activeDeals: [],
      log: [],
      decisionLog: [],
      pendingDecision: null,
      ended: false,
      winner: null,
    }
  }
}
