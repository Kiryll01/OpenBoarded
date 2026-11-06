/**
 * Pack script sandbox (BOO-185) — the boundary between the engine and
 * untrusted pack code.
 *
 * Boundary contract (epic decisions 2, 3, 5):
 *  - Pack scripts run inside a QuickJS-WASM box from the first release;
 *    there is no trusted in-process mode.
 *  - Loading is async (`PackSandbox.load`); calling an already-loaded
 *    function is synchronous (`callExport`, `invoke`).
 *  - Functions receive read-only plain-data snapshots and return plain data.
 *    Snapshots can be cached per game-state version via `setSnapshot` so a
 *    burst of calls against one state pays the marshal cost once.
 *  - Script-defined functions are registered through the narrow
 *    `SandboxRegister` callback (`kind, name, meta, invoke`) so the host can
 *    point registrations at the global registry (legacy) or a per-pack scope
 *    (BOO-183/186) without the sandbox knowing the difference.
 *
 * Script-facing surface (everything else is absent — no require, no imports
 * beyond the allowed module map, no Date / Math.random / process / fs):
 *  - `definePrimitive(def)` / `defineRule(def)` from `@boardsmith/core`
 *  - `getSnapshot()` — the cached plain-data snapshot, if the host set one
 *  - whatever the host adds through `modules` / `hostFunctions`
 */

import ts from 'typescript'
import { QuickJsBox, SandboxError, type SandboxLimits } from './quickjs.js'

export type SandboxRegistrationKind = 'primitive' | 'rule'

/**
 * Narrow registration callback the host provides (BOO-183 coordination):
 * the sandbox reports what the script defined; the host decides where it
 * lands. `invoke` calls the script's `run` inside the box, synchronously.
 */
export type SandboxRegister = (
  kind: SandboxRegistrationKind,
  name: string,
  meta: Record<string, unknown>,
  invoke: (args: unknown[]) => unknown,
) => void

export interface PackSandboxOptions {
  /** Guest modules as `normalized name -> JS source` (facades, shims). */
  modules?: Record<string, string>
  /**
   * Guest modules as `normalized name -> TS/JS source`, transpiled on load.
   * A lookup function allows lazy sources (e.g. reading pack files on
   * demand); a missing module must yield undefined.
   */
  tsModules?: Record<string, string> | ((normalizedName: string) => string | undefined)
  /** Host callbacks exposed as guest globals (plain data in, plain data out). */
  hostFunctions?: Record<string, (...args: unknown[]) => unknown>
  /** Registration callback for definePrimitive / defineRule. */
  register?: SandboxRegister
  limits?: Partial<SandboxLimits>
}

/**
 * In-box bootstrap: registration table, snapshot cache, host-call error
 * unwrapping, and the entry-module call helpers (they read
 * `globalThis.__entry` lazily, after the entry module has been evaluated).
 */
const SANDBOX_PRELUDE = `
globalThis.__sandboxDefs = Object.create(null)
globalThis.__snapshot = undefined
globalThis.getSnapshot = function () { return globalThis.__snapshot }
globalThis.__hostCall = function (fnName) {
  var args = Array.prototype.slice.call(arguments, 1)
  var raw = globalThis[fnName].apply(undefined, args)
  if (typeof raw !== 'string') return raw
  var parsed = JSON.parse(raw)
  if (parsed && typeof parsed === 'object' && parsed.__sandboxHostError) {
    throw new Error('host: ' + parsed.__sandboxHostError)
  }
  return parsed
}
globalThis.__sandboxRegister = function (kind, def) {
  if (!def || typeof def.name !== 'string' || def.name.length === 0) {
    throw new Error(kind + ' definition needs a string name')
  }
  globalThis.__sandboxDefs[kind + ':' + def.name] = def
  var meta = {}
  for (var k of Object.keys(def)) if (k !== 'run') meta[k] = def[k]
  globalThis.__hostCall('__hostRegister', kind, def.name, JSON.stringify(meta))
}
globalThis.__sandboxInvoke = function (kind, name, args) {
  var def = globalThis.__sandboxDefs[kind + ':' + name]
  if (!def || typeof def.run !== 'function') throw new Error('no sandbox ' + kind + ' named ' + name)
  return def.run.apply(undefined, args)
}
globalThis.__sandboxSetSnapshot = function (data) { globalThis.__snapshot = data }
globalThis.__sandboxCallEntry = function (name, args) {
  var ns = globalThis.__entry
  var fn = ns && ns[name]
  if (typeof fn !== 'function') throw new Error('sandbox: entry has no function export "' + name + '"')
  return fn.apply(undefined, args)
}
globalThis.__sandboxExportNames = function () { return Object.keys(globalThis.__entry || {}) }
`

