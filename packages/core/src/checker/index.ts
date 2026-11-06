import type { EffectNode, PrimitiveCall } from '../types/concepts.js'
import type { LoadDiagnostic } from '../types/diagnostics.js'
import type { ParamType } from '../primitives/registry.js'
import { getPrimitive } from '../primitives/registry.js'
import {
  listVisiblePrimitives,
  resolvePrimitive,
  type PackFunctionScope,
} from '../primitives/pack-scope.js'
import '../primitives/builtins.js'
import { didYouMean } from './suggest.js'

export interface CheckOptions {
  file?: string
  /** Pack function scope (BOO-183): names resolve here before the built-ins. */
  packFunctions?: PackFunctionScope | undefined
}

export interface EffectCheckContext {
  file: string
  diagnostics: LoadDiagnostic[]
  packFunctions?: PackFunctionScope | undefined
  walk(node: EffectNode): ParamType
}

export type TypeCompatibilityStrategy = (
  actual: ParamType,
  expected: ParamType,
) => boolean | undefined

const effectCheckStrategies = new Map<
  string,
  (node: EffectNode, ctx: EffectCheckContext) => ParamType
>()

const typeCompatibilityStrategies: TypeCompatibilityStrategy[] = []

/**
 * Register how one effect-node kind is type-checked.
 * Built-in kinds are registered below.
 */
export function registerEffectCheckStrategy(
  kind: string,
  strategy: (node: EffectNode, ctx: EffectCheckContext) => ParamType,
): void {
  if (effectCheckStrategies.has(kind)) {
    throw new Error(
      `Effect check strategy "${kind}" is already registered. ` +
        'Use a distinct kind to extend the checker.',
    )
  }
  effectCheckStrategies.set(kind, strategy)
}

/**
 * Register an extra type-compatibility rule. Earlier rules decide first;
 * return `undefined` to defer, `true` to accept, `false` to reject.
 */
export function registerTypeCompatibility(strategy: TypeCompatibilityStrategy): void {
  typeCompatibilityStrategies.push(strategy)
}

/**
 * Walk a parsed AST, bind positional args to primitive param names, and
 * emit typed diagnostics. Mutates `call.args` so the interpreter can use
 * named arguments only.
 */
export function checkEffect(node: EffectNode, options: CheckOptions = {}): LoadDiagnostic[] {
  const file = options.file ?? '<effect>'
  const packFunctions = options.packFunctions
  const diagnostics: LoadDiagnostic[] = []
  walk(node)
  return diagnostics

  function walk(n: EffectNode): ParamType {
    const strategy = effectCheckStrategies.get(n.kind)
    if (!strategy) {
      throw new Error(`No effect check strategy registered for kind "${n.kind}"`)
    }
    return strategy(n, { file, diagnostics, packFunctions, walk })
  }
}

/**
 * Validate a pack function scope at load time (BOO-183). A pack function whose
 * name collides with a built-in primitive is an error, and names must be plain
 * identifiers ([A-Za-z0-9_]) so the parser can reference them from YAML.
 */
export function checkPackFunctions(
  scope: PackFunctionScope,
  file = '<pack>',
): LoadDiagnostic[] {
  const diagnostics: LoadDiagnostic[] = []
  for (const name of scope.keys()) {
    if (!/^[A-Za-z0-9_]+$/.test(name)) {
      diagnostics.push({
        severity: 'error',
        file,
        message:
          `Pack function "${name}" is not callable from YAML: ` +
          'names may only contain letters, digits and underscores.',
      })
      continue
    }
    if (getPrimitive(name)) {
      diagnostics.push({
        severity: 'error',
        file,
        message: `Pack function "${name}" collides with the built-in primitive "${name}".`,
      })
    }
  }
  return diagnostics
}

