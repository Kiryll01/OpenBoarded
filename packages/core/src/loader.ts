/**
 * YAML loader and checker entry point.
 *
 * loadGameYamlText() parses game.yaml text and returns a validated
 * GameDefinition, or throws a structured list of errors. Reading from disk
 * (loadGameYaml, loadGameYamlSync) is Node-only: see node/load.ts. This file
 * imports nothing from Node, so the browser entry can use it (BOO-336).
 *
 * The two-stage pipeline (DECISIONS.md D5):
 *   1. PARSE  — YAML text → raw AST nodes
 *   2. CHECK  — validate names, types, and primitive signatures at load time
 */

import { parse as parseYaml } from 'yaml'
import { checkEffect, checkPackFunctions } from './checker/index.js'
import { parseGameConstraints } from './constraints/parse.js'
import { emptyDefinition } from './definition.js'
import {
  createPackFunctionScope,
  type PackFunctionScope,
} from './primitives/pack-scope.js'
import {
  compileCardEffect,
  COMPILED_EFFECT_KEY,
  COMPILED_BAD_STUFF_KEY,
  COMPILED_ON_PLAY_KEY,
} from './effects/compile.js'
import { parseBoardSection } from './board/parse.js'
import { parseFlowSection, parseSubflowsSection } from './flow/parse.js'
import { parseStorytellerFromDoc } from './storyteller/parse.js'
import { parseBotSection } from './bot/parse.js'
import { parseConstants } from './constants.js'
import { ParseError } from './parser/error.js'
import { parseEffect, parseExpression, yamlToEffect } from './parser/index.js'
import { parseYamlTable, TableLoadError } from './table/index.js'
import { fileAccess, posixDirname, type FileAccess } from './files.js'
import type { EffectNode, Expression, Rule, RuleValue, Space, SpaceType, SpaceVisibility, Trigger } from './types/concepts.js'
import type {
  EntityTableSource,
  EntityTemplate,
  EntityTypeDefinition,
  GameDefinition,
  PropDefinition,
  StatDefinition,
} from './types/state.js'
import type { LoadDiagnostic } from './types/diagnostics.js'

export type { LoadDiagnostic } from './types/diagnostics.js'

export interface LoadResult {
  definition: GameDefinition
  warnings: LoadDiagnostic[]
}

export interface LoadError extends Error {
  errors: LoadDiagnostic[]
}

export function isLoadError(err: unknown): err is LoadError {
  return err instanceof Error && 'errors' in err && Array.isArray((err as LoadError).errors)
}

export interface LoadGameOptions {
  /** Directory that contains game.yaml (needed to resolve cards/*.yaml tables). */
  gameDir?: string
  /**
   * Functions that belong to this pack (BOO-183). Populated by the caller
   * (pack script host) before loading; the loader checks names against it and
   * attaches it to the definition. A fresh empty scope is created when omitted.
   */
  packFunctions?: PackFunctionScope
  /**
   * How table files named in game.yaml are read (BOO-336). Defaults to the
   * access the entry installed: `node:fs` for `@boardsmith/core`, none for
   * `@boardsmith/core/browser` (pass `memoryFiles({...})` there).
   */
  files?: FileAccess
}