/** The base `@boardsmith/core` facade: registration + snapshot access only. */
export const BASE_FACADE_MODULE = `
export function definePrimitive(def) { globalThis.__sandboxRegister('primitive', def) }
export function defineRule(def) { globalThis.__sandboxRegister('rule', def) }
export function getSnapshot() { return globalThis.__snapshot }
`

/** Compile TypeScript to plain ES2022 ESM; rewrite import.meta.url to the module name. */
export function transpileForSandbox(source: string, moduleName: string): string {
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
    },
    fileName: moduleName,
  })
  return outputText.replace(/import\.meta\.url/g, JSON.stringify(moduleName))
}

export class PackSandbox {
  private readonly box: QuickJsBox
  private readonly invokeFnId: number
  private readonly setSnapshotFnId: number
  private readonly callEntryFnId: number
  private readonly exportNamesFnId: number
  private snapshotVersion: string | number | null = null
  private snapshotJson: string | null = null
  private readonly globalFnIds = new Map<string, number>()

  private constructor(box: QuickJsBox) {
    this.box = box
    this.invokeFnId = box.registerFunction(box.getGlobal('__sandboxInvoke'))
    this.setSnapshotFnId = box.registerFunction(box.getGlobal('__sandboxSetSnapshot'))
    this.callEntryFnId = box.registerFunction(box.getGlobal('__sandboxCallEntry'))
    this.exportNamesFnId = box.registerFunction(box.getGlobal('__sandboxExportNames'))
  }

