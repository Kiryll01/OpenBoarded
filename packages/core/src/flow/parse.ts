/**
 * Parse `flow:` / `subflows:` from game.yaml into typed definitions.
 * Windows are parsed in windows/parse.ts; deals are ignored here (later issue).
 */

import { parseActionConstraints } from '../constraints/parse.js'
import { checkEffect } from '../checker/index.js'
import { ParseError } from '../parser/error.js'
import { parseExpression, yamlToEffect } from '../parser/index.js'
import type { PackFunctionScope } from '../primitives/pack-scope.js'
import type {
  Action,
  Effect,
  Expression,
  Flow,
  Phase,
  Step,
  StepType,
  SubflowDefinition,
  TurnOrder,
} from '../types/concepts.js'
import type { LoadDiagnostic } from '../types/diagnostics.js'

export function parseFlowSection(
  raw: unknown,
  file: string,
  diagnostics: LoadDiagnostic[],
  packFunctions?: PackFunctionScope,
): Flow {
  if (raw === undefined || raw === null) return { phases: [] }
  if (!Array.isArray(raw)) {
    diagnostics.push({ severity: 'error', file, message: 'flow must be a list of phases' })
    return { phases: [] }
  }
  const phases: Phase[] = []
  for (let i = 0; i < raw.length; i++) {
    try {
      phases.push(parsePhase(raw[i], `${file}:flow[${i}]`, diagnostics, packFunctions))
    } catch (err) {
      pushCaught(diagnostics, file, err)
    }
  }
  return { phases }
}

export function parseSubflowsSection(
  raw: unknown,
  file: string,
  diagnostics: LoadDiagnostic[],
  packFunctions?: PackFunctionScope,
): Record<string, SubflowDefinition> {
  if (raw === undefined || raw === null) return {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    diagnostics.push({ severity: 'error', file, message: 'subflows must be a mapping' })
    return {}
  }
  const out: Record<string, SubflowDefinition> = {}
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    try {
      out[id] = parseSubflow(id, value, `${file}:subflows.${id}`, diagnostics, packFunctions)
    } catch (err) {
      pushCaught(diagnostics, file, err)
    }
  }
  return out
}

function parseSubflow(
  id: string,
  raw: unknown,
  at: string,
  diagnostics: LoadDiagnostic[],
  packFunctions?: PackFunctionScope,
): SubflowDefinition {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`${at} must be a mapping`)
  }
  const o = raw as Record<string, unknown>
  const steps = parseTurnSteps(o['steps'] ?? o['turn'], at, diagnostics, packFunctions)
  return { id, steps }
}

function parsePhase(
  raw: unknown,
  at: string,
  diagnostics: LoadDiagnostic[],
  packFunctions?: PackFunctionScope,
): Phase {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`${at} must be a mapping`)
  }
  const o = raw as Record<string, unknown>
  const id = String(o['phase'] ?? o['id'] ?? 'phase')
  const order = parseTurnOrder(o['order'])
  let doEffect: Effect | null = null
  if (o['do'] !== undefined) {
    doEffect = parseEffectNode(o['do'], `${at}.do`, diagnostics, packFunctions)
  }
  const steps = parseTurnSteps(o['turn'], at, diagnostics, packFunctions)
  return { id, order, do: doEffect, steps }
}

function parseTurnSteps(
  raw: unknown,
  at: string,
  diagnostics: LoadDiagnostic[],
  packFunctions?: PackFunctionScope,
): Step[] {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw)) {
    diagnostics.push({ severity: 'error', file: at, message: `${at}.turn must be a list of steps` })
    return []
  }
  const steps: Step[] = []
  for (let i = 0; i < raw.length; i++) {
    try {
      steps.push(parseStep(raw[i], `${at}.turn[${i}]`, diagnostics, packFunctions))
    } catch (err) {
      pushCaught(diagnostics, at, err)
    }
  }
  return steps
}

