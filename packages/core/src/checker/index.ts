import type { EffectNode, PrimitiveCall } from '../types/concepts.js'
import type { LoadDiagnostic } from '../types/diagnostics.js'
import type { ParamType } from '../primitives/registry.js'
import { getPrimitive, listPrimitives } from '../primitives/registry.js'
import '../primitives/builtins.js'
import { didYouMean } from './suggest.js'

export interface CheckOptions {
  file?: string
}

/**
 * Walk a parsed AST, bind positional args to primitive param names, and
 * emit typed diagnostics. Mutates `call.args` so the interpreter can use
 * named arguments only.
 */
export function checkEffect(node: EffectNode, options: CheckOptions = {}): LoadDiagnostic[] {
  const file = options.file ?? '<effect>'
  const diagnostics: LoadDiagnostic[] = []
  walk(node)
  return diagnostics

  function walk(n: EffectNode): ParamType {
    switch (n.kind) {
      case 'literal':
        return typeOfLiteral(n.value)
      case 'ident':
        return { kind: 'any' }
      case 'sequence': {
        let t: ParamType = { kind: 'any' }
        for (const step of n.steps) t = walk(step)
        return t
      }
      case 'bind':
        walk(n.value)
        return walk(n.then)
      case 'if':
        walk(n.condition)
        walk(n.then)
        if (n.else) walk(n.else)
        return { kind: 'any' }
      case 'lambda':
        walk(n.body)
        return { kind: 'expr' }
      case 'call':
        return checkCall(n)
    }
  }

  function checkCall(call: PrimitiveCall): ParamType {
    const def = getPrimitive(call.name)
    if (!def) {
      const suggestion = didYouMean(call.name, listPrimitives())
      const diagnostic: LoadDiagnostic = {
        severity: 'error',
        file,
        message: `Unknown primitive "${call.name}".`,
      }
      if (suggestion) diagnostic.suggestion = `did you mean \`${suggestion}\`?`
      diagnostics.push(diagnostic)
      for (const arg of call.positional) walk(arg)
      for (const arg of Object.values(call.args)) walk(arg)
      return { kind: 'any' }
    }

    const paramNames = Object.keys(def.params)
    const bound: Record<string, EffectNode> = { ...call.args }
    call.positional.forEach((arg, i) => {
      const name = paramNames[i]
      if (!name) {
        diagnostics.push({
          severity: 'error',
          file,
          message: `Too many arguments for primitive "${call.name}".`,
        })
        walk(arg)
        return
      }
      if (Object.prototype.hasOwnProperty.call(bound, name)) {
        diagnostics.push({
          severity: 'error',
          file,
          message: `Argument "${name}" supplied twice to "${call.name}".`,
        })
      }
      bound[name] = arg
    })
    call.args = bound

    for (const [name, schema] of Object.entries(def.params)) {
      const arg = bound[name]
      if (!arg) {
        if (!schema.optional && schema.default === undefined) {
          diagnostics.push({
            severity: 'error',
            file,
            message: `Missing argument "${name}" for primitive "${call.name}".`,
          })
        }
        continue
      }
      const actual = walk(arg)
      if (schema.type.kind === 'expr') continue
      if (!typesCompatible(actual, schema.type)) {
        diagnostics.push({
          severity: 'error',
          file,
          message:
            `Argument "${name}" of "${call.name}": expected ${formatType(schema.type)}, ` +
            `got ${formatType(actual)}.`,
        })
      }
    }

    for (const name of Object.keys(bound)) {
      if (!(name in def.params)) {
        const suggestion = didYouMean(name, paramNames)
        const diagnostic: LoadDiagnostic = {
          severity: 'error',
          file,
          message: `Unknown argument "${name}" for primitive "${call.name}".`,
        }
        if (suggestion) diagnostic.suggestion = `did you mean \`${suggestion}\`?`
        diagnostics.push(diagnostic)
      }
    }

    return def.returns
  }
}

function typeOfLiteral(value: string | number | boolean): ParamType {
  if (typeof value === 'number') return { kind: 'number' }
  if (typeof value === 'boolean') return { kind: 'boolean' }
  return { kind: 'string' }
}

// TODO : make extendable (strategy pattern mb)
function typesCompatible(actual: ParamType, expected: ParamType): boolean {
  if (expected.kind === 'any' || actual.kind === 'any') return true
  if (expected.kind === 'expr') return true
  if (expected.kind === actual.kind) return true
  if (expected.kind === 'stat' && actual.kind === 'string') return true
  if (expected.kind === 'space' && actual.kind === 'string') return true
  if (expected.kind === 'player' && actual.kind === 'string') return true
  if (expected.kind === 'entity' && actual.kind === 'string') return true
  if (expected.kind === 'entityList' && actual.kind === 'list') return true
  if (expected.kind === 'string' && actual.kind === 'stat') return true
  if (expected.kind === 'list' && actual.kind === 'entityList') return true
  return false
}

function formatType(t: ParamType): string {
  if (t.kind === 'list') return `list<${formatType(t.of)}>`
  if (t.kind === 'infer') return `infer(${t.from})`
  return t.kind
}