export function loadGameYamlText(
  text: string,
  file = '<yaml>',
  options: LoadGameOptions = {},
): LoadResult {
  const diagnostics: LoadDiagnostic[] = []
  let raw: unknown
  try {
    raw = parseYaml(text)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    throw loadError([{ severity: 'error', file, message }])
  }

  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw loadError([{ severity: 'error', file, message: 'game.yaml must be a mapping' }])
  }

  const doc = raw as Record<string, unknown>
  // One function scope per pack load (BOO-183): fresh unless the caller
  // (pack script host) pre-populated one for this load.
  const packFunctions = options.packFunctions ?? createPackFunctionScope()
  diagnostics.push(...checkPackFunctions(packFunctions, file))
  let setup: EffectNode = { kind: 'sequence', steps: [] }

  const effectSource = doc['setup'] ?? doc['effect']
  if (effectSource !== undefined) {
    try {
      setup = typeof effectSource === 'string'
        ? parseEffect(effectSource)
        : yamlToEffect(effectSource)
      diagnostics.push(...checkEffect(setup, { file, packFunctions }))
    } catch (err) {
      pushCaught(diagnostics, file, err)
    }
  }

  const spaceDefinitions = parseSpaces(doc['spaces'], file, diagnostics)
  const statDefinitions = parseStats(doc['stats'], file, diagnostics)
  const ruleDefinitions = parseRules(doc['rules'], file, diagnostics)
  const { entityTypes, tableJobs } = parseEntities(doc['entities'], file, diagnostics, packFunctions)
  const mode = parseMode(doc['mode'], file, diagnostics)
  const { endCondition, winner } = parseEnd(doc['end'], file, diagnostics, mode)
  const flow = parseFlowSection(doc['flow'], file, diagnostics, packFunctions)
  const subflows = parseSubflowsSection(doc['subflows'], file, diagnostics, packFunctions)
  const constraints = parseGameConstraints(doc['constraints'], `${file}:constraints`, diagnostics)
  const triggers = parseTriggerList(doc['triggers'], file, diagnostics, 'game', packFunctions)
  const board = parseBoardSection(doc['board'], file, diagnostics)
  const storyteller = parseStorytellerFromDoc(doc, file, diagnostics, packFunctions)
  const botInfo = parseBotSection(doc, file, diagnostics, packFunctions)
  const constants = parseConstants(doc['constants'], file, diagnostics)

  const files = fileAccess(options.files)
  const gameDir = options.gameDir ?? (files ? files.dirname(file) : posixDirname(file))
  const entityTemplates = loadEntityTables(entityTypes, tableJobs, gameDir, diagnostics, files)

  const errors = diagnostics.filter((d) => d.severity === 'error')
  if (errors.length > 0) throw loadError(errors)

  const players = parsePlayers(doc['players'])
  const definition = emptyDefinition({
    id: String(doc['id'] ?? doc['game'] ?? 'game'),
    name: String(doc['name'] ?? doc['game'] ?? 'Game'),
    players,
    setup,
    spaceDefinitions,
    statDefinitions,
    ruleDefinitions,
    entityTypes,
    entityTemplates,
    flow,
    subflows,
    endCondition,
    winner,
    constraints,
    triggers,
    ...(constants ? { constants } : {}),
    ...(mode ? { mode } : {}),
    ...(board ? { board } : {}),
    ...(storyteller ? { storyteller } : {}),
    ...(botInfo ? { botInfo } : {}),
    packFunctions,
  })

  return {
    definition,
    warnings: diagnostics.filter((d) => d.severity === 'warning'),
  }
}

// ---------------------------------------------------------------------------
// Spaces
// ---------------------------------------------------------------------------

function parseSpaces(
  raw: unknown,
  file: string,
  diagnostics: LoadDiagnostic[],
): Space[] {
  if (raw === undefined || raw === null) return []
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    diagnostics.push({ severity: 'error', file, message: 'spaces must be a mapping' })
    return []
  }
  const spaces: Space[] = []
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    try {
      spaces.push(parseSpace(id, value, file))
    } catch (err) {
      pushCaught(diagnostics, file, err)
    }
  }
  return spaces
}