  /**
   * Create the box, install facades and host functions, then load `entry`
   * (a normalized module name present in `modules` / `tsModules`) and its
   * import graph. Async because the WASM module itself loads asynchronously.
   */
  static async load(entry: string, opts: PackSandboxOptions = {}): Promise<PackSandbox> {
    const box = await QuickJsBox.create(opts.limits)
    let sandbox: PackSandbox
    try {
      box.defineHostFunction('__hostRegister', (kind: unknown, name: unknown, metaJson: unknown) => {
        if (!opts.register) return undefined
        const k = kind as SandboxRegistrationKind
        const n = String(name)
        const meta = JSON.parse(String(metaJson)) as Record<string, unknown>
        opts.register(k, n, meta, (args) => sandbox.invoke(k, n, args))
        return undefined
      })
      for (const [name, fn] of Object.entries(opts.hostFunctions ?? {})) {
        box.defineHostFunction(name, fn)
      }

      box.evalScript(SANDBOX_PRELUDE, 'sandbox:bootstrap.js')
      sandbox = new PackSandbox(box)

      const jsModules = new Map<string, string>(Object.entries(opts.modules ?? {}))
      if (!jsModules.has('@boardsmith/core')) jsModules.set('@boardsmith/core', BASE_FACADE_MODULE)
      const rawTsModules = opts.tsModules
      const lookupTs =
        typeof rawTsModules === 'function'
          ? rawTsModules
          : (name: string): string | undefined =>
              (rawTsModules as Record<string, string> | undefined)?.[name]
      const compiled = new Map<string, string>()
      const compile = (name: string): string | undefined => {
        const cached = compiled.get(name) ?? jsModules.get(name)
        if (cached !== undefined) return cached
        const raw = lookupTs(name)
        if (raw === undefined) return undefined
        const js = transpileForSandbox(raw, name)
        compiled.set(name, js)
        return js
      }

      const resolve = (base: string, requested: string): string | undefined => {
        // Bare specifiers (facades, shims) must be provided by the host.
        // Unresolvable requests pass through unchanged so the module loader
        // can fail with a message that names the offender.
        if (!requested.startsWith('.') && !requested.startsWith('file://') && !requested.startsWith('/')) {
          return compile(requested) !== undefined ? requested : requested
        }
        let url: URL
        try {
          url = new URL(requested, base)
        } catch {
          return requested
        }
        const href = url.href
        if (compile(href) !== undefined) return href
        // Pack code imports './bot.js' while the file on disk is 'bot.ts'.
        const asTs = href.endsWith('.js') ? `${href.slice(0, -3)}.ts` : undefined
        if (asTs !== undefined && compile(asTs) !== undefined) return asTs
        return href
      }

      box.setModules(compile, resolve)

      if (compile(entry) === undefined) {
        throw new SandboxError('script', `sandbox: entry module not found: ${entry}`)
      }
      // Evaluate through a wrapper module so the entry's namespace lands on
      // the global object where the host can reach individual exports.
      box.evalModule(
        `import * as __entry from ${JSON.stringify(entry)}\nglobalThis.__entry = __entry\n`,
        'sandbox:entry.js',
      )
      return sandbox
    } catch (err) {
      box.dispose()
      throw err
    }
  }

  /** Names of the entry module's exports. */
  exportNames(): string[] {
    return this.box.callJson(this.exportNamesFnId, []) as string[]
  }

  hasExport(name: string): boolean {
    return this.exportNames().includes(name)
  }

  /**
   * Call an exported function of the entry module with plain-data arguments;
   * returns plain data. Synchronous. Throws SandboxError on guest failure.
   */
  callExport<T = unknown>(exportName: string, args: unknown[] = []): T {
    return this.box.callJson(this.callEntryFnId, [exportName, args]) as T
  }

  /**
   * Invoke a function the script registered via definePrimitive/defineRule.
   * `args` are passed to the script's `run` as positional arguments.
   */
  invoke(kind: SandboxRegistrationKind, name: string, args: unknown[]): unknown {
    return this.box.callJson(this.invokeFnId, [kind, name, args])
  }

  /**
   * Call a global guest function by name (resolved and cached on first
   * use). For host-side wrappers around guest objects — e.g. the pack
   * runtime's bot dispatch — not for pack-defined registrations.
   */
  callGlobal<T = unknown>(name: string, args: unknown[] = []): T {
    let id = this.globalFnIds.get(name)
    if (id === undefined) {
      const handle = this.box.getGlobal(name)
      if (this.box.typeof(handle) !== 'function') {
        handle.dispose()
        throw new SandboxError('script', `sandbox: global "${name}" is not a function`)
      }
      id = this.box.registerFunction(handle)
      this.globalFnIds.set(name, id)
    }
    return this.box.callJson(id, args) as T
  }

  /**
   * Cache a plain-data snapshot inside the box (decision 5). Calls with the
   * same `version` (or identical JSON) skip the marshal entirely; guest code
   * reads the snapshot through the `getSnapshot()` global.
   */
  setSnapshot(version: string | number, data: unknown): void {
    if (version === this.snapshotVersion) return
    const json = JSON.stringify(data) ?? 'null'
    if (json !== this.snapshotJson) {
      this.box.callJson(this.setSnapshotFnId, [JSON.parse(json)])
      this.snapshotJson = json
    }
    this.snapshotVersion = version
  }

  dispose(): void {
    this.box.dispose()
  }
}
