/**
 * @boardsmith/core
 *
 * Node entry. Re-exports the browser entry (browser.ts) and adds what needs
 * Node: loading games and tables from disk, packs and the pack-script sandbox
 * (QuickJS + the TypeScript transpiler). Importing it installs `node:fs` as
 * the loader's default file access, as before BOO-336.
 */

import './node/files.js'

export * from './browser.js'

// --- Node only: files on disk ------------------------------------------------

export { loadGameYaml, loadGameYamlSync, loadYamlTable } from './node/load.js'
export { nodeFiles } from './node/files.js'
export { createGameFromPack, loadPackDefinition } from './flow/from-pack.js'
export type { CreateGameFromPackOptions } from './flow/from-pack.js'

export { loadPack, PackError, runPackScripts } from './pack/load.js'
export type { LoadedPack, PackManifest } from './pack/load.js'

// --- Pack script sandbox (QuickJS lockdown, BOO-185) ------------------------

export { QuickJsBox, SandboxError, DEFAULT_SANDBOX_LIMITS } from './sandbox/quickjs.js'
export type { SandboxLimits, SandboxErrorKind } from './sandbox/quickjs.js'
export { PackSandbox, transpileForSandbox, BASE_FACADE_MODULE } from './sandbox/pack-sandbox.js'
export type {
  PackSandboxOptions,
  SandboxRegister,
  SandboxRegistrationKind,
} from './sandbox/pack-sandbox.js'
export { loadPackScriptsSandboxed } from './sandbox/load.js'
export type { SandboxedPackScripts, LoadPackScriptsOptions } from './sandbox/load.js'
export { loadSandboxedPackRuntime } from './sandbox/pack-runtime.js'
export type { SandboxPackRuntime, SandboxCreateGameOptions } from './sandbox/pack-runtime.js'
export { registerIntoGlobalRegistry, sandboxRegisteredRules } from './sandbox/api.js'
