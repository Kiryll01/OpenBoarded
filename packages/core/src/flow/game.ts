/**
 * Flow interpreter: game → round → turn → step (+ named subflows).
 * Drives `choose` among legal step options / effect pauses via DecisionRequest.
 * Windows (D21): `open_window(name)` pushes a frame on the LIFO stack; while any
 * frame is open the interpreter asks the seat holding priority to act or pass.
 * Does not implement deals.
 */

import './primitives.js'
import '../windows/primitives.js'
import { PASS_ACTION_ID, isWindowTimed, windowActions } from '../windows/legal.js'
import { isWindowComplete, topWindow } from '../windows/stack.js'
import {
  evaluateCandidateActions,
  toDecisionOptions,
} from '../constraints/evaluate.js'
import { createEngine, type Engine, type EngineResult } from '../engine.js'
import { refuseOptionAnswer } from '../decision-check.js'
import { matchOption, option, type Seat } from '../play/generator.js'
import type { DriveResult, Playable } from '../play/session.js'
import type { Action, Effect, Expression, Phase, Step, SubflowDefinition } from '../types/concepts.js'
import type { DecisionAnswer, DecisionRequest } from '../types/decisions.js'
import type { ActiveWindow, GameDefinition, PlayerView, Winner } from '../types/state.js'
import { evalEffect } from '../interpreter/eval.js'
import { EventLog } from '../events/log.js'
import { SeededRng } from '../rng.js'
import { StorytellerRunner, type FlowBoundary } from '../storyteller/runner.js'
import { buildBotView, type BotView } from '../bot/view.js'
import type { Bot, StorytellerBrain } from '../play/actors.js'

export interface FlowGameOptions {
  definition: GameDefinition
  seed: string
  players: Seat[]
  /** Optional bindings available to step effects (board helpers, etc.). */
  bindings?: Record<string, unknown>
  /**
   * Extra actions a seat may play into an open window (e.g. cards in hand).
   * Only those whose `timing` equals the window name are offered. Actions
   * declared in flow step `options` with a `timing` are always included.
   */
  windowActions?: (ctx: WindowActionContext) => Action[]
  /** The pack's own bot for non-human seats; hosts read it as `game.bot`. */
  bot?: Bot<PlayerView>
  /** Decides for the non-seated storyteller; replaces the YAML `policy:` when set. */
  storyteller?: StorytellerBrain
}

export interface WindowActionContext {
  seat: string
  window: ActiveWindow
  game: FlowGame
}

type PendingKind =
  | { kind: 'engine' }
  | { kind: 'options'; step: Step; legal: Action[]; request: DecisionRequest }
  | { kind: 'window'; legal: Action[]; request: DecisionRequest }

export class FlowGame implements Playable<PlayerView> {
  readonly definition: GameDefinition
  readonly players: Seat[]
  readonly log: string[] = []
  /** The pack's own bot, if it supplied one (see `HasBot`). */
  readonly bot: Bot<PlayerView> | undefined
  private readonly storytellerBrain: StorytellerBrain | undefined
  private readonly engine: Engine
  private readonly seed: string
  private readonly initialBindings: Record<string, unknown>
  private phaseIndex = 0
  private setupDone = false
  private pending: PendingKind | null = null
  private decisionSeq = 0
  private started = false
  /** Mirror of engine bindings for `when` evaluation. */
  private bindings: Record<string, unknown>
  /** Step whose `do` is in flight (engine pause). */
  private activeStep: Step | null = null
  /** True when `activeStep` is a subflow's own step (not the step that started the subflow). */
  private activeStepInSubflow = false
  /** Option id whose effect is in flight (null for a step's own `do`). */
  private activeActionId: string | null = null
  /** True while a setup phase's `do` effect is paused on a decision. */
  private setupEffectPaused = false
  /** Window-timed actions declared in flow/subflow step options. */
  private readonly declaredWindowActions: Action[]
  private readonly windowActionProvider: ((ctx: WindowActionContext) => Action[]) | undefined
  /** Non-seated storyteller / npc actor (D23); null when the pack declares none. */
  private storyteller: StorytellerRunner | null = null

