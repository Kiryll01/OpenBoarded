/**
 * Load a game pack from a directory (D26).
 * Reads pack.yaml, checks the engine range, resolves entry and script paths.
 * `loadPack` does not execute pack scripts.
 * `runPackScripts` executes them in the QuickJS lockdown sandbox (BOO-185,
 * replacing the BOO-165 node:vm sketch — node:vm is not a security boundary).
 */

import { readFileSync } from 'node:fs'
import path from 'node:path'
import { parse as parseYaml } from 'yaml'
import { ENGINE_VERSION } from '../version.js'
import { satisfies } from './semver.js'
import { registerIntoGlobalRegistry } from '../sandbox/api.js'
import { loadPackScriptsSandboxed, type SandboxedPackScripts } from '../sandbox/load.js'
import type { SandboxRegister } from '../sandbox/pack-sandbox.js'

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
 * Execute the `scripts:` entries from a loaded pack inside the QuickJS
 * lockdown sandbox (BOO-185).
 *
 * Scripts are TypeScript-compiled, then run in a WASM QuickJS interpreter
 * with no `require`, no imports outside the pack's own files plus the
 * `@boardsmith/core` facade (`definePrimitive` / `defineRule`), no
 * filesystem, network, clock or unseeded randomness — enforced by the
 * sandbox, not by the guest's cooperation. CPU, memory and stack limits
 * apply (see sandbox/quickjs.ts).
 *
 * Registrations are delivered through `opts.register` (BOO-183 coordination:
 * pass a per-pack scope here once BOO-186 lands); by default they go to the
 * engine's global registry via `registerIntoGlobalRegistry`.
 *
 * Async because loading the WASM module is async; calling into the returned
 * sandbox afterwards is synchronous. The caller owns the returned handle
 * and must `dispose()` it when the pack's functions are no longer needed.
 */
export async function runPackScripts(
  pack: LoadedPack,
  opts: { register?: SandboxRegister } = {},
): Promise<SandboxedPackScripts> {
  return loadPackScriptsSandboxed(pack, { register: opts.register ?? registerIntoGlobalRegistry() })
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
