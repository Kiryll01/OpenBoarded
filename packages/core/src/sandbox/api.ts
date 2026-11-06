/**
 * Sandbox registration API (BOO-185).
 *
 * Pack scripts may only use the surface the sandbox exposes — by default:
 *
 *   import { definePrimitive, defineRule, getSnapshot } from '@boardsmith/core'
 *
 * `definePrimitive` and `defineRule` share the same shape
 * (`{ name, params, returns, run }`); `run` takes plain-data arguments and
 * returns plain data. Nothing else crosses the boundary: no host objects,
 * no engine internals.
 *
 * On the host side, registrations are delivered through the `SandboxRegister`
 * callback the caller of the sandbox provides — the sandbox never reaches
 * into registry globals itself (BOO-183 coordination). `registerIntoGlobal-
 * Registry` is the legacy adapter that keeps `runPackScripts` registering
 * primitives into the engine's global registry until BOO-186 introduces
 * per-pack scopes.
 */

import { definePrimitive as _definePrimitive } from '../primitives/registry.js'
import type { ParamSchema, ParamType } from '../primitives/registry.js'
import type { SandboxRegister } from './pack-sandbox.js'

/**
 * Rules a sandboxed script defined via `defineRule`, keyed by name.
 * Placeholder until BOO-183/BOO-184 land the real rule scope; exported so
 * tests (and later the pack loader) can see what a script registered.
 */
export const sandboxRegisteredRules = new Map<
  string,
  { meta: Record<string, unknown>; invoke: (args: unknown[]) => unknown }
>()

function asParams(value: unknown): Record<string, ParamSchema> {
  return (value ?? {}) as Record<string, ParamSchema>
}

function asReturns(value: unknown): ParamType {
  return (value ?? { kind: 'any' }) as ParamType
}

/**
 * Default `SandboxRegister`: primitives go to the engine's global registry
 * (current behavior), rules are collected in `sandboxRegisteredRules`.
 *
 * The registered primitive's `run(ctx, args)` forwards to the script's
 * `run` inside the box with `args` as its single argument; the `ctx`
 * snapshot bridging is intentionally minimal here — BOO-183/186 define the
 * per-pack scope and the ctx shape the script sees.
 */
export function registerIntoGlobalRegistry(): SandboxRegister {
  return (kind, name, meta, invoke) => {
    if (kind === 'primitive') {
      _definePrimitive({
        name,
        params: asParams(meta['params']),
        returns: asReturns(meta['returns']),
        ...(meta['isPausePoint'] === true ? { isPausePoint: true } : {}),
        ...(meta['openArgs'] === true ? { openArgs: true } : {}),
        run: (_ctx, args) => invoke([args]),
      })
      return
    }
    sandboxRegisteredRules.set(name, { meta, invoke })
  }
}