  constructor(opts: FlowGameOptions) {
    if (opts.players.length < 1) throw new Error('Need at least one player')
    this.definition = opts.definition
    this.players = opts.players
    this.seed = opts.seed
    this.initialBindings = { ...(opts.bindings ?? {}) }
    this.bindings = { ...this.initialBindings }
    this.engine = createEngine(opts.definition)
    this.windowActionProvider = opts.windowActions
    this.bot = opts.bot
    this.storytellerBrain = opts.storyteller
    this.declaredWindowActions = collectWindowTimedActions(opts.definition)
  }

  /** Expose bindings for pack helpers / tests. */
  setBinding(name: string, value: unknown): void {
    this.bindings[name] = value
    this.engine.setBinding(name, value)
  }

  get engineRef(): Engine {
    return this.engine
  }

  /** Session summary hosts read before and after play (seats are known before `start()`). */
  get state(): { players: Seat[]; winner: Winner | null; ended: boolean; log: string[] } {
    const { winner, ended } = this.engine.getState()
    return { players: this.players, winner, ended, log: this.log }
  }

  /** Who the non-seated storyteller is (see `HasStoryteller`); null when the pack declares none. */
  get storytellerInfo(): { id: string; name: string } | null {
    const st = this.definition.storyteller
    return st ? { id: st.id, name: st.name ?? st.id } : null
  }

  start(): DriveResult {
    this.engine.startGame(
      this.players.map((p) => ({ id: p.id, name: p.name })),
      this.seed,
    )
    this.bindings = { ...this.initialBindings }
    for (const [k, v] of Object.entries(this.bindings)) {
      this.engine.setBinding(k, v)
    }
    this.started = true
    this.phaseIndex = 0
    this.setupDone = false
    this.pending = null
    this.activeStep = null
    this.activeStepInSubflow = false
    this.setupEffectPaused = false
    this.decisionSeq = 0
    this.storyteller = this.definition.storyteller
      ? new StorytellerRunner(this.definition.storyteller, {
          engine: this.engine,
          seed: this.seed,
          ...(this.storytellerBrain ? { brain: this.storytellerBrain } : {}),
          note: (line) => this.note(line),
          logResult: (result) => this.logEngineEvents(result),
          evalExpr: (expr, actor) => this.evalExpr(expr, actor),
        })
      : null
    this.initFlowState()
    this.note(`Flow start: ${this.definition.name}`)
    return this.pump()
  }

  submit(answer: DecisionAnswer | unknown): DriveResult {
    if (!this.started) throw new Error('Game has not started')
    if (!this.pending) throw new Error('No pending decision')

    if (this.pending.kind === 'engine') {
      const value = isAnswer(answer) ? answer : toAnswer(this.engine.getState().pendingDecision, answer)
      const result = this.engine.submitAnswer(value)
      this.appendEngineLog(result)
      if (result.pendingDecision) {
        this.pending = { kind: 'engine' }
        return this.result(result.pendingDecision)
      }
      this.pending = null
      if (this.engine.getState().ended) return this.result(null)
      if (this.setupEffectPaused) {
        // The setup phase's `do` has now run to completion: move past it.
        this.setupEffectPaused = false
        this.phaseIndex += 1
        return this.pump()
      }
      const step = this.activeStep
      this.activeStep = null
      if (!this.activeStepInSubflow && this.engine.getState().flowState.subflow) {
        // Parent step resumes after subflow; do not advance yet.
        return this.pump()
      }
      if (step) {
        if (step.repeatUntil !== undefined && this.activeActionId !== step.repeatUntil) return this.pump()
        this.finishStep(step)
      }
      return this.pump()
    }

    if (this.pending.kind === 'window') return this.submitWindow(answer)

    // Option choose
    const { legal, request, step } = this.pending
    const raw = isAnswer(answer) ? answer.value : answer
    if (isAnswer(answer)) {
      if (answer.id !== request.id) {
        throw new Error(`Answer id "${answer.id}" does not match pending "${request.id}"`)
      }
      if (answer.player !== request.player) {
        throw new Error(`Answer player "${answer.player}" does not match pending "${request.player}"`)
      }
    }
    const matched = matchOption(
      (request.options ?? []).filter((o) => !o.disabled),
      raw,
    )
    if (!matched) refuseOptionAnswer(request, raw)
    const actionId = String(matched.value)
    const action = legal.find((a) => a.id === actionId)
    this.pending = null
    this.note(`${this.activePlayerName()} chooses ${actionId}`)
    const inSubflow = this.engine.getState().flowState.subflow !== null
    if (action?.effect) {
      this.activeStep = step
      this.activeStepInSubflow = inSubflow
      this.activeActionId = actionId
      if (action.undoable) this.engine.markNextEffectUndoable()
      const run = this.runEffect(action.effect)
      if (run.pendingDecision) {
        this.pending = { kind: 'engine' }
        return this.result(run.pendingDecision)
      }
      this.activeStep = null
      if (this.engine.getState().ended) return this.result(null)
      if (!inSubflow && this.engine.getState().flowState.subflow) {
        return this.pump()
      }
    }
    // A repeating step stays open until its closing option is chosen.
    if (step.repeatUntil !== undefined && actionId !== step.repeatUntil) return this.pump()
    this.finishStep(step)
    return this.pump()
  }