function parseStep(
  raw: unknown,
  at: string,
  diagnostics: LoadDiagnostic[],
  packFunctions?: PackFunctionScope,
): Step {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`${at} must be a mapping`)
  }
  const o = raw as Record<string, unknown>
  const id = String(o['step'] ?? o['id'] ?? 'step')
  const type = parseStepType(o['type'], o)
  let when: Expression | null = null
  if (o['when'] !== undefined) {
    when = parseLoose(o['when'], `${at}.when`, diagnostics, packFunctions)
  }
  let doEffect: Effect | null = null
  if (o['do'] !== undefined) {
    doEffect = parseEffectNode(o['do'], `${at}.do`, diagnostics, packFunctions)
  }
  const options = parseOptions(o['options'], `${at}.options`, diagnostics, packFunctions)
  const repeatUntil = typeof o['repeat_until'] === 'string' ? o['repeat_until'] : undefined
  if (repeatUntil !== undefined && !options.some((a) => a.id === repeatUntil)) {
    diagnostics.push({
      severity: 'error',
      file: at,
      message: `${at}: repeat_until "${repeatUntil}" is not one of the step's options`,
    })
  }
  const step: Step = { id, type, when, do: doEffect, options }
  if (repeatUntil !== undefined) step.repeatUntil = repeatUntil
  if (o['repeat'] !== undefined) {
    step.repeat = parseLoose(o['repeat'], `${at}.repeat`, diagnostics, packFunctions)
  }
  return step
}

function parseOptions(
  raw: unknown,
  at: string,
  diagnostics: LoadDiagnostic[],
  packFunctions?: PackFunctionScope,
): Action[] {
  if (raw === undefined || raw === null) return []
  if (Array.isArray(raw)) {
    const actions: Action[] = []
    for (let i = 0; i < raw.length; i++) {
      const item = raw[i]
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        diagnostics.push({ severity: 'error', file: at, message: `${at}[${i}] must be a mapping` })
        continue
      }
      const entries = Object.entries(item as Record<string, unknown>)
      if (entries.length !== 1) {
        diagnostics.push({
          severity: 'error',
          file: at,
          message: `${at}[${i}] must have exactly one action name`,
        })
        continue
      }
      const [id, body] = entries[0]!
      actions.push(parseAction(id, body, `${at}.${id}`, diagnostics, packFunctions))
    }
    return actions
  }
  if (typeof raw === 'object') {
    return Object.entries(raw as Record<string, unknown>).map(([id, body]) =>
      parseAction(id, body, `${at}.${id}`, diagnostics, packFunctions),
    )
  }
  diagnostics.push({ severity: 'error', file: at, message: `${at} must be a list or mapping` })
  return []
}

function parseAction(
  id: string,
  raw: unknown,
  at: string,
  diagnostics: LoadDiagnostic[],
  packFunctions?: PackFunctionScope,
): Action {
  if (raw === null || raw === undefined) {
    return { id, timing: 'always', when: null, cost: null, effect: null, constraints: [] }
  }
  if (typeof raw === 'string') {
    return {
      id,
      timing: 'always',
      when: null,
      cost: null,
      effect: parseEffectNode(raw, at, diagnostics, packFunctions),
      constraints: [],
    }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    diagnostics.push({ severity: 'error', file: at, message: `${at} must be a mapping or effect` })
    return { id, timing: 'always', when: null, cost: null, effect: null, constraints: [] }
  }
  const o = raw as Record<string, unknown>
  let when: Expression | null = null
  if (o['when'] !== undefined) {
    when = parseLoose(o['when'], `${at}.when`, diagnostics, packFunctions)
  }
  let effect: Effect | null = null
  if (o['do'] !== undefined) {
    effect = parseEffectNode(o['do'], `${at}.do`, diagnostics, packFunctions)
  } else if (o['effect'] !== undefined) {
    effect = parseEffectNode(o['effect'], `${at}.effect`, diagnostics, packFunctions)
  }
  let cost: Effect | null = null
  if (o['cost'] !== undefined) {
    cost = parseEffectNode(o['cost'], `${at}.cost`, diagnostics, packFunctions)
  }
  const timing = typeof o['timing'] === 'string' ? o['timing'] : 'always'
  const undoable = o['undo'] === true || o['undoable'] === true
  const constraints = parseActionConstraints(o['constraints'], `${at}.constraints`, diagnostics)
  const bot = parseBotHint(o['bot'], `${at}.bot`, diagnostics, packFunctions)
  return {
    id,
    timing,
    when,
    cost,
    effect,
    constraints,
    ...(undoable ? { undoable: true } : {}),
    ...(bot ? { bot } : {}),
  }
}