function parseSpace(id: string, raw: unknown, file: string): Space {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`spaces.${id} must be a mapping`)
  }
  const o = raw as Record<string, unknown>
  const per =
    o['per'] === 'player' || o['per'] === 'board_position'
      ? (o['per'] as 'player' | 'board_position')
      : null
  const type = parseSpaceType(o['type'], per, id)
  const visibility = parseVisibility(o['visibility'])
  const capacity =
    o['capacity'] === 'unlimited'
      ? 'unlimited'
      : typeof o['capacity'] === 'number'
        ? o['capacity']
        : type === 'slot'
          ? 1
          : 'unlimited'

  let accepts: Expression | null = null
  if (o['accepts'] !== undefined) {
    accepts = parseLooseExpression(o['accepts'], `${file}:spaces.${id}.accepts`)
  }

  const slots =
    o['slots'] && typeof o['slots'] === 'object' && !Array.isArray(o['slots'])
      ? Object.fromEntries(
          Object.entries(o['slots'] as Record<string, unknown>).map(([k, v]) => [
            k,
            typeof v === 'number' ? v : 1,
          ]),
        )
      : undefined

  const refillFrom = typeof o['refill_from'] === 'string' ? o['refill_from'] : null

  return {
    id,
    type,
    capacity,
    visibility,
    accepts,
    owner: null,
    per,
    refillFrom,
    ...(slots ? { slots } : {}),
  }
}

function parseSpaceType(
  raw: unknown,
  per: 'player' | 'board_position' | null,
  id: string,
): SpaceType {
  if (typeof raw === 'string') {
    const allowed: SpaceType[] = [
      'deck', 'hand', 'pile', 'slot', 'zone', 'vertex', 'edge', 'face',
    ]
    if ((allowed as string[]).includes(raw)) return raw as SpaceType
  }
  if (per === 'board_position') return 'slot'
  if (per === 'player') {
    if (id === 'hand' || id.endsWith('_hand')) return 'hand'
    return 'zone'
  }
  return 'pile'
}

function parseVisibility(raw: unknown): SpaceVisibility {
  if (raw === 'public' || raw === 'hidden' || raw === 'owner') return raw
  return 'public'
}

// ---------------------------------------------------------------------------
// Stats
// ---------------------------------------------------------------------------

function parseStats(
  raw: unknown,
  file: string,
  diagnostics: LoadDiagnostic[],
): StatDefinition[] {
  if (raw === undefined || raw === null) return []
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    diagnostics.push({ severity: 'error', file, message: 'stats must be a mapping' })
    return []
  }
  const stats: StatDefinition[] = []
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    try {
      stats.push(parseStat(id, value, file))
    } catch (err) {
      pushCaught(diagnostics, file, err)
    }
  }
  return stats
}

function parseStat(id: string, raw: unknown, file: string): StatDefinition {
  if (typeof raw === 'number') {
    return { id, base: raw }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`stats.${id} must be a mapping or number`)
  }
  const o = raw as Record<string, unknown>
  const baseRaw = o['base']
  let base: number | Expression
  if (typeof baseRaw === 'number') {
    base = baseRaw
  } else if (typeof baseRaw === 'boolean') {
    base = { kind: 'literal', value: baseRaw }
  } else if (typeof baseRaw === 'string') {
    base = parseLooseExpression(baseRaw, `${file}:stats.${id}.base`)
  } else if (baseRaw === undefined) {
    base = 0
  } else {
    base = parseLooseExpression(baseRaw, `${file}:stats.${id}.base`)
  }
  const stat: StatDefinition = { id, base }
  if (typeof o['min'] === 'number') stat.min = o['min']
  if (typeof o['max'] === 'number') stat.max = o['max']
  return stat
}

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

function parseRules(
  raw: unknown,
  file: string,
  diagnostics: LoadDiagnostic[],
): Rule[] {
  if (raw === undefined || raw === null) return []
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    diagnostics.push({ severity: 'error', file, message: 'rules must be a mapping' })
    return []
  }
  const rules: Rule[] = []
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    if (
      typeof value !== 'number' &&
      typeof value !== 'string' &&
      typeof value !== 'boolean'
    ) {
      diagnostics.push({
        severity: 'warning',
        file,
        message: `rules.${id}: expected a scalar default; skipping`,
      })
      continue
    }
    rules.push({ id, default: value as RuleValue, overrides: [] })
  }
  return rules
}