  view(playerId: string): PlayerView {
    return this.engine.getView(playerId)
  }

  /**
   * Richer view for bots (D20): this player's view + legal actions + the
   * pack's declared `bot.view` extras. Hidden info only if the pack opts in.
   */
  botView(playerId: string): BotView {
    const request =
      this.pending?.kind === 'options'
        ? this.pending.request
        : this.engine.getState().pendingDecision
    return buildBotView(
      { state: this.engine.getState(), definition: this.definition, bindings: this.bindings },
      playerId,
      request,
    )
  }

  /** Test helper: current flow cursor. */
  get flowState() {
    return this.engine.getState().flowState
  }

  // ---------------------------------------------------------------------------
  // Pump
  // ---------------------------------------------------------------------------

  private pump(): DriveResult {
    while (!this.engine.getState().ended) {
      if (this.pending) {
        return this.result(
          this.pending.kind === 'engine'
            ? this.engine.getState().pendingDecision
            : this.pending.request,
        )
      }

      if (this.storyteller?.hasPending()) {
        this.storyteller.drain()
        continue
      }

      const state = this.engine.getState()

      // An open window blocks flow progress until its top frame closes (D21).
      if (state.openWindows.length > 0) {
        const cont = this.runWindow()
        if (cont) return cont
        continue
      }

      if (state.flowState.subflow) {
        const cont = this.runSubflowStep()
        if (cont) return cont
        continue
      }

      if (!this.setupDone) {
        const cont = this.runSetupPhases()
        if (cont) return cont
        this.setupDone = true
        this.enterFirstTurnPhase()
        continue
      }

      const phase = this.currentPhase()
      if (!phase) {
        // No more phases — stop without a winner unless already ended.
        this.engine.getState().ended = true
        break
      }

      if (phase.steps.length === 0) {
        this.advancePhase()
        continue
      }

      const step = phase.steps[state.flowState.stepIndex]
      if (!step) {
        this.advanceTurn()
        continue
      }

      const cont = this.runStep(step)
      if (cont) return cont
    }
    return this.result(null)
  }

  private runSetupPhases(): DriveResult | null {
    while (this.phaseIndex < this.definition.flow.phases.length) {
      const phase = this.definition.flow.phases[this.phaseIndex]!
      if (phase.steps.length > 0) return null
      this.syncPhase(phase)
      if (phase.do) {
        const run = this.runEffect(phase.do, this.players[0]?.id ?? '')
        if (run.pendingDecision) {
          this.pending = { kind: 'engine' }
          this.setupEffectPaused = true
          return this.result(run.pendingDecision)
        }
        if (this.engine.getState().ended) return this.result(null)
      }
      this.phaseIndex += 1
    }
    return null
  }

