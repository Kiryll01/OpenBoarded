/**
 * Load a pack's `scripts:` into the QuickJS sandbox (BOO-185).
 *
 * Each script file becomes a guest module keyed by its `file:///` URL, so
 * relative imports (`./bot.js` resolving to a `bot.ts` on disk) work inside
 * the box. The first script is the entry; its exports are callable through
 * `callExport`.
 */

import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { PackError, type LoadedPack } from '../pack/load.js'
import { PackSandbox, type PackSandboxOptions } from './pack-sandbox.js'

export interface SandboxedPackScripts {
  /** Names of the entry script's exports. */
  exportNames(): string[]
  hasExport(name: string): boolean
  /** Call an entry-script export with plain-data args; returns plain data. */
  callExport<T = unknown>(exportName: string, args?: unknown[]): T
  /** The underlying sandbox (snapshot caching, registered-function invoke). */
  sandbox: PackSandbox
  dispose(): void
}

export interface LoadPackScriptsOptions extends Omit<PackSandboxOptions, 'tsModules'> {
  /** Extra guest modules (`normalized name -> TS/JS source`), transpiled on load. */
  tsModules?: Record<string, string>
  /** Extra facade/shim modules (`normalized name -> JS source`). */
  modules?: Record<string, string>
}

/**
 * Reads pack script sources lazily through the module loader: the entry and
 * anything it imports. Imports are confined to `.ts` / `.js` files under the
 * pack directory — the guest cannot make the host read anywhere else.
 */
export async function loadPackScriptsSandboxed(
  pack: LoadedPack,
  opts: LoadPackScriptsOptions = {},
): Promise<SandboxedPackScripts> {
  const entryPath = pack.scriptPaths[0]
  if (!entryPath) {
    throw new PackError(`Pack "${pack.manifest.id}" has no scripts to run`)
  }
  for (const scriptPath of pack.scriptPaths) {
    try {
      readFileSync(scriptPath)
    } catch {
      throw new PackError(`Cannot read script: ${scriptPath}`)
    }
  }

  const packRoot = path.resolve(pack.dir)
  const explicit = opts.tsModules
  const readPackModule = (name: string): string | undefined => {
    if (explicit && Object.hasOwn(explicit, name)) {
      return explicit[name]
    }
    if (!name.startsWith('file://')) return undefined
    let file: string
    try {
      file = fileURLToPath(name)
    } catch {
      return undefined
    }
    const resolved = path.resolve(file)
    if (resolved !== packRoot && !resolved.startsWith(packRoot + path.sep)) return undefined
    if (!/\.(ts|js|mts|mjs)$/.test(resolved)) return undefined
    try {
      return readFileSync(resolved, 'utf8')
    } catch {
      return undefined
    }
  }

  let sandbox: PackSandbox
  try {
    sandbox = await PackSandbox.load(pathToFileURL(entryPath).href, {
      ...opts,
      tsModules: readPackModule,
    })
  } catch (err) {
    if (err instanceof PackError) throw err
    const message = err instanceof Error ? err.message : String(err)
    throw new PackError(`Script "${entryPath}" failed in sandbox: ${message}`)
  }

  return {
    exportNames: () => sandbox.exportNames(),
    hasExport: (name) => sandbox.hasExport(name),
    callExport: <T = unknown>(name: string, args: unknown[] = []): T => sandbox.callExport<T>(name, args),
    sandbox,
    dispose: () => sandbox.dispose(),
  }
}
