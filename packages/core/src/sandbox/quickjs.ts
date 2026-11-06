/**
 * Low-level QuickJS-in-WASM box (BOO-185).
 *
 * One `QuickJsBox` owns one QuickJS runtime + context. Everything the box
 * executes is plain ECMAScript inside the WASM interpreter: no host objects,
 * no `require`, no filesystem, network, clock or `Math.random` access beyond
 * what the host explicitly injects through `defineHostFunction`.
 *
 * Limits (all enforced by QuickJS itself, not by the guest's cooperation):
 *   - `memoryBytes` — hard allocation cap; a memory bomb fails the allocation.
 *   - `stackBytes`  — recursion / stack cap.
 *   - `loadMs`      — wall-clock budget for evaluating one module.
 *   - `callMs`      — wall-clock budget for one function call into the box.
 * The clock budgets are implemented with the QuickJS interrupt handler, so an
 * infinite loop is interrupted even though it never yields.
 *
 * Calls into the box are SYNCHRONOUS (epic decision 2): the WASM interpreter
 * runs on the host's stack, so `callJson` blocks until the guest returns or
 * the interrupt handler fires.
 */

import { getQuickJS } from 'quickjs-emscripten'
import type {
  JSModuleLoadResult,
  JSModuleNormalizeResult,
  QuickJSContext,
  QuickJSHandle,
  QuickJSRuntime,
  QuickJSWASMModule,
  VmCallResult,
} from 'quickjs-emscripten'

export interface SandboxLimits {
  /** Hard heap cap for the guest. Default 64 MiB. */
  memoryBytes: number
  /** Guest stack cap. Default 1 MiB. */
  stackBytes: number
  /** Wall-clock budget for evaluating one module. Default 5000 ms. */
  loadMs: number
  /** Wall-clock budget per function call into the box. Default 250 ms. */
  callMs: number
}

export const DEFAULT_SANDBOX_LIMITS: SandboxLimits = {
  memoryBytes: 64 * 1024 * 1024,
  stackBytes: 1024 * 1024,
  loadMs: 5000,
  callMs: 250,
}

export type SandboxErrorKind = 'timeout' | 'memory' | 'script'

export class SandboxError extends Error {
  readonly kind: SandboxErrorKind
  constructor(kind: SandboxErrorKind, message: string) {
    super(message)
    this.name = 'SandboxError'
    this.kind = kind
  }
}

/** The WASM module is shared between boxes; loading it costs ~30 ms once. */
let sharedModule: Promise<QuickJSWASMModule> | null = null
function getSharedModule(): Promise<QuickJSWASMModule> {
  sharedModule ??= getQuickJS()
  return sharedModule
}

/**
 * Prelude evaluated in every box before any guest code:
 *  - `__box` — function table + JSON dispatcher used for cheap host→box calls
 *    (one string each way; measured ~50 µs/call for small payloads, see
 *    docs/SANDBOX.md).
 *  - lockdown — `Date` and `Math.random` are removed so guest code has no
 *    clock or unseeded randomness. QuickJS itself provides no `process`,
 *    `require`, `fetch`, timers or `TextEncoder` — they simply do not exist.
 */
const BOX_PRELUDE = `
globalThis.__box = {
  nextId: 0,
  fns: Object.create(null),
  call: function (id, payload) {
    var fn = this.fns[id]
    if (typeof fn !== 'function') throw new Error('sandbox: unknown function id ' + id)
    return JSON.stringify(fn.apply(undefined, JSON.parse(payload)))
  },
}
globalThis.Date = undefined
Math.random = undefined
`

export class QuickJsBox {
  private readonly runtime: QuickJSRuntime
  private readonly ctx: QuickJSContext
  private readonly limits: SandboxLimits
  private deadline = Number.POSITIVE_INFINITY
  private disposed = false