  private enterFirstTurnPhase(): void {
    // Leave phaseIndex on the first phase that has turn steps (or past end).
    while (
      this.phaseIndex < this.definition.flow.phases.length &&
      this.definition.flow.phases[this.phaseIndex]!.steps.length === 0
    ) {
      this.phaseIndex += 1
    }
    const phase = this.currentPhase()
    if (!phase) return
    this.syncPhase(phase)
    const fs = this.engine.getState().flowState
    fs.direction = initialDirection(phase.order)
    fs.activePlayer = this.players[0]?.id ?? ''
    fs.stepIndex = 0
    fs.round = 1
    fs.turn = 1
    this.note(`Phase ${phase.id}; ${this.activePlayerName()}'s turn`)
    this.engine.emitEvent('turn_started', { player: fs.activePlayer })
    this.fireBoundary('phase_started')
    this.fireBoundary('round_started')
    this.fireBoundary('turn_started')
  }

  private runStep(step: Step): DriveResult | null {
    const fs = this.engine.getState().flowState
    const actor = fs.activePlayer
    this.engine.setBinding('current_player', actor)

    if (step.when && !this.isTruthy(this.evalExpr(step.when, actor))) {
      this.finishStep(step, true)
      return null
    }

    this.note(`Step ${step.id}`)

    if (step.options.length > 0) {
      // Window-timed options are only playable inside their window.
      const stepOptions = step.options.filter((a) => !isWindowTimed(a))
      const candidates = evaluateCandidateActions(stepOptions, {
        bindings: { ...this.bindings, current_player: actor },
        evalExpr: (expr) => this.evalExpr(expr, actor),
      })
      const legal = candidates.filter((c) => !c.disabled).map((c) => c.action)
      if (legal.length === 0) {
        this.finishStep(step, true)
        return null
      }
      if (legal.length === 1 && step.do === null) {
        // Single legal option with no separate do — auto-pick? Prefer ask for consistency
        // with DecisionRequest protocol (always pause when options exist).
      }
      const id = `d${++this.decisionSeq}`
      const request: DecisionRequest = {
        type: 'decision',
        id,
        player: actor,
        kind: 'chooseOne',
        prompt: `${this.activePlayerName()}: ${step.id}`,
        // Disabled options keep DecisionOption reason shape (BOO-159).
        options: toDecisionOptions(candidates, (expr) => this.evalExpr(expr, actor, undefined)),
      }
      this.pending = { kind: 'options', step, legal, request }
      return this.result(request)
    }

    if (step.do) {
      const inSubflow = fs.subflow !== null
      this.activeStep = step
      this.activeStepInSubflow = inSubflow
      this.activeActionId = null
      const run = this.runEffect(step.do, actor)
      if (run.pendingDecision) {
        this.pending = { kind: 'engine' }
        return this.result(run.pendingDecision)
      }
      this.activeStep = null
      if (this.engine.getState().ended) return this.result(null)
      // This step started a subflow: it resumes after the subflow ends.
      if (!inSubflow && this.engine.getState().flowState.subflow) {
        return null
      }
      this.finishStep(step)
      return null
    }

    this.finishStep(step)
    return null
  }

  // ---------------------------------------------------------------------------
  // Windows (D21)
  // ---------------------------------------------------------------------------

  /** Advance the top window frame: close it, or ask the seat with priority. */
  private runWindow(): DriveResult | null {
    const frame = topWindow(this.engine.getState())
    if (!frame) return null
    if (isWindowComplete(frame)) {
      this.note(`Window ${frame.windowId} closes`)
      this.engine.emitEvent('window_closed', { name: frame.windowId })
      return null
    }
    const seat = frame.priority
    const candidates = evaluateCandidateActions(this.windowActionsFor(seat, frame), {
      bindings: { ...this.bindings, current_player: seat, window: frame.windowId },
      evalExpr: (expr) => this.evalExpr(expr, seat),
    })
    const legal = candidates.filter((c) => !c.disabled).map((c) => c.action)
    const request: DecisionRequest = {
      type: 'decision',
      id: `d${++this.decisionSeq}`,
      player: seat,
      kind: 'chooseOne',
      prompt: `${this.playerName(seat)}: ${frame.windowId} window`,
      options: [
        // Window actions carry bot.weight hints like step options do (D20).
        ...toDecisionOptions(candidates, (expr) => this.evalExpr(expr, seat, undefined)),
        option(PASS_ACTION_ID, PASS_ACTION_ID),
      ],
    }
    this.pending = { kind: 'window', legal, request }
    return this.result(request)
  }