// ---------------------------------------------------------------------------
// Entities + tables
// ---------------------------------------------------------------------------

interface TableJob {
  entityType: string
  source: EntityTableSource
}

function parseEntities(
  raw: unknown,
  file: string,
  diagnostics: LoadDiagnostic[],
  packFunctions?: PackFunctionScope,
): { entityTypes: Record<string, EntityTypeDefinition>; tableJobs: TableJob[] } {
  const entityTypes: Record<string, EntityTypeDefinition> = {}
  const tableJobs: TableJob[] = []
  if (raw === undefined || raw === null) {
    return { entityTypes, tableJobs }
  }

  if (Array.isArray(raw)) {
    for (const [i, item] of raw.entries()) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        diagnostics.push({
          severity: 'error',
          file,
          message: `entities[${i}] must be a mapping`,
        })
        continue
      }
      const o = item as Record<string, unknown>
      const type = String(o['type'] ?? '')
      if (!type) {
        diagnostics.push({
          severity: 'error',
          file,
          message: `entities[${i}] missing type`,
        })
        continue
      }
      const def = buildEntityType(type, o, file, diagnostics, packFunctions)
      entityTypes[type] = def
      for (const source of def.tables ?? []) {
        tableJobs.push({ entityType: type, source })
      }
    }
    return { entityTypes, tableJobs }
  }

  if (typeof raw !== 'object') {
    diagnostics.push({ severity: 'error', file, message: 'entities must be a mapping or list' })
    return { entityTypes, tableJobs }
  }

  for (const [type, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      diagnostics.push({
        severity: 'error',
        file,
        message: `entities.${type} must be a mapping`,
      })
      continue
    }
    const def = buildEntityType(type, value as Record<string, unknown>, file, diagnostics, packFunctions)
    entityTypes[type] = def
    for (const source of def.tables ?? []) {
      tableJobs.push({ entityType: type, source })
    }
  }
  return { entityTypes, tableJobs }
}

function buildEntityType(
  type: string,
  o: Record<string, unknown>,
  file: string,
  diagnostics: LoadDiagnostic[],
  packFunctions?: PackFunctionScope,
): EntityTypeDefinition {
  const props = parsePropSchema(o['props'], `entities.${type}`, file, diagnostics)
  const tags = Array.isArray(o['tags'])
    ? (o['tags'] as unknown[]).map((t) => String(t))
    : []
  const tables = parseTableSources(o['tables'], `entities.${type}`, file, diagnostics)
  const playBehavior = parsePlayBehavior(o['play_behavior'] ?? o['playBehavior'])
  const entityTriggers = parseTriggerList(o['triggers'], file, diagnostics, type, packFunctions)
  const def: EntityTypeDefinition = {
    type,
    tags,
    props,
    actions: [],
    triggers: entityTriggers,
  }
  if (playBehavior) def.playBehavior = playBehavior
  if (tables.length > 0) def.tables = tables
  return def
}

function parsePropSchema(
  raw: unknown,
  at: string,
  file: string,
  diagnostics: LoadDiagnostic[],
): Record<string, PropDefinition> {
  if (raw === undefined || raw === null) return {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    diagnostics.push({ severity: 'error', file, message: `${at}.props must be a mapping` })
    return {}
  }
  const props: Record<string, PropDefinition> = {}
  for (const [name, value] of Object.entries(raw as Record<string, unknown>)) {
    props[name] = coercePropDefinition(value)
  }
  return props
}

