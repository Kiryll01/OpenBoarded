/**
 * Sandboxed pack runtime for hosts that play games (BOO-185) — used by the
 * CLI's play/sim instead of a trusted `import()` of the pack script.
 *
 * The pack script runs inside the QuickJS box. What crosses the boundary:
 *  - `createGame(opts)` — the script's export runs in the box; when it calls
 *    the facade's `createGameFromPack`, the GAME IS CREATED ON THE HOST and
 *    the script only ever sees an opaque numeric handle. The host unwraps
 *    the handle when the script's `createGame` returns.
 *  - `bot` objects passed to `createGameFromPack` stay in the box; the host
 *    wraps them so `game.bot.decide(view, request)` calls back in with a
 *    plain-data view and returns plain data.
 *  - `renderView(view)` / `botDecide(view, request)` exports are plain-data
 *    in / plain-data out calls into the box.
 *
 * Facade modules provided inside the box:
 *  - `@boardsmith/core` — definePrimitive, defineRule, getSnapshot,
 *    createGameFromPack (handle bridge), and the bot helpers
 *    (SeededRng / WeightedBot / weightedBot / pickWeighted / optionWeight,
 *    mirrored from src/rng.ts and src/bot/weighted.ts — keep them in sync;
 *    the sandbox equivalence tests fail if their behavior diverges).
 *  - `node:path`, `node:url` — pure string shims implemented as host
 *    callbacks (path.resolve/dirname/…, fileURLToPath). No filesystem access.
 */

import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { LoadedPack } from '../pack/load.js'
import type { FlowGame } from '../flow/game.js'
import type { Bot } from '../play/actors.js'
import type { DecisionRequest } from '../types/decisions.js'
import { createGameFromPack } from '../flow/from-pack.js'
import { loadPackScriptsSandboxed, type SandboxedPackScripts } from './load.js'
import { BASE_FACADE_MODULE } from './pack-sandbox.js'

/** Options the CLI passes to a pack script's `createGame` export. */
export interface SandboxCreateGameOptions {
  seed: string
  winLevel?: number
  players: Array<{ id: string; name: string; kind: 'human' | 'bot' }>
  gameDir: string
}

export interface SandboxPackRuntime {
  createGame: (opts: SandboxCreateGameOptions) => FlowGame
  /** Present when the script exports it; play requires it, sim doesn't. */
  renderView?: (view: unknown) => string
  botDecide?: (view: unknown, request: DecisionRequest) => unknown
  scripts: SandboxedPackScripts
  dispose(): void
}

/** In-box mirror of src/rng.ts + src/bot/weighted.ts (plain JS, no imports). */
const BOT_HELPERS_MODULE = `
export class SeededRng {
  constructor(seed) { this.state = hashString(seed) }
  getState() { return this.state }
  setState(state) { this.state = state >>> 0 }
  clone() { const c = new SeededRng('0'); c.state = this.state; return c }
  random() {
    this.state = (this.state + 0x6D2B79F5) >>> 0
    let t = this.state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  randomInt(min, max) {
    if (max < min) throw new Error('randomInt: max (' + max + ') < min (' + min + ')')
    return min + Math.floor(this.random() * (max - min + 1))
  }
}
function hashString(s) {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) }
  return h >>> 0
}
export function optionWeight(option) {
  const w = option.weight
  return typeof w === 'number' && Number.isFinite(w) ? Math.max(0, w) : undefined
}
export function pickWeighted(options, rng, mode = 'sample', defaultWeight = 1) {
  if (options.length === 0) throw new Error('pickWeighted: no options')
  if (!options.some((o) => optionWeight(o) !== undefined)) return options[0]
  const weights = options.map((o) => optionWeight(o) ?? defaultWeight)
  const total = weights.reduce((a, b) => a + b, 0)
  if (total <= 0) return options[0]
  if (mode === 'best') {
    let best = 0
    for (let i = 1; i < weights.length; i++) if (weights[i] > weights[best]) best = i
    return options[best]
  }
  let roll = rng.random() * total
  for (let i = 0; i < options.length; i++) {
    if (roll < weights[i]) return options[i]
    roll -= weights[i]
  }
  return options[options.length - 1]
}
export class WeightedBot {
  constructor(opts = {}) {
    this.rng = new SeededRng(opts.seed ?? 'bot')
    this.mode = opts.mode ?? 'sample'
    this.defaultWeight = opts.defaultWeight ?? 1
  }
  decide(_view, request) {
    const options = (request.options ?? []).filter((o) => !o.disabled)
    if (options.length === 0) throw new Error('No legal actions for: ' + request.prompt)
    return pickWeighted(options, this.rng, this.mode, this.defaultWeight).value
  }
}
export function weightedBot(opts = {}) {
  const bot = new WeightedBot(opts)
  return (view, request) => bot.decide(view, request)
}
`

/**
 * `@boardsmith/core` facade for pack runtime scripts. Bots handed to
 * createGameFromPack stay in the box under an id; the host calls them back
 * through `__sandboxBotDecide`.
 */