  private windowActionsFor(seat: string, frame: ActiveWindow): Action[] {
    const provided = this.windowActionProvider?.({ seat, window: frame, game: this }) ?? []
    return windowActions([...this.declaredWindowActions, ...provided], frame.windowId)
  }

  private submitWindow(answer: DecisionAnswer | unknown): DriveResult {
    if (this.pending?.kind !== 'window') throw new Error('No pending window decision')
    const { legal, request } = this.pending
    const raw = isAnswer(answer) ? answer.value : answer
    if (isAnswer(answer)) {
      if (answer.id !== request.id) {
        throw new Error(`Answer id "${answer.id}" does not match pending "${request.id}"`)
      }
      if (answer.player !== request.player) {
        throw new Error(`Answer player "${answer.player}" does not match pending "${request.player}"`)
      }
    }
    const matched = matchOption(
      (request.options ?? []).filter((o) => !o.disabled),
      raw,
    )
    if (!matched) refuseOptionAnswer(request, raw)

    const seat = request.player
    const actionId = String(matched.value)
    this.pending = null
    if (actionId === PASS_ACTION_ID) {
      this.note(`${this.playerName(seat)} passes`)
      this.engine.emitEvent('window_passed', { seat })
      return this.pump()
    }

    const action = legal.find((a) => a.id === actionId)
    this.note(`${this.playerName(seat)} plays ${actionId}`)
    // Acting resets the pass count on the frame it is played into, before the
    // effect runs, so a window the effect opens stacks on top of it.
    this.engine.emitEvent('window_acted', { seat, action: actionId })
    const effect = action ? windowActionEffect(action) : null
    if (effect) {
      this.activeStep = null
      if (action?.undoable) this.engine.markNextEffectUndoable()
      const run = this.runEffect(effect, seat)
      if (run.pendingDecision) {
        this.pending = { kind: 'engine' }
        return this.result(run.pendingDecision)
      }
      if (this.engine.getState().ended) return this.result(null)
    }
    return this.pump()
  }

  private runSubflowStep(): DriveResult | null {
    const fs = this.engine.getState().flowState
    const sub = fs.subflow
    if (!sub) return null
    const def = this.definition.subflows[sub.id]
    if (!def) {
      this.note(`Unknown subflow "${sub.id}" — ending it`)
      this.endSubflow()
      return null
    }
    for (const [k, v] of Object.entries(sub.args)) {
      this.engine.setBinding(k, v)
    }
    const step = def.steps[sub.stepIndex]
    if (!step) {
      this.endSubflow()
      return null
    }
    const cont = this.runStep(step)
    return cont
  }

  /**
   * Advance past `step`. A `repeat:` step stays put until it has run that many
   * times; `done` (the step was skipped or had nothing legal) ends it at once.
   */
  private finishStep(step: Step, done = false): void {
    const fs = this.engine.getState().flowState
    if (fs.subflow) {
      fs.subflow.stepIndex += 1
      const def = this.definition.subflows[fs.subflow.id]
      if (!def || fs.subflow.stepIndex >= def.steps.length) {
        this.endSubflow()
      }
      return
    }
    if (step.repeat && !done) {
      const total = Number(this.evalExpr(step.repeat, fs.activePlayer, 1))
      const ran = (fs.stepRepeat ?? 0) + 1
      if (Number.isFinite(total) && ran < Math.floor(total)) {
        fs.stepRepeat = ran
        return
      }
    }
    delete fs.stepRepeat
    fs.stepIndex += 1
  }

  private endSubflow(): void {
    const fs = this.engine.getState().flowState
    const sub = fs.subflow
    if (!sub) return
    const resume = sub.resumeStepIndex
    fs.subflow = null
    this.note(`Subflow ended; resume step ${resume}`)
    // Resume at the step after the one that started the subflow.
    fs.stepIndex = resume + 1
  }