function coercePropDefinition(raw: unknown): PropDefinition {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const o = raw as Record<string, unknown>
    if (typeof o['type'] === 'string') {
      const type = o['type'] as PropDefinition['type']
      const def: PropDefinition = { type }
      if ('default' in o) def.default = o['default']
      if (o['required'] === true) def.required = true
      return def
    }
  }
  if (Array.isArray(raw)) {
    return { type: 'list', default: raw }
  }
  if (typeof raw === 'number') return { type: 'number', default: raw }
  if (typeof raw === 'boolean') return { type: 'boolean', default: raw }
  if (typeof raw === 'string') return { type: 'string', default: raw }
  if (raw && typeof raw === 'object') return { type: 'object', default: raw }
  return { type: 'object' }
}

function parseTableSources(
  raw: unknown,
  at: string,
  file: string,
  diagnostics: LoadDiagnostic[],
): EntityTableSource[] {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw)) {
    diagnostics.push({ severity: 'error', file, message: `${at}.tables must be a list` })
    return []
  }
  const sources: EntityTableSource[] = []
  for (const [i, item] of raw.entries()) {
    if (typeof item === 'string') {
      sources.push({ file: item })
      continue
    }
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      diagnostics.push({
        severity: 'error',
        file,
        message: `${at}.tables[${i}] must be a mapping or path string`,
      })
      continue
    }
    const o = item as Record<string, unknown>
    const tableFile = typeof o['file'] === 'string' ? o['file'] : ''
    if (!tableFile) {
      diagnostics.push({
        severity: 'error',
        file,
        message: `${at}.tables[${i}] missing file`,
      })
      continue
    }
    const defaults =
      o['defaults'] && typeof o['defaults'] === 'object' && !Array.isArray(o['defaults'])
        ? (o['defaults'] as Record<string, unknown>)
        : undefined
    sources.push(defaults ? { file: tableFile, defaults } : { file: tableFile })
  }
  return sources
}

function parsePlayBehavior(
  raw: unknown,
): EntityTypeDefinition['playBehavior'] | undefined {
  if (
    raw === 'one_shot' ||
    raw === 'item' ||
    raw === 'permanent' ||
    raw === 'curse'
  ) {
    return raw
  }
  return undefined
}

function loadEntityTables(
  entityTypes: Record<string, EntityTypeDefinition>,
  jobs: TableJob[],
  gameDir: string,
  diagnostics: LoadDiagnostic[],
  files: FileAccess | undefined,
): EntityTemplate[] {
  const templates: EntityTemplate[] = []
  const seen = new Set<string>()
  for (const job of jobs) {
    const def = entityTypes[job.entityType]
    if (!def) continue
    if (!files) {
      diagnostics.push({
        severity: 'error',
        file: job.source.file,
        message: `Cannot read table ${job.source.file}: no file access in this build (pass \`files\`, e.g. memoryFiles({...}))`,
      })
      continue
    }
    const file = files.resolve(gameDir, job.source.file)
    try {
      let text: string
      try {
        text = files.readText(file)
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        throw new TableLoadError(`Cannot read table ${file}: ${message}`)
      }
      const rows = parseYamlTable(
        text,
        { type: job.entityType, props: def.props, tags: def.tags },
        { defaults: job.source.defaults ?? {}, at: file },
      )
      for (const row of rows) {
        if (seen.has(row.id)) {
          diagnostics.push({
            severity: 'error',
            file,
            message: `Duplicate entity id "${row.id}"`,
          })
          continue
        }
        seen.add(row.id)
        templates.push(compileTemplateEffects(row))
      }
    } catch (err) {
      if (err instanceof TableLoadError) {
        diagnostics.push({ severity: 'error', file, message: err.message })
      } else {
        pushCaught(diagnostics, file, err)
      }
    }
  }
  return templates
}