const CORE_FACADE_MODULE = `
${BASE_FACADE_MODULE}
globalThis.__sandboxBots = Object.create(null)
globalThis.__sandboxBotSeq = 0
globalThis.__sandboxBotDecide = function (id, view, request) {
  var bot = globalThis.__sandboxBots[id]
  if (!bot || typeof bot.decide !== 'function') throw new Error('sandbox: unknown bot ' + id)
  return bot.decide(view, request)
}
export function createGameFromPack(opts) {
  var o = Object.assign({}, opts)
  if (o.bot) {
    var id = ++globalThis.__sandboxBotSeq
    globalThis.__sandboxBots[id] = o.bot
    o.bot = { __sandboxBotId: id }
  }
  return globalThis.__hostCall('__hostCreateGameFromPack', JSON.stringify(o))
}
export { SeededRng, WeightedBot, weightedBot, pickWeighted, optionWeight } from 'sandbox:bot-helpers'
`

/** Pure-string `node:path` shim (host callbacks; no filesystem). */
const PATH_SHIM_MODULE = `
const call = (op, ...args) => globalThis.__hostCall('__hostPath', op, ...args)
export const sep = call('sep')
export const delimiter = call('delimiter')
export function resolve(...args) { return call('resolve', ...args) }
export function join(...args) { return call('join', ...args) }
export function dirname(p) { return call('dirname', p) }
export function basename(p, ext) { return call('basename', p, ext) }
export function extname(p) { return call('extname', p) }
export function normalize(p) { return call('normalize', p) }
export function isAbsolute(p) { return call('isAbsolute', p) }
export function relative(from, to) { return call('relative', from, to) }
export default { sep, delimiter, resolve, join, dirname, basename, extname, normalize, isAbsolute, relative }
`

/** Pure `node:url` shim. */
const URL_SHIM_MODULE = `
export function fileURLToPath(url) { return globalThis.__hostCall('__hostFileURLToPath', String(url)) }
export function pathToFileURL(p) { return globalThis.__hostCall('__hostPathToFileURL', String(p)) }
export default { fileURLToPath, pathToFileURL }
`

const PATH_OPS = new Set([
  'sep', 'delimiter', 'resolve', 'join', 'dirname', 'basename',
  'extname', 'normalize', 'isAbsolute', 'relative',
])

export async function loadSandboxedPackRuntime(pack: LoadedPack): Promise<SandboxPackRuntime> {
  const games = new Map<number, FlowGame>()
  let nextGameHandle = 0

  // Late-bound: set once the sandbox exists; createGame is only ever called
  // after load completes.
  let scripts: SandboxedPackScripts

  const botDecideFor = (botId: number): ((view: unknown, request: DecisionRequest) => unknown) =>
    (view, request) => scripts.sandbox.callGlobal('__sandboxBotDecide', [botId, view, request])

  scripts = await loadPackScriptsSandboxed(pack, {
    modules: {
      '@boardsmith/core': CORE_FACADE_MODULE,
      'sandbox:bot-helpers': BOT_HELPERS_MODULE,
      'node:path': PATH_SHIM_MODULE,
      'node:url': URL_SHIM_MODULE,
    },
    hostFunctions: {
      __hostPath: (op: unknown, ...args: unknown[]) => {
        const name = String(op)
        if (!PATH_OPS.has(name)) throw new Error(`node:path operation not allowed: ${name}`)
        const value = path[name as keyof typeof path]
        return typeof value === 'function'
          ? (value as (...a: unknown[]) => unknown)(...args)
          : value
      },
      __hostFileURLToPath: (url: unknown) => fileURLToPath(String(url)),
      __hostPathToFileURL: (p: unknown) => pathToFileURL(String(p)).href,
      __hostCreateGameFromPack: (optsJson: unknown) => {
        const opts = JSON.parse(String(optsJson)) as SandboxCreateGameOptions & {
          bot?: { __sandboxBotId?: number }
        }
        const botId = opts.bot?.__sandboxBotId
        const bot: Bot | undefined =
          typeof botId === 'number' ? { decide: botDecideFor(botId) } : undefined
        const game = createGameFromPack({
          seed: opts.seed,
          players: opts.players,
          gameDir: opts.gameDir,
          ...(opts.winLevel !== undefined ? { winLevel: opts.winLevel } : {}),
          ...(bot ? { bot } : {}),
        })
        const handle = ++nextGameHandle
        games.set(handle, game)
        return handle
      },
    },
  })

  const runtime: SandboxPackRuntime = {
    createGame: (opts) => {
      const handle = scripts.callExport<number>('createGame', [opts])
      const game = games.get(handle)
      if (!game) {
        throw new Error(
          `Pack script createGame did not return a sandbox game handle (got ${String(handle)}). ` +
            'Pack scripts must build the game via createGameFromPack.',
        )
      }
      return game
    },
    scripts,
    dispose: () => scripts.dispose(),
  }
  if (scripts.hasExport('renderView')) {
    runtime.renderView = (view) => scripts.callExport<string>('renderView', [view])
  }
  if (scripts.hasExport('botDecide')) {
    runtime.botDecide = (view, request) => scripts.callExport('botDecide', [view, request])
  }
  return runtime
}