  private advanceTurn(): void {
    // Storyteller runs replace the engine's state object, so never hold a
    // flowState reference across fireBoundary(): re-read it afterwards.
    this.fireBoundary('turn_ended')
    if (this.engine.getState().ended) return
    const remaining = this.engine.getState().flowState.remainingTurns
    if (remaining !== undefined && remaining <= 0) {
      this.note('Last-round countdown finished')
      // Final scoring hooks listen for `custom:last_round_over`; then the game's
      // `end.winner` (if it declares one) names the winner.
      this.logEngineEvents(this.engine.emitCustom('last_round_over'))
      if (this.engine.getState().ended) return
      const winner = this.definition.winner
      this.runEffect({ kind: 'call', name: 'end_game', args: { winner }, positional: [] })
      return
    }
    const statePlayers = this.engine.getState().players
    const isActive = (id: string): boolean => {
      const sp = statePlayers.find((s) => s.id === id)
      return !sp || sp.status === 'active'
    }
    const activePlayers = this.players.filter((p) => isActive(p.id))
    const n = activePlayers.length
    if (n === 0) return
    const phase = this.currentPhase()
    const before = this.engine.getState().flowState
    const dir = before.direction === 0 ? 1 : before.direction
    // Walk the full seating order from the seat that just played, so the turn
    // passes to its real successor even when that seat was eliminated mid-turn.
    const seating = this.players
    let at = seating.findIndex((p) => p.id === before.activePlayer)
    if (at < 0) at = 0
    let toGo = 1 + Math.max(0, before.skips)
    while (toGo > 0) {
      at = ((at + dir) % seating.length + seating.length) % seating.length
      if (isActive(seating[at]!.id)) toGo -= 1
    }
    const idx = activePlayers.findIndex((p) => p.id === seating[at]!.id)
    const newRound = (idx === 0 && dir > 0) || (idx === n - 1 && dir < 0)
    if (newRound) {
      this.fireBoundary('round_ended')
      if (this.engine.getState().ended) return
    }
    const fs = this.engine.getState().flowState
    if (fs.remainingTurns !== undefined) fs.remainingTurns -= 1
    fs.skips = 0
    fs.activePlayer = activePlayers[idx]!.id
    fs.stepIndex = 0
    fs.turn += 1
    if (newRound) fs.round += 1
    this.engine.setBinding('current_player', fs.activePlayer)
    this.note(`Turn ${fs.turn}: ${this.activePlayerName()}`)
    void phase
    this.engine.emitEvent('turn_started', { player: fs.activePlayer })
    if (newRound) this.fireBoundary('round_started')
    this.fireBoundary('turn_started')
  }

  private advancePhase(): void {
    this.phaseIndex += 1
    const phase = this.currentPhase()
    if (!phase) return
    this.syncPhase(phase)
    const fs = this.engine.getState().flowState
    fs.direction = initialDirection(phase.order)
    fs.stepIndex = 0
    fs.activePlayer = this.players[0]?.id ?? ''
    this.fireBoundary('phase_started')
  }

  private fireBoundary(boundary: FlowBoundary): void {
    this.storyteller?.fire(boundary)
  }

  private currentPhase(): Phase | undefined {
    return this.definition.flow.phases[this.phaseIndex]
  }

  private syncPhase(phase: Phase): void {
    this.engine.getState().flowState.phase = phase.id
  }

  private initFlowState(): void {
    const fs = this.engine.getState().flowState
    fs.phase = this.definition.flow.phases[0]?.id ?? 'main'
    fs.round = 1
    fs.turn = 1
    fs.activePlayer = this.players[0]?.id ?? ''
    fs.stepIndex = 0
    fs.direction = 1
    fs.skips = 0
    fs.subflow = null
  }

  private runEffect(effect: Effect, actor?: string): EngineResult {
    const who = actor ?? this.engine.getState().flowState.activePlayer
    this.setBinding('current_player', who)
    const result = this.engine.runEffect(effect, who)
    this.appendEngineLog(result)
    return result
  }

  private evalExpr(expr: Expression, actor: string, onError: unknown = false): unknown {
    const state = this.engine.getState()
    try {
      return evalEffect(expr, {
        state,
        definition: this.definition,
        actor,
        bindings: {
          ...this.bindings,
          current_player: actor,
        },
        log: new EventLog(state),
        rng: new SeededRng(state.seed),
        recorded: [],
        askIndex: { n: 0 },
        // when: conditions and filters are read-only (BOO-184, epic
        // decision 6): emit, ask and fizzle throw PurityError, which this
        // catch turns into `onError` — a condition can never change the game.
        pure: true,
      })
    } catch {
      return onError
    }
  }

