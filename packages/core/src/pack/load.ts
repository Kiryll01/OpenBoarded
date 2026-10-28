/**
 * Load a game pack from a directory (D26).
 * Reads pack.yaml, checks the engine range, resolves entry and script paths.
 * `loadPack` does not execute pack scripts.
 * `runPackScripts` executes them in a sandbox (BOO-165).
 */

import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import path from 'node:path'
import { parse as parseYaml } from 'yaml'
import { ENGINE_VERSION } from '../version.js'
import { satisfies } from './semver.js'
import { buildSandboxContext } from '../sandbox/api.js'

export class PackError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PackError'
  }
}

export interface PackManifest {
  id: string
  name: string
  version: string
  engine: string
  entry: string
  scripts: string[]
  license?: string
  players?: { min: number; max: number }
}

export interface LoadedPack {
  dir: string
  manifest: PackManifest
  entryPath: string
  scriptPaths: string[]
}

export function loadPack(packDir: string, engineVersion = ENGINE_VERSION): LoadedPack {
  const dir = path.resolve(packDir)
  const file = path.join(dir, 'pack.yaml')
  let rawText: string
  try {
    rawText = readFileSync(file, 'utf8')
  } catch {
    throw new PackError(`No pack.yaml in ${dir}`)
  }
  let raw: unknown
  try {
    raw = parseYaml(rawText)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    throw new PackError(`Invalid YAML in ${file}: ${message}`)
  }
  const manifest = parseManifest(raw, file)
  if (!satisfies(engineVersion, manifest.engine)) {
    throw new PackError(
      `Pack "${manifest.id}" requires engine ${manifest.engine}; this engine is ${engineVersion}`,
    )
  }
  return {
    dir,
    manifest,
    entryPath: path.join(dir, manifest.entry),
    scriptPaths: manifest.scripts.map((s) => path.join(dir, s)),
  }
}

/**
 * Execute the `scripts:` entries from a loaded pack inside a sandbox.
 *
 * Each script runs in a fresh Node.js vm context that exposes only the
 * documented pack API (`definePrimitive`, read-only state accessors, `onEvent`).
 * Scripts cannot use `import`, `require`, or any engine-internal reference —
 * those identifiers simply do not exist in the context, so any attempt throws
 * a clear ReferenceError wrapped in a PackError.
 *
 * TypeScript scripts (.ts) are read as raw source.  Callers that need
 * TypeScript compilation should transpile first and pass the compiled output;
 * for this milestone only plain-JS script bodies are supported in the sandbox.
 */
export function runPackScripts(pack: LoadedPack): void {
  const context = buildSandboxContext()
  const sandbox = vm.createContext(context)

  for (const scriptPath of pack.scriptPaths) {
    let source: string
    try {
      source = readFileSync(scriptPath, 'utf8')
    } catch {
      throw new PackError(`Cannot read script: ${scriptPath}`)
    }
    try {
      vm.runInContext(source, sandbox, { timeout: 5000, filename: scriptPath })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      throw new PackError(`Script "${scriptPath}" failed in sandbox: ${message}`)
    }
  }
}

function parseManifest(raw: unknown, file: string): PackManifest {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new PackError(`${file} must be a mapping`)
  }
  const o = raw as Record<string, unknown>
  const id = str(o['id'], 'id', file)
  const name = str(o['name'], 'name', file)
  const version = str(o['version'], 'version', file)
  const engine = str(o['engine'], 'engine', file)
  const entry = typeof o['entry'] === 'string' ? o['entry'] : 'game.yaml'
  const scripts = strList(o['scripts'])
  const license = typeof o['license'] === 'string' ? o['license'] : undefined
  const playersRaw = o['players']
  let players: PackManifest['players']
  if (playersRaw && typeof playersRaw === 'object' && !Array.isArray(playersRaw)) {
    const p = playersRaw as Record<string, unknown>
    players = {
      min: num(p['min'], 1),
      max: num(p['max'], 6),
    }
  }
  return {
    id,
    name,
    version,
    engine,
    entry,
    scripts,
    ...(license ? { license } : {}),
    ...(players ? { players } : {}),
  }
}

function str(value: unknown, field: string, file: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new PackError(`${file} missing ${field}`)
  }
  return value
}

function strList(value: unknown): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) throw new PackError('scripts must be a list of paths')
  return value.map((item) => {
    if (typeof item !== 'string') throw new PackError('scripts must be a list of paths')
    return item
  })
}

function num(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}