/** Compile effect/bad_stuff/on_play YAML fields to primitive ASTs in-place. */
function compileTemplateEffects(template: EntityTemplate): EntityTemplate {
  const raw = template.props
  if (
    raw[COMPILED_EFFECT_KEY] !== undefined ||
    raw[COMPILED_BAD_STUFF_KEY] !== undefined ||
    raw[COMPILED_ON_PLAY_KEY] !== undefined
  ) {
    return template
  }
  const props = { ...raw }
  const fields: Array<[string, string]> = [
    ['effect', COMPILED_EFFECT_KEY],
    ['bad_stuff', COMPILED_BAD_STUFF_KEY],
    ['on_play', COMPILED_ON_PLAY_KEY],
  ]
  for (const [srcKey, destKey] of fields) {
    const value = props[srcKey]
    if (value !== undefined && value !== null) {
      try {
        props[destKey] = compileCardEffect(value)
      } catch {
        // leave uncompiled if the effect fails to parse
      }
    }
  }
  return { ...template, props }
}

// ---------------------------------------------------------------------------
// End condition
// ---------------------------------------------------------------------------

/** `mode: cooperative` (one shared outcome) or `competitive` (default). */
function parseMode(
  raw: unknown,
  file: string,
  diagnostics: LoadDiagnostic[],
): GameDefinition['mode'] | undefined {
  if (raw === undefined || raw === null) return undefined
  if (raw === 'cooperative' || raw === 'competitive') return raw
  diagnostics.push({
    severity: 'error',
    file,
    message: `mode must be "cooperative" or "competitive" (got ${JSON.stringify(raw)})`,
  })
  return undefined
}

function parseEnd(
  raw: unknown,
  file: string,
  diagnostics: LoadDiagnostic[],
  mode?: GameDefinition['mode'],
): { endCondition: Expression; winner: Expression } {
  let endCondition: Expression = { kind: 'literal', value: false }
  let winner: Expression = { kind: 'literal', value: false }
  if (raw === undefined || raw === null) {
    return { endCondition, winner }
  }
  if (typeof raw === 'string') {
    endCondition = parseLooseExpression(raw, `${file}:end`, diagnostics)
    return { endCondition, winner }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    diagnostics.push({ severity: 'error', file, message: 'end must be a mapping or expression' })
    return { endCondition, winner }
  }
  const o = raw as Record<string, unknown>
  if (o['when'] !== undefined) {
    endCondition = parseLooseExpression(o['when'], `${file}:end.when`, diagnostics)
  }
  if (o['winner'] !== undefined) {
    winner = parseLooseExpression(o['winner'], `${file}:end.winner`, diagnostics)
  }

  // `win_when` / `lose_when`: the game ends on either. A win names `winner`
  // (`mode: cooperative` defaults it to `all`); a loss has no winner, which in
  // a cooperative game is the shared loss.
  const winWhen =
    o['win_when'] !== undefined
      ? parseLooseExpression(o['win_when'], `${file}:end.win_when`, diagnostics)
      : null
  const loseWhen =
    o['lose_when'] !== undefined
      ? parseLooseExpression(o['lose_when'], `${file}:end.lose_when`, diagnostics)
      : null
  if (winWhen || loseWhen) {
    if (o['when'] !== undefined) {
      diagnostics.push({
        severity: 'error',
        file,
        message: 'end.when cannot be combined with end.win_when / end.lose_when',
      })
    }
    const either = [winWhen, loseWhen].filter((e): e is Expression => e !== null)
    endCondition =
      either.length === 1
        ? either[0]!
        : { kind: 'call', name: 'or', args: {}, positional: either }
    if (winWhen) {
      let winnerExpr: Expression | null =
        o['winner'] !== undefined ? winner : null
      if (!winnerExpr && mode === 'cooperative') winnerExpr = { kind: 'ident', path: ['all'] }
      if (!winnerExpr) {
        diagnostics.push({
          severity: 'error',
          file,
          message: 'end.win_when needs end.winner (or mode: cooperative, where everyone wins)',
        })
        winnerExpr = { kind: 'literal', value: false }
      }
      winner = { kind: 'if', condition: winWhen, then: winnerExpr, else: { kind: 'literal', value: false } }
    } else {
      winner = { kind: 'literal', value: false }
    }
  }
  return { endCondition, winner }
}

