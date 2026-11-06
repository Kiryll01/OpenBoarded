/**
 * Parse the optional `storyteller:` (alias `npc:`) section of game.yaml (D23).
 *
 *   storyteller:
 *     id: disease
 *     policy: random            # or `scripted` + `script: [...]`
 *     flows:
 *       - on: round_started
 *         chance: 100
 *         do: draw(event_deck, event_discard)
 */

import { checkEffect } from '../checker/index.js'
import { ParseError } from '../parser/error.js'
import { parseEffect, yamlToEffect } from '../parser/index.js'
import type { PackFunctionScope } from '../primitives/pack-scope.js'
import type {
  Effect,
  Expression,
  Storyteller,
  StorytellerFlow,
  StorytellerPolicy,
  StorytellerTableEntry,
} from '../types/concepts.js'
import type { LoadDiagnostic } from '../types/diagnostics.js'

/** Pick the section out of a parsed game.yaml document (`storyteller` or `npc`). */
export function parseStorytellerFromDoc(
  doc: Record<string, unknown>,
  file: string,
  diagnostics: LoadDiagnostic[],
  packFunctions?: PackFunctionScope,
): Storyteller | undefined {
  const raw = doc['storyteller'] ?? doc['npc']
  if (raw === undefined || raw === null) return undefined
  return parseStorytellerSection(raw, file, diagnostics, packFunctions)
}

export function parseStorytellerSection(
  raw: unknown,
  file: string,
  diagnostics: LoadDiagnostic[],
  packFunctions?: PackFunctionScope,
): Storyteller | undefined {
  const at = `${file}:storyteller`
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    diagnostics.push({ severity: 'error', file, message: 'storyteller must be a mapping' })
    return undefined
  }
  const o = raw as Record<string, unknown>
  const id = typeof o['id'] === 'string' && o['id'].length > 0 ? o['id'] : 'storyteller'
  const flows: StorytellerFlow[] = []
  const rawFlows = o['flows']
  if (rawFlows !== undefined && rawFlows !== null) {
    if (!Array.isArray(rawFlows)) {
      diagnostics.push({ severity: 'error', file, message: 'storyteller.flows must be a list' })
    } else {
      for (let i = 0; i < rawFlows.length; i++) {
        try {
          flows.push(parseFlow(rawFlows[i], `${at}.flows[${i}]`, diagnostics, packFunctions))
        } catch (err) {
          pushCaught(diagnostics, file, err)
        }
      }
    }
  }
  const storyteller: Storyteller = {
    id,
    policy: parsePolicy(o['policy'], o['script'], at, diagnostics),
    flows,
  }
  if (typeof o['name'] === 'string') storyteller.name = o['name']
  return storyteller
}

function parsePolicy(
  raw: unknown,
  scriptSibling: unknown,
  at: string,
  diagnostics: LoadDiagnostic[],
): StorytellerPolicy {
  if (raw === undefined || raw === null) {
    return scriptSibling !== undefined
      ? scriptedPolicy(scriptSibling, undefined, at, diagnostics)
      : { kind: 'random' }
  }
  if (raw === 'random') return { kind: 'random' }
  if (raw === 'scripted') return scriptedPolicy(scriptSibling, undefined, at, diagnostics)
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    const p = raw as Record<string, unknown>
    const kind = p['kind'] ?? p['type']
    if (kind === 'random') return { kind: 'random' }
    if (kind === 'scripted') {
      return scriptedPolicy(p['script'] ?? scriptSibling, p['fallback'], at, diagnostics)
    }
  }
  diagnostics.push({
    severity: 'error',
    file: at,
    message: `${at}.policy must be "random" or "scripted"`,
  })
  return { kind: 'random' }
}

function scriptedPolicy(
  script: unknown,
  fallback: unknown,
  at: string,
  diagnostics: LoadDiagnostic[],
): StorytellerPolicy {
  if (!Array.isArray(script)) {
    diagnostics.push({
      severity: 'error',
      file: at,
      message: `${at}: scripted policy needs a "script" list`,
    })
    return { kind: 'scripted', script: [], fallback: 'first' }
  }
  return {
    kind: 'scripted',
    script: [...script],
    fallback: fallback === 'random' ? 'random' : 'first',
  }
}

function parseFlow(
  raw: unknown,
  at: string,
  diagnostics: LoadDiagnostic[],
  packFunctions?: PackFunctionScope,
): StorytellerFlow {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`${at} must be a mapping`)
  }
  const o = raw as Record<string, unknown>
  const on = typeof o['on'] === 'string' ? o['on'].trim() : ''
  if (!on) throw new Error(`${at} missing "on"`)

  let chance = 100
  if (o['chance'] !== undefined) {
    if (typeof o['chance'] !== 'number' || Number.isNaN(o['chance'])) {
      throw new Error(`${at}.chance must be a number 0-100`)
    }
    chance = Math.min(100, Math.max(0, o['chance']))
  }

  const when: Expression | null =
    o['when'] === undefined ? null : parseNode(o['when'], `${at}.when`, diagnostics, packFunctions)

  const hasDo = o['do'] !== undefined
  const hasTable = o['table'] !== undefined
  if (hasDo === hasTable) {
    throw new Error(`${at} needs exactly one of "do" or "table"`)
  }

  if (hasDo) {
    return { on, chance, when, do: parseNode(o['do'], `${at}.do`, diagnostics, packFunctions) }
  }
  return { on, chance, when, do: null, table: parseTable(o['table'], `${at}.table`, diagnostics, packFunctions) }
}

function parseTable(
  raw: unknown,
  at: string,
  diagnostics: LoadDiagnostic[],
  packFunctions?: PackFunctionScope,
): StorytellerTableEntry[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new Error(`${at} must be a non-empty list of { weight, do }`)
  }
  return raw.map((item, i) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error(`${at}[${i}] must be a mapping`)
    }
    const e = item as Record<string, unknown>
    const weight = typeof e['weight'] === 'number' ? e['weight'] : 1
    if (!(weight >= 0)) throw new Error(`${at}[${i}].weight must be >= 0`)
    if (e['do'] === undefined) throw new Error(`${at}[${i}] missing "do"`)
    return { weight, do: parseNode(e['do'], `${at}[${i}].do`, diagnostics, packFunctions) }
  })
}

function parseNode(
  raw: unknown,
  at: string,
  diagnostics: LoadDiagnostic[],
  packFunctions?: PackFunctionScope,
): Effect {
  const node = typeof raw === 'string' ? parseEffect(raw) : yamlToEffect(raw)
  for (const d of checkEffect(node, { file: at, packFunctions })) {
    diagnostics.push({ ...d, severity: 'warning', message: `${at}: ${d.message}` })
  }
  return node
}

function pushCaught(diagnostics: LoadDiagnostic[], file: string, err: unknown): void {
  if (err instanceof ParseError) {
    diagnostics.push({ severity: 'error', file, line: err.line, col: err.col, message: err.message })
    return
  }
  diagnostics.push({
    severity: 'error',
    file,
    message: err instanceof Error ? err.message : String(err),
  })
}
