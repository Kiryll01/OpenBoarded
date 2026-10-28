/**
 * Generic YAML table loader.
 *
 * A table is a YAML list of mappings. Each row becomes an EntityTemplate
 * shaped by the prop schema declared on an entity type in game.yaml.
 * Nested values (effects, vs bonuses, cannot, …) stay opaque data.
 */

import { readFileSync } from 'node:fs'
import { parse as parseYaml } from 'yaml'
import type { EntityTemplate, PropDefinition } from '../types/state.js'

export class TableLoadError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TableLoadError'
  }
}

export interface TableSchema {
  /** Entity type name stamped onto every template. */
  type: string
  props: Record<string, PropDefinition>
  /** Default tags applied when a row omits `tags`. */
  tags?: string[]
}

export interface LoadTableOptions {
  /** Values merged under every row before schema defaults (e.g. `{ deck: 'door' }`). */
  defaults?: Record<string, unknown>
  /** Label used in error messages. Defaults to `file`. */
  at?: string
}

/**
 * Load a YAML list file into entity templates.
 */
export function loadYamlTable(
  file: string,
  schema: TableSchema,
  options: LoadTableOptions = {},
): EntityTemplate[] {
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    throw new TableLoadError(`Cannot read table ${file}: ${message}`)
  }
  return parseYamlTable(text, schema, { ...options, at: options.at ?? file })
}

/**
 * Parse an already-read YAML list into entity templates.
 */
export function parseYamlTable(
  text: string,
  schema: TableSchema,
  options: LoadTableOptions = {},
): EntityTemplate[] {
  const at = options.at ?? '<table>'
  let raw: unknown
  try {
    raw = parseYaml(text)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    throw new TableLoadError(`${at}: ${message}`)
  }
  if (!Array.isArray(raw)) {
    throw new TableLoadError(`${at} must be a YAML list`)
  }
  return raw.map((row, i) =>
    rowToTemplate(row, schema, options.defaults ?? {}, `${at}[${i}]`),
  )
}

export function rowToTemplate(
  row: unknown,
  schema: TableSchema,
  defaults: Record<string, unknown>,
  at: string,
): EntityTemplate {
  if (!row || typeof row !== 'object' || Array.isArray(row)) {
    throw new TableLoadError(`${at} must be a mapping`)
  }
  const o = row as Record<string, unknown>
  const id = String(o['id'] ?? '')
  if (!id) throw new TableLoadError(`${at} missing id`)

  const merged: Record<string, unknown> = { ...defaults, ...o }
  const props: Record<string, unknown> = {}

  for (const [name, def] of Object.entries(schema.props)) {
    if (name === 'id' || name === 'tags' || name === 'copies') continue
    if (name in merged) {
      props[name] = coerceProp(merged[name], def, `${at}.${name}`)
    } else if (def.default !== undefined) {
      props[name] = structuredClone(def.default)
    } else if (def.required) {
      throw new TableLoadError(`${at} missing required prop "${name}"`)
    }
  }

  // Keep undeclared keys as opaque data so packs can ship extra fields
  // without extending the schema for every one-off.
  for (const [key, value] of Object.entries(merged)) {
    if (key === 'id' || key === 'tags' || key === 'copies') continue
    if (key in schema.props) continue
    if (key in props) continue
    props[key] = value
  }

  if (typeof props['name'] !== 'string' || props['name'].length === 0) {
    props['name'] = titleFromId(id)
  }

  const tags = Array.isArray(merged['tags'])
    ? (merged['tags'] as unknown[]).map((t) => String(t))
    : [...(schema.tags ?? [])]

  const copies = coerceNumber(merged['copies'], 1)

  return {
    id,
    type: schema.type,
    tags,
    copies,
    props,
  }
}

type PropCoercer = (value: unknown, def: PropDefinition, at: string) => unknown

const identityProp: PropCoercer = (value) => value

const propCoercers: Record<PropDefinition['type'], PropCoercer> = {
  number: (value, def) => coerceNumber(value, typeof def.default === 'number' ? def.default : 0),
  string: (value) => (value === undefined || value === null ? '' : String(value)),
  boolean: (value) => Boolean(value),
  list(value, _def, at) {
    if (value === undefined || value === null) return []
    if (!Array.isArray(value)) {
      throw new TableLoadError(`${at} must be a list`)
    }
    return value
  },
  object(value, def, at) {
    if (value === undefined || value === null) {
      return def.default !== undefined ? structuredClone(def.default) : {}
    }
    if (typeof value !== 'object' || Array.isArray(value)) {
      throw new TableLoadError(`${at} must be a mapping`)
    }
    return value
  },
  expression: identityProp,
  entity_ref: identityProp,
}

function coerceProp(value: unknown, def: PropDefinition, at: string): unknown {
  const coerce = propCoercers[def.type] ?? identityProp
  return coerce(value, def, at)
}

function coerceNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

/** Turn `cave_slime` into `Cave Slime` when a row omits `name`. */
export function titleFromId(id: string): string {
  return id
    .split('_')
    .filter((p) => p !== 'class' && p !== 'race' && p !== 'card')
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(' ')
}