  /** `__box` handle and its `call` / `fns` members, kept for fast calls. */
  private boxHandle!: QuickJSHandle
  private boxCallHandle!: QuickJSHandle
  private boxFnsHandle!: QuickJSHandle
  private moduleLoaderFn: ((normalizedName: string) => string | undefined) | null = null
  private moduleResolver: ((base: string, requested: string) => string | undefined) | null = null

  private constructor(runtime: QuickJSRuntime, limits: SandboxLimits) {
    this.runtime = runtime
    this.limits = limits
    this.ctx = runtime.newContext()
  }

  static async create(partial: Partial<SandboxLimits> = {}): Promise<QuickJsBox> {
    const limits = { ...DEFAULT_SANDBOX_LIMITS, ...partial }
    const quickjs: QuickJSWASMModule = await getSharedModule()
    const runtime = quickjs.newRuntime()
    runtime.setMemoryLimit(limits.memoryBytes)
    runtime.setMaxStackSize(limits.stackBytes)
    const box = new QuickJsBox(runtime, limits)
    runtime.setInterruptHandler(() => Date.now() > box.deadline)
    box.evalScript(BOX_PRELUDE, 'sandbox:prelude.js')
    const global = box.ctx.global
    box.boxHandle = box.ctx.getProp(global, '__box')
    box.boxCallHandle = box.ctx.getProp(box.boxHandle, 'call')
    box.boxFnsHandle = box.ctx.getProp(box.boxHandle, 'fns')
    global.dispose()
    return box
  }

  // --- modules ------------------------------------------------------------

  /**
   * Install the module loader. `load` maps a normalized module name (bare
   * specifier like `@boardsmith/core`, or a `file:///` URL) to JS source;
   * `resolve` maps `(importingModule, specifier)` to a normalized name.
   * Either may return undefined to reject the import.
   */
  setModules(
    load: (normalizedName: string) => string | undefined,
    resolve: (base: string, requested: string) => string | undefined,
  ): void {
    this.moduleLoaderFn = load
    this.moduleResolver = resolve
    this.runtime.setModuleLoader(
      (moduleName): JSModuleLoadResult => {
        const source = this.moduleLoaderFn?.(moduleName)
        if (source === undefined) {
          return { error: new Error(`sandbox: module not allowed: ${moduleName}`) }
        }
        return { value: source }
      },
      (base, requested): JSModuleNormalizeResult => {
        const normalized = this.moduleResolver?.(base, requested)
        if (normalized === undefined) {
          return { error: new Error(`sandbox: module not allowed: ${requested} (from ${base})`) }
        }
        return normalized
      },
    )
  }

  // --- evaluation -----------------------------------------------------------

  /** Evaluate a classic (non-module) script with the load-time budget. */
  evalScript(code: string, filename: string): void {
    this.deadline = Date.now() + this.limits.loadMs
    try {
      const result = this.ctx.evalCode(code, filename, { type: 'global' })
      this.unwrap(result, filename).dispose()
    } finally {
      this.deadline = Number.POSITIVE_INFINITY
    }
  }

  /**
   * Evaluate an ES module (imports resolve through `setModules`) with the
   * load-time budget. Top-level await is not supported — pack scripts are
   * synchronous by design (epic decision 2).
   */
  evalModule(code: string, filename: string): void {
    this.deadline = Date.now() + this.limits.loadMs
    try {
      const result = this.ctx.evalCode(code, filename, { type: 'module' })
      this.unwrap(result, filename).dispose()
      this.runtime.executePendingJobs()
    } finally {
      this.deadline = Number.POSITIVE_INFINITY
    }
  }

  // --- host functions -------------------------------------------------------

  /**
   * Expose a host function to guest code as `globalThis[name]`.
   * Arguments arrive JSON-dumped (plain data only — functions and host
   * objects cannot cross). The result is JSON-stringified for the guest;
   * the guest-side caller is responsible for `JSON.parse`.
   */
  defineHostFunction(name: string, fn: (...args: unknown[]) => unknown): void {
    this.assertAlive()
    const ctx = this.ctx
    const handle = ctx.newFunction(name, (...argHandles) => {
      const args = argHandles.map((h) => ctx.dump(h))
      let result: unknown
      try {
        result = fn(...args)
      } catch (err) {
        result = { __sandboxHostError: err instanceof Error ? err.message : String(err) }
      }
      if (result === undefined) return ctx.undefined
      if (typeof result === 'number') return ctx.newNumber(result)
      if (typeof result === 'boolean') return result ? ctx.true : ctx.false
      return ctx.newString(JSON.stringify(result) ?? 'null')
    })
    ctx.setProp(ctx.global, name, handle)
    handle.dispose()
  }