function checkCall(call: PrimitiveCall, ctx: EffectCheckContext): ParamType {
  const def = resolvePrimitive(call.name, ctx.packFunctions)
  if (!def) {
    const suggestion = didYouMean(call.name, listVisiblePrimitives(ctx.packFunctions))
    const diagnostic: LoadDiagnostic = {
      severity: 'error',
      file: ctx.file,
      message: `Unknown primitive "${call.name}".`,
    }
    if (suggestion) diagnostic.suggestion = `did you mean \`${suggestion}\`?`
    ctx.diagnostics.push(diagnostic)
    for (const arg of call.positional) ctx.walk(arg)
    for (const arg of Object.values(call.args)) ctx.walk(arg)
    return { kind: 'any' }
  }

  const paramNames = Object.keys(def.params)
  const bound: Record<string, EffectNode> = { ...call.args }
  call.positional.forEach((arg, i) => {
    const name = paramNames[i]
    if (!name) {
      ctx.diagnostics.push({
        severity: 'error',
        file: ctx.file,
        message: `Too many arguments for primitive "${call.name}".`,
      })
      ctx.walk(arg)
      return
    }
    if (Object.prototype.hasOwnProperty.call(bound, name)) {
      // Re-checking an AST that already had positionals folded into args.
      if (bound[name] !== arg) {
        ctx.diagnostics.push({
          severity: 'error',
          file: ctx.file,
          message: `Argument "${name}" supplied twice to "${call.name}".`,
        })
      }
    } else {
      bound[name] = arg
    }
  })
  call.args = bound
  // Interpreter uses named args only; clear so a later checkEffect is idempotent.
  call.positional = []

  for (const [name, schema] of Object.entries(def.params)) {
    const arg = bound[name]
    if (!arg) {
      if (!schema.optional && schema.default === undefined) {
        ctx.diagnostics.push({
          severity: 'error',
          file: ctx.file,
          message: `Missing argument "${name}" for primitive "${call.name}".`,
        })
      }
      continue
    }
    const actual = ctx.walk(arg)
    if (schema.type.kind === 'expr') continue
    if (!typesCompatible(actual, schema.type)) {
      ctx.diagnostics.push({
        severity: 'error',
        file: ctx.file,
        message:
          `Argument "${name}" of "${call.name}": expected ${formatType(schema.type)}, ` +
          `got ${formatType(actual)}.`,
      })
    }
  }

  for (const name of Object.keys(bound)) {
    if (!(name in def.params)) {
      // `start(subflow, name, …)` accepts arbitrary named subflow args.
      if (call.name === 'start' || def.openArgs) continue
      const suggestion = didYouMean(name, paramNames)
      const diagnostic: LoadDiagnostic = {
        severity: 'error',
        file: ctx.file,
        message: `Unknown argument "${name}" for primitive "${call.name}".`,
      }
      if (suggestion) diagnostic.suggestion = `did you mean \`${suggestion}\`?`
      ctx.diagnostics.push(diagnostic)
    }
  }

  return def.returns
}

function typeOfLiteral(value: string | number | boolean): ParamType {
  if (typeof value === 'number') return { kind: 'number' }
  if (typeof value === 'boolean') return { kind: 'boolean' }
  return { kind: 'string' }
}

function typesCompatible(actual: ParamType, expected: ParamType): boolean {
  for (const strategy of typeCompatibilityStrategies) {
    const decision = strategy(actual, expected)
    if (decision !== undefined) return decision
  }
  return false
}

function formatType(t: ParamType): string {
  if (t.kind === 'list') return `list<${formatType(t.of)}>`
  if (t.kind === 'infer') return `infer(${t.from})`
  return t.kind
}

const builtinEffectChecks: {
  [K in EffectNode['kind']]: (
    node: Extract<EffectNode, { kind: K }>,
    ctx: EffectCheckContext,
  ) => ParamType
} = {
  literal: (node) => typeOfLiteral(node.value),
  ident: () => ({ kind: 'any' }),
  sequence(node, ctx) {
    let t: ParamType = { kind: 'any' }
    for (const step of node.steps) t = ctx.walk(step)
    return t
  },
  bind(node, ctx) {
    ctx.walk(node.value)
    return ctx.walk(node.then)
  },
  if(node, ctx) {
    ctx.walk(node.condition)
    ctx.walk(node.then)
    if (node.else) ctx.walk(node.else)
    return { kind: 'any' }
  },
  lambda(node, ctx) {
    ctx.walk(node.body)
    return { kind: 'expr' }
  },
  call: (node, ctx) => checkCall(node, ctx),
}

for (const kind of Object.keys(builtinEffectChecks) as EffectNode['kind'][]) {
  const strategy = builtinEffectChecks[kind]
  if (!strategy) continue
  registerEffectCheckStrategy(kind, (node, ctx) =>
    (strategy as (node: EffectNode, ctx: EffectCheckContext) => ParamType)(node, ctx),
  )
}

const stringAcceptedAs = new Set<ParamType['kind']>(['stat', 'space', 'player', 'entity'])

registerTypeCompatibility((actual, expected) =>
  expected.kind === 'any' || actual.kind === 'any' ? true : undefined,
)
registerTypeCompatibility((_actual, expected) => (expected.kind === 'expr' ? true : undefined))
registerTypeCompatibility((actual, expected) =>
  expected.kind === actual.kind ? true : undefined,
)
registerTypeCompatibility((actual, expected) =>
  stringAcceptedAs.has(expected.kind) && actual.kind === 'string' ? true : undefined,
)
registerTypeCompatibility((actual, expected) =>
  expected.kind === 'entityList' && actual.kind === 'list' ? true : undefined,
)
registerTypeCompatibility((actual, expected) =>
  expected.kind === 'string' && actual.kind === 'stat' ? true : undefined,
)
registerTypeCompatibility((actual, expected) =>
  expected.kind === 'list' && actual.kind === 'entityList' ? true : undefined,
)
