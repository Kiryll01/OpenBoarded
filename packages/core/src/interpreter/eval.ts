import type { EffectNode, Expression, PrimitiveCall } from '../types/concepts.js'
import type { DecisionAnswer, DecisionRequest } from '../types/decisions.js'
import type { GameDefinition, GameState } from '../types/state.js'
import type { ParamSchema, ParamType, PrimitiveContext, PrimitiveDef } from '../primitives/registry.js'
import { resolvePrimitive } from '../primitives/pack-scope.js'
import { EventLog } from '../events/log.js'
import { SeededRng } from '../rng.js'
import { computeStat } from '../stats.js'
import { FizzleSignal, PauseError, PurityError } from './signals.js'

export interface EvalEnv {
  state: GameState
  definition: GameDefinition
  actor: string
  bindings: Record<string, unknown>
  log: EventLog
  rng: SeededRng
  /** Answers already recorded for this effect (replay). */
  recorded: DecisionAnswer['value'][]
  askIndex: { n: number }
  /**
   * True when evaluating a read-only context (`when:` conditions, filters —
   * BOO-184, epic decision 6): emit, ask and fizzle throw PurityError.
   */
  pure?: boolean
}

const effectStrategies = new Map<string, (node: EffectNode, env: EvalEnv) => unknown>()

/**
 * Register how one effect-node kind is evaluated.
 * Built-in kinds are registered below; a new kind needs its own strategy.
 */
export function registerEffectStrategy(
  kind: string,
  strategy: (node: EffectNode, env: EvalEnv) => unknown,
): void {
  if (effectStrategies.has(kind)) {
    throw new Error(
      `Effect strategy "${kind}" is already registered. ` +
        'Use a distinct kind to extend the interpreter.',
    )
  }
  effectStrategies.set(kind, strategy)
}

export function evalEffect(node: EffectNode, env: EvalEnv): unknown {
  return evalNode(node, env)
}

function evalNode(node: EffectNode, env: EvalEnv): unknown {
  const strategy = effectStrategies.get(node.kind)
  if (!strategy) {
    throw new Error(`No effect strategy registered for kind "${node.kind}"`)
  }
  return strategy(node, env)
}

const paramEntryCache = new WeakMap<object, Array<[string, ParamSchema]>>()

/** A primitive's declared params in order (cached: calls are the interpreter's hot path). */
function paramEntries(def: PrimitiveDef): Array<[string, ParamSchema]> {
  let entries = paramEntryCache.get(def)
  if (!entries) {
    entries = Object.entries(def.params)
    paramEntryCache.set(def, entries)
  }
  return entries
}

function evalCall(call: PrimitiveCall, env: EvalEnv): unknown {
  // Pack functions (env.definition.packFunctions) shadow the global built-ins.
  const def = resolvePrimitive(call.name, env.definition.packFunctions)
  if (!def) throw new Error(`Unknown primitive "${call.name}" (run the checker first)`)

  const entries = paramEntries(def)
  // After the checker ran, positionals are folded into `args`; only copy when some remain.
  let boundNodes: Record<string, EffectNode> = call.args
  if (call.positional.length > 0) {
    boundNodes = { ...call.args }
    call.positional.forEach((arg, i) => {
      const name = entries[i]?.[0]
      if (name && boundNodes[name] === undefined) boundNodes[name] = arg
    })
  }

  const args: Record<string, unknown> = {}
  for (const [name, schema] of entries) {
    const node = boundNodes[name]
    if (!node) {
      if (schema.default !== undefined) args[name] = schema.default
      continue
    }
    args[name] = isDeferredExpr(schema.type)
      ? node
      : evalNode(node, env)
  }
  // Pass through undeclared named args (e.g. start(subflow, combat, monster: …)).
  for (const name in boundNodes) {
    if (Object.prototype.hasOwnProperty.call(args, name)) continue
    if (Object.prototype.hasOwnProperty.call(def.params, name)) continue
    args[name] = evalNode(boundNodes[name]!, env)
  }

  const ctx = makeContext(env)
  return def.run(ctx, args)
}

function isDeferredExpr(type: ParamType): boolean {
  return type.kind === 'expr'
}

function makeContext(env: EvalEnv): PrimitiveContext {
  return env.pure === true ? new PureEvalContext(env) : new EvalContext(env)
}

/**
 * The context handed to every primitive call. A class (methods on the prototype)
 * rather than an object literal of closures: rules call primitives millions of
 * times per game, and this keeps each call to a single small allocation.
 */
class EvalContext implements PrimitiveContext {
  readonly actor: string

  constructor(private readonly env: EvalEnv) {
    this.actor = env.actor
  }

  get state() {
    return this.env.state
  }

  get definition() {
    return this.env.definition
  }

  emit(event: Parameters<PrimitiveContext['emit']>[0]): void {
    this.env.log.emit(event)
  }

  ask(request: Parameters<PrimitiveContext['ask']>[0]): DecisionAnswer['value'] {
    const env = this.env
    const recorded = env.recorded[env.askIndex.n]
    env.askIndex.n++
    if (recorded !== undefined) {
      return recorded
    }

    const id = `d${env.recorded.length + 1}`
    const full: DecisionRequest = {
      type: 'decision',
      id,
      player: request.player,
      kind: request.kind,
      prompt: request.prompt,
    }
    if (request.options) full.options = request.options
    if (request.from !== undefined) full.from = request.from
    if (request.filter !== undefined) full.filter = request.filter
    if (request.min !== undefined) full.min = request.min
    if (request.max !== undefined) full.max = request.max
    if (request.range) full.range = request.range
    env.log.emit({
      type: 'decision_requested',
      payload: { id: full.id, player: full.player, kind: full.kind, prompt: full.prompt },
    })
    throw new PauseError(full)
  }