/**
 * `bot: { weight: 3 }`, `bot: 3`, or `bot: { weight: "if(cond, 5, 1)" }` (D20).
 * Weight is kept as an expression and evaluated when the option is offered.
 */
function parseBotHint(
  raw: unknown,
  at: string,
  diagnostics: LoadDiagnostic[],
  packFunctions?: PackFunctionScope,
): { weight: Expression } | undefined {
  if (raw === undefined || raw === null) return undefined
  const weightRaw =
    typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>)['weight'] : raw
  if (weightRaw === undefined || weightRaw === null) {
    diagnostics.push({ severity: 'error', file: at, message: `${at} needs a "weight"` })
    return undefined
  }
  if (typeof weightRaw === 'number' && !(weightRaw >= 0)) {
    diagnostics.push({ severity: 'error', file: at, message: `${at}.weight must be >= 0` })
    return undefined
  }
  return { weight: parseLoose(weightRaw, `${at}.weight`, diagnostics, packFunctions) }
}

function parseEffectNode(
  raw: unknown,
  at: string,
  diagnostics: LoadDiagnostic[],
  packFunctions?: PackFunctionScope,
): Effect {
  try {
    const node =
      typeof raw === 'string' ? parseExpression(raw.trim()) : yamlToEffect(raw)
    // Pack YAML (dungeon, hue, …) still has speculative flow effects; keep them
    // loadable. Surface checker issues as warnings until those packs are migrated.
    for (const d of checkEffect(node, { file: at, packFunctions })) {
      diagnostics.push({
        ...d,
        severity: 'warning',
        message: `${at}: ${d.message}`,
      })
    }
    return node
  } catch (err) {
    // Speculative / not-yet-parseable flow text must not fail pack load.
    const detail = err instanceof Error ? err.message : String(err)
    diagnostics.push({
      severity: 'warning',
      file: at.split(':')[0] ?? at,
      message: `${at}: keeping unparsed flow effect (${detail})`,
    })
    if (typeof raw === 'string') return { kind: 'literal', value: raw }
    return { kind: 'sequence', steps: [] }
  }
}

function parseLoose(
  raw: unknown,
  at: string,
  diagnostics: LoadDiagnostic[],
  packFunctions?: PackFunctionScope,
): Expression {
  if (typeof raw === 'number' || typeof raw === 'boolean') {
    return { kind: 'literal', value: raw }
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (trimmed.length === 0) return { kind: 'literal', value: false }
    try {
      return parseExpression(trimmed)
    } catch {
      diagnostics.push({
        severity: 'warning',
        file: at.split(':')[0] ?? at,
        message: `${at}: keeping unparsed expression as literal`,
      })
      return { kind: 'literal', value: trimmed }
    }
  }
  return parseEffectNode(raw, at, diagnostics, packFunctions)
}

function parseTurnOrder(raw: unknown): TurnOrder {
  if (
    raw === 'clockwise' ||
    raw === 'counter_clockwise' ||
    raw === 'snake' ||
    raw === 'initiative' ||
    raw === 'simultaneous' ||
    raw === 'alternating'
  ) {
    return raw
  }
  return 'clockwise'
}

function parseStepType(raw: unknown, o: Record<string, unknown>): StepType {
  if (raw === 'single_player' || raw === 'multi_active' || raw === 'automatic') return raw
  if (Array.isArray(o['options']) || (o['options'] && typeof o['options'] === 'object')) {
    return 'single_player'
  }
  if (o['do'] !== undefined) return 'automatic'
  return 'single_player'
}

function pushCaught(diagnostics: LoadDiagnostic[], file: string, err: unknown): void {
  if (err instanceof ParseError) {
    diagnostics.push({
      severity: 'error',
      file,
      line: err.line,
      col: err.col,
      message: err.message,
    })
    return
  }
  diagnostics.push({
    severity: 'error',
    file,
    message: err instanceof Error ? err.message : String(err),
  })
}
