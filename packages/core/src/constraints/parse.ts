/**
 * Parse action-level and game-level constraints from YAML.
 */

import { ParseError } from '../parser/error.js'
import { parseExpression, yamlToEffect } from '../parser/index.js'
import type { Expression } from '../types/concepts.js'
import type { LoadDiagnostic } from '../types/diagnostics.js'
import type { ActionConstraint, GameConstraint } from './types.js'

type ActionConstraintParser = (
  raw: Record<string, unknown>,
  at: string,
  diagnostics: LoadDiagnostic[],
) => ActionConstraint | null

type GameConstraintParser = (
  raw: Record<string, unknown>,
  at: string,
  diagnostics: LoadDiagnostic[],
) => GameConstraint | null

const actionParsers = new Map<string, ActionConstraintParser>()
const gameParsers = new Map<string, GameConstraintParser>()

export function registerActionConstraintParser(
  type: string,
  parser: ActionConstraintParser,
): void {
  if (actionParsers.has(type)) {
    throw new Error(`Action constraint parser "${type}" is already registered`)
  }
  actionParsers.set(type, parser)
}

export function registerGameConstraintParser(
  type: string,
  parser: GameConstraintParser,
): void {
  if (gameParsers.has(type)) {
    throw new Error(`Game constraint parser "${type}" is already registered`)
  }
  gameParsers.set(type, parser)
}

function parseLoose(
  raw: unknown,
  at: string,
  diagnostics: LoadDiagnostic[],
): Expression {
  try {
    if (typeof raw === 'string') return parseExpression(raw.trim())
    return yamlToEffect(raw)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    diagnostics.push({ severity: 'warning', file: at, message: `${at}: keeping unparsed expression as literal (${message})` })
    if (typeof raw === 'string') return { kind: 'literal', value: raw }
    return { kind: 'literal', value: false }
  }
}

registerActionConstraintParser('must_play', (raw, at, diagnostics) => {
  if (raw['when'] === undefined) {
    diagnostics.push({
      severity: 'error',
      file: at,
      message: `${at}: must_play requires when`,
    })
    return null
  }
  const when = parseLoose(raw['when'], `${at}.when`, diagnostics)
  const message = typeof raw['message'] === 'string' ? raw['message'] : undefined
  return { type: 'must_play', when, ...(message !== undefined ? { message } : {}) }
})

registerActionConstraintParser('source_gated', (raw, at, diagnostics) => {
  if (typeof raw['source'] !== 'string') {
    diagnostics.push({
      severity: 'error',
      file: at,
      message: `${at}: source_gated requires source string`,
    })
    return null
  }
  const message = typeof raw['message'] === 'string' ? raw['message'] : undefined
  return {
    type: 'source_gated',
    source: raw['source'],
    ...(message !== undefined ? { message } : {}),
  }
})

registerGameConstraintParser('deny', (raw, at, diagnostics) => {
  const target =
    typeof raw['deny'] === 'string'
      ? raw['deny']
      : typeof raw['target'] === 'string'
        ? raw['target']
        : null
  if (!target) {
    diagnostics.push({
      severity: 'error',
      file: at,
      message: `${at}: deny constraint requires deny/target`,
    })
    return null
  }
  if (raw['when'] === undefined) {
    diagnostics.push({
      severity: 'error',
      file: at,
      message: `${at}: deny requires when`,
    })
    return null
  }
  const when = parseLoose(raw['when'], `${at}.when`, diagnostics)
  const message = typeof raw['message'] === 'string' ? raw['message'] : undefined
  return {
    type: 'deny',
    target,
    when,
    ...(message !== undefined ? { message } : {}),
  }
})

export function parseActionConstraints(
  raw: unknown,
  at: string,
  diagnostics: LoadDiagnostic[],
): ActionConstraint[] {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw)) {
    diagnostics.push({
      severity: 'error',
      file: at,
      message: `${at} must be a list`,
    })
    return []
  }
  const out: ActionConstraint[] = []
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i]
    const itemAt = `${at}[${i}]`
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      diagnostics.push({
        severity: 'error',
        file: itemAt,
        message: `${itemAt} must be a mapping`,
      })
      continue
    }
    const o = item as Record<string, unknown>
    const type = typeof o['type'] === 'string' ? o['type'] : null
    if (!type) {
      diagnostics.push({
        severity: 'error',
        file: itemAt,
        message: `${itemAt} requires type`,
      })
      continue
    }
    const parser = actionParsers.get(type)
    if (!parser) {
      diagnostics.push({
        severity: 'error',
        file: itemAt,
        message: `${itemAt}: unknown action constraint type "${type}"`,
      })
      continue
    }
    const parsed = parser(o, itemAt, diagnostics)
    if (parsed) out.push(parsed)
  }
  return out
}

export function parseGameConstraints(
  raw: unknown,
  at: string,
  diagnostics: LoadDiagnostic[],
): GameConstraint[] {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw)) {
    diagnostics.push({
      severity: 'error',
      file: at,
      message: `${at} must be a list`,
    })
    return []
  }
  const out: GameConstraint[] = []
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i]
    const itemAt = `${at}[${i}]`
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      diagnostics.push({
        severity: 'error',
        file: itemAt,
        message: `${itemAt} must be a mapping`,
      })
      continue
    }
    const o = item as Record<string, unknown>
    // Dungeon shape: `{ deny: gain_level, when: … }` — type defaults to deny.
    const type =
      typeof o['type'] === 'string'
        ? o['type']
        : o['deny'] !== undefined
          ? 'deny'
          : null
    if (!type) {
      diagnostics.push({
        severity: 'error',
        file: itemAt,
        message: `${itemAt} requires type or deny`,
      })
      continue
    }
    const parser = gameParsers.get(type)
    if (!parser) {
      diagnostics.push({
        severity: 'error',
        file: itemAt,
        message: `${itemAt}: unknown game constraint type "${type}"`,
      })
      continue
    }
    const parsed = parser(o, itemAt, diagnostics)
    if (parsed) out.push(parsed)
  }
  return out
}