/**
 * Best-effort expression parse. Query/lambda syntax that the M0 parser cannot
 * read yet is kept as a string literal so GameDefinition still holds an AST.
 */
function parseLooseExpression(
  raw: unknown,
  at: string,
  diagnostics?: LoadDiagnostic[],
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
      if (diagnostics) {
        diagnostics.push({
          severity: 'warning',
          file: at.split(':')[0] ?? at,
          message: `${at}: keeping unparsed expression as literal (query syntax lands later)`,
        })
      }
      return { kind: 'literal', value: trimmed }
    }
  }
  if (raw && typeof raw === 'object') {
    try {
      return yamlToEffect(raw)
    } catch (err) {
      if (diagnostics) pushCaught(diagnostics, at, err)
      return { kind: 'literal', value: false }
    }
  }
  return { kind: 'literal', value: false }
}

// ---------------------------------------------------------------------------
// Triggers
// ---------------------------------------------------------------------------

function parseTriggerList(
  raw: unknown,
  file: string,
  diagnostics: LoadDiagnostic[],
  defaultSource: string,
  packFunctions?: PackFunctionScope,
): Trigger[] {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw)) {
    diagnostics.push({ severity: 'error', file, message: 'triggers must be a list' })
    return []
  }
  const triggers: Trigger[] = []
  for (const [i, item] of raw.entries()) {
    try {
      const trigger = parseTrigger(item, file, i, defaultSource)
      for (const d of checkEffect(trigger.effect, { file, packFunctions })) {
        diagnostics.push({ ...d, message: `triggers[${i}].effect: ${d.message}` })
      }
      triggers.push(trigger)
    } catch (err) {
      pushCaught(diagnostics, file, err)
    }
  }
  return triggers
}

function parseTrigger(
  raw: unknown,
  file: string,
  index: number,
  defaultSource: string,
): Trigger {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`triggers[${index}] must be a mapping`)
  }
  const o = raw as Record<string, unknown>
  const id = String(o['id'] ?? `trigger_${index}`)
  const on = String(o['on'] ?? '')
  if (!on) throw new Error(`triggers[${index}] missing "on" field`)
  const mode: Trigger['mode'] = o['mode'] === 'instead' ? 'instead' : 'after'
  const source = String(o['source'] ?? defaultSource)

  let effect: EffectNode = { kind: 'sequence', steps: [] }
  const effectSource = o['effect'] ?? o['do']
  if (effectSource !== undefined) {
    try {
      effect = typeof effectSource === 'string'
        ? parseEffect(effectSource)
        : yamlToEffect(effectSource)
    } catch (err) {
      throw new Error(`triggers[${index}].effect: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  let when: Expression | null = null
  if (o['when'] !== undefined) {
    when = parseLooseExpression(o['when'], `${file}:triggers[${index}].when`)
  }

  // `chain: true` (or a depth) lets the trigger re-enter itself; see Trigger.chain.
  const chainRaw = o['chain']
  const chain =
    chainRaw === true
      ? DEFAULT_CHAIN_DEPTH
      : typeof chainRaw === 'number' && chainRaw >= 1
        ? Math.floor(chainRaw)
        : undefined

  return { id, on, when, mode, effect, source, ...(chain !== undefined ? { chain } : {}) }
}

const DEFAULT_CHAIN_DEPTH = 64

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

function parsePlayers(raw: unknown): { min: number; max: number } {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const o = raw as Record<string, unknown>
    const min = typeof o['min'] === 'number' ? o['min'] : 1
    const max = typeof o['max'] === 'number' ? o['max'] : 6
    return { min, max }
  }
  return { min: 1, max: 6 }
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

function loadError(errors: LoadDiagnostic[]): LoadError {
  const err = new Error(errors.map((e) => e.message).join('\n')) as LoadError
  err.errors = errors
  return err
}