  // --- calling into the box -------------------------------------------------

  /**
   * Register a guest function handle in the `__box` table and return its id.
   * The handle is consumed (the box keeps its own reference alive).
   */
  registerFunction(fnHandle: QuickJSHandle): number {
    this.assertAlive()
    const id = ++this.nextFnId
    this.ctx.setProp(this.boxFnsHandle, String(id), fnHandle)
    fnHandle.dispose()
    return id
  }
  private nextFnId = 0

  /** Read a global value's handle (caller must dispose). */
  getGlobal(name: string): QuickJSHandle {
    this.assertAlive()
    const global = this.ctx.global
    const handle = this.ctx.getProp(global, name)
    global.dispose()
    return handle
  }

  /** Read a property's handle (caller must dispose). */
  getProp(handle: QuickJSHandle, key: string): QuickJSHandle {
    return this.ctx.getProp(handle, key)
  }

  typeof(handle: QuickJSHandle): string {
    return this.ctx.typeof(handle)
  }

  /** Dump a handle to plain host data (deep copy). */
  dump(handle: QuickJSHandle): unknown {
    return this.ctx.dump(handle)
  }

  /**
   * Call a registered box function with plain-data arguments; returns plain
   * data. Synchronous. Enforces the per-call wall-clock budget.
   */
  callJson(fnId: number, args: unknown[], budgetMs?: number): unknown {
    this.assertAlive()
    const payload = this.ctx.newString(JSON.stringify(args ?? []))
    const idHandle = this.ctx.newString(String(fnId))
    this.deadline = Date.now() + (budgetMs ?? this.limits.callMs)
    try {
      const result = this.ctx.callFunction(this.boxCallHandle, this.boxHandle, [idHandle, payload])
      const value = this.unwrap(result, `sandbox call ${fnId}`)
      // The guest dispatcher returns a JSON string, or undefined when the
      // called function returned undefined (JSON.stringify(undefined)).
      const isString = this.ctx.typeof(value) === 'string'
      const json = isString ? this.ctx.getString(value) : undefined
      value.dispose()
      return json === undefined ? undefined : (JSON.parse(json) as unknown)
    } finally {
      idHandle.dispose()
      payload.dispose()
      this.deadline = Number.POSITIVE_INFINITY
    }
  }

  // --- lifecycle ------------------------------------------------------------

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.boxCallHandle.dispose()
    this.boxFnsHandle.dispose()
    this.boxHandle.dispose()
    this.ctx.dispose()
    this.runtime.dispose()
  }

  private assertAlive(): void {
    if (this.disposed) throw new SandboxError('script', 'sandbox: already disposed')
  }

  /**
   * Unwrap a VmCallResult and convert failures to SandboxError.
   * The caller sets `this.deadline` BEFORE running the guest code.
   */
  private unwrap(result: VmCallResult<QuickJSHandle>, what: string): QuickJSHandle {
    if ('error' in result && result.error) {
      const err = result.error
      const dumped = this.ctx.dump(err) as { name?: string; message?: string; stack?: string } | undefined
      err.dispose()
      const message = dumped?.message ?? 'unknown sandbox error'
      const stack = dumped?.stack ? `\n${dumped.stack}` : ''
      const kind: SandboxErrorKind = /interrupted/i.test(message)
        ? 'timeout'
        : /out of memory|memory/i.test(message)
          ? 'memory'
          : 'script'
      throw new SandboxError(kind, `${what}: ${message}${stack}`)
    }
    return result.value
  }
}