  private isTruthy(value: unknown): boolean {
    if (value === false || value === 0 || value === '' || value === null || value === undefined) {
      return false
    }
    return true
  }

  private activePlayerName(): string {
    return this.playerName(this.engine.getState().flowState.activePlayer)
  }

  private playerName(id: string): string {
    return this.players.find((p) => p.id === id)?.name ?? id
  }

  private note(line: string): void {
    this.log.push(line)
  }

  private appendEngineLog(result: EngineResult): void {
    // A paused run is replayed from the top once the answer arrives, so only a
    // completed run's events are logged (and feed the storyteller): each event
    // of an effect is reported once, however many times it paused.
    if (result.pendingDecision) return
    this.logEngineEvents(result)
    this.storyteller?.observe(result.events)
  }

  private logEngineEvents(result: EngineResult): void {
    for (const ev of result.events) {
      // A paused run is replayed on the answer, so only completed runs log text.
      if (ev.type === 'custom:log' && !result.pendingDecision) {
        this.note(String(ev.payload['text'] ?? ''))
      }
      if (ev.type === 'game_ended') {
        const winner = ev.payload['winner']
        const shared = (winner as { ids?: unknown } | null)?.ids
        if (winner === 'all' || (isRecord(winner) && winner['kind'] === 'all')) {
          this.note('All players win.')
        } else if (typeof winner === 'string' && winner) {
          const name = this.players.find((p) => p.id === winner)?.name ?? winner
          this.note(`${name} wins.`)
        } else if (Array.isArray(shared) && shared.length > 0) {
          const names = shared.map((id) => this.players.find((p) => p.id === id)?.name ?? String(id))
          this.note(`${names.join(' & ')} win.`)
        } else if (this.definition.mode === 'cooperative') {
          this.note('All players lose.')
        } else {
          this.note('Draw.')
        }
      }
      if (ev.type === 'player_eliminated') {
        const id = String(ev.payload['player'] ?? '')
        this.note(`${this.playerName(id)} is out.`)
      }
      if (ev.type === 'subflow_started') {
        this.note(`Subflow ${String(ev.payload['name'] ?? '')} started`)
      }
    }
  }

  private result(pendingDecision: DecisionRequest | null): DriveResult {
    const state = this.engine.getState()
    return {
      pendingDecision,
      ended: state.ended,
      winner: state.winner,
      log: this.log,
    }
  }
}

/** Window-timed actions declared in step options (flow phases and subflows). */
function collectWindowTimedActions(def: GameDefinition): Action[] {
  const out: Action[] = []
  const visit = (steps: Step[]): void => {
    for (const step of steps) {
      for (const a of step.options) if (isWindowTimed(a)) out.push(a)
    }
  }
  for (const phase of def.flow.phases) visit(phase.steps)
  for (const sub of Object.values(def.subflows)) visit(sub.steps)
  return out
}

/** Cost (if any) then effect, as one effect. */
function windowActionEffect(action: Action): Effect | null {
  if (action.cost && action.effect) {
    return { kind: 'sequence', steps: [action.cost, action.effect] }
  }
  return action.effect ?? action.cost
}

function initialDirection(order: Phase['order']): number {
  if (order === 'counter_clockwise') return -1
  return 1
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null
}

function isAnswer(v: unknown): v is DecisionAnswer {
  return Boolean(v && typeof v === 'object' && (v as DecisionAnswer).type === 'answer')
}

function toAnswer(pending: DecisionRequest | null, value: unknown): DecisionAnswer {
  if (!pending) throw new Error('No pending decision')
  return { type: 'answer', id: pending.id, player: pending.player, value }
}

/** Convenience: create a FlowGame from a loaded definition. */
export function createFlowGame(opts: FlowGameOptions): FlowGame {
  return new FlowGame(opts)
}

export type { SubflowDefinition }