  getStat(statId: string, playerId?: string): number {
    return statValue(this.env, playerId ?? this.env.actor, statId)
  }

  getRule(ruleId: string) {
    const rule = this.env.definition.ruleDefinitions.find((r) => r.id === ruleId)
    return rule?.default ?? 0
  }

  fizzle(): never {
    throw new FizzleSignal()
  }

  random(): number {
    return this.env.rng.random()
  }

  randomInt(min: number, max: number): number {
    return this.env.rng.randomInt(min, max)
  }

  eval(expr: Expression, bindings?: Record<string, unknown>): unknown {
    const env = this.env
    if (!bindings) return evalNode(expr, env)
    for (const _ in bindings) {
      return evalNode(expr, { ...env, bindings: { ...env.bindings, ...bindings } })
    }
    return evalNode(expr, env)
  }
}

/**
 * The context used for read-only evaluation (`when:` conditions, filters):
 * everything EvalContext offers, except the effectful operations throw
 * PurityError so a condition can never emit events, pause for a decision or
 * fizzle its way out (BOO-184, epic decision 6).
 */
class PureEvalContext extends EvalContext {
  override emit(): void {
    throw new PurityError('emit')
  }

  override ask(): DecisionAnswer['value'] {
    throw new PurityError('ask')
  }

  override fizzle(): never {
    throw new PurityError('fizzle')
  }
}

/**
 * A stat's current value. A stat declared in game.yaml with an expression base
 * (`stats.vp.base: sum(...)`) is derived: the expression is evaluated with
 * `owner` bound to the target, then modifiers layer on top as usual.
 */
export function statValue(env: EvalEnv, target: string, statId: string): number {
  const def = env.definition.statDefinitions.find((s) => s.id === statId)
  if (def && typeof def.base === 'object') {
    const value = evalNode(def.base, { ...env, bindings: { ...env.bindings, owner: target } })
    const base = typeof value === 'boolean' ? Number(value) : Number(value ?? 0)
    return computeStat(env.state, target, statId, Number.isFinite(base) ? base : 0, def)
  }
  return computeStat(env.state, target, statId, undefined, def)
}

function resolveIdent(path: string[], env: EvalEnv): unknown {
  const fromBindings = lookup(env.bindings, path)
  if (fromBindings !== undefined) return fromBindings

  if (path.length > 1 && path[0] === 'constants' && env.definition.constants) {
    const fromConstants = lookup(env.definition.constants, path.slice(1))
    if (fromConstants !== undefined) return fromConstants
  }

  // `rules.hand_limit` reads the game.yaml `rules:` default.
  if (path.length === 2 && path[0] === 'rules') {
    const rule = env.definition.ruleDefinitions.find((r) => r.id === path[1])
    if (rule !== undefined) return rule.default
  }

  if (path.length === 1) {
    const name = path[0]!
    const entity = env.state.entities.get(name)
    if (entity) return entity
    return name
  }

  const head = path[0]!
  const entity = env.state.entities.get(head)
  if (entity) {
    const rest = lookup(
      { ...entity, props: entity.props } as unknown as Record<string, unknown>,
      path.slice(1),
    )
    if (rest !== undefined) return rest
  }

  return path.join('.')
}

function lookup(root: unknown, path: string[]): unknown {
  let cur: unknown = root
  for (const key of path) {
    if (cur === null || cur === undefined) return undefined
    if (typeof cur !== 'object') return undefined
    cur = (cur as Record<string, unknown>)[key]
  }
  return cur
}

function isTruthy(value: unknown): boolean {
  if (value === false || value === 0 || value === '' || value === null || value === undefined) {
    return false
  }
  return true
}

const builtinEffectStrategies: {
  [K in EffectNode['kind']]: (node: Extract<EffectNode, { kind: K }>, env: EvalEnv) => unknown
} = {
  literal: (node) => node.value,
  ident: (node, env) => resolveIdent(node.path, env),
  sequence(node, env) {
    let last: unknown
    for (const step of node.steps) last = evalNode(step, env)
    return last
  },
  bind(node, env) {
    const value = evalNode(node.value, env)
    const inner: EvalEnv = {
      ...env,
      bindings: { ...env.bindings, [node.name]: value },
    }
    return evalNode(node.then, inner)
  },
  if(node, env) {
    const cond = evalNode(node.condition, env)
    if (isTruthy(cond)) return evalNode(node.then, env)
    if (node.else) return evalNode(node.else, env)
    return undefined
  },
  // Lambdas are values until a query primitive applies them to an item.
  lambda: (node) => node,
  call: (node, env) => evalCall(node, env),
}

for (const kind of Object.keys(builtinEffectStrategies) as EffectNode['kind'][]) {
  const strategy = builtinEffectStrategies[kind]
  if (!strategy) continue
  registerEffectStrategy(kind, (node, env) =>
    (strategy as (node: EffectNode, env: EvalEnv) => unknown)(node, env),
  )
}
