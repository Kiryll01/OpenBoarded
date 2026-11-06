# Pack script sandbox (BOO-185)

Pack scripts are untrusted. They run inside a **QuickJS interpreter compiled
to WASM** (`quickjs-emscripten`), never in the host's JS realm. This document
covers the spike that validated the technology choice, the boundary design,
the enforced limits, and the integration notes for BOO-186/187.

## Spike: QuickJS-WASM overhead (validates epic decision 4)

Measured on the developer machine (Node 24, Windows, x64) with workloads
shaped after `packs/games/rail-links` (see the claim predicate in its
`game.yaml` and the `scoreRoutes` bot-style scoring pass). Calls cross the
boundary via a cached function handle + one JSON string each way.

| Workload | Trusted (V8) | Sandboxed (QuickJS) | Overhead |
|---|---|---|---|
| `claimable` — small predicate, 8 edges / 12-card hand, 100k calls | 1.2 µs/call | 50.4 µs/call | ~49 µs/call |
| `scoreRoutes` — 100 edges / 45-card hand (large payload), 10k calls | 23.3 µs/call | 943 µs/call | ~920 µs/call |
| `claimable` via naive `evalCode` per call | — | 62.9 µs/call | — |

Setup costs (per process / per box):

- WASM module load (once per process, shared between boxes): **~34 ms**
- Runtime + context per sandbox: **~6 ms**

Also validated in the spike: the interrupt handler stops `while(true){}` and
`setMemoryLimit` caps an allocation bomb — both without host cooperation.

**Verdict: QuickJS-WASM meets the budget; no fallback needed.** The overhead
is dominated by JSON marshaling, not interpretation. Consequences baked into
the design:

- Prefer **coarse-grained calls** (whole view in, whole result out) over
  per-entity calls. A full rail-links bot decision costs ~0.05–1 ms.
- Cache the state snapshot **per game-state version** (`setSnapshot`,
  decision 5) so a burst of calls against one state marshals it once.
- A sandboxed bot answering ~25 decisions/game (measured rail-links average)
  adds single-digit milliseconds per game — invisible next to YAML
  interpretation.

## Boundary design

- **Loading is async, calls are sync** (decision 2): `PackSandbox.load()` /
  `runPackScripts()` are async because the WASM module loads asynchronously;
  `callExport` / `invoke` / bot decisions are synchronous — the WASM
  interpreter runs on the host's stack.
- **Plain data only across the boundary** (decision 5): arguments and return
  values are JSON-marshaled. Host objects never enter the box; guest objects
  never leave it. Read-only snapshots are pushed in via `setSnapshot(version,
  data)` and read by scripts through `getSnapshot()`.
- **TypeScript first**: pack sources are compiled with
  `typescript.transpileModule` (ES2022 ESM) before entering the box;
  `import.meta.url` is rewritten to the module's `file:///` URL. Relative
  imports between pack scripts work (`./bot.js` → `bot.ts` on disk, confined
  to the pack directory).
- **Registration seam** (BOO-183 coordination): `definePrimitive` /
  `defineRule` inside the box forward `({kind, name, meta}, invoke)` to a
  host-provided `SandboxRegister` callback. The sandbox never touches
  registry globals; BOO-186 can pass a per-pack scope without changes here.
- **Script-facing surface** (everything else does not exist in the box):
  `@boardsmith/core` facade → `definePrimitive`, `defineRule`, `getSnapshot`;
  for the CLI runtime additionally `createGameFromPack` (handle bridge) and
  the bot helpers (`SeededRng`, `WeightedBot`, `weightedBot`, `pickWeighted`,
  `optionWeight` — mirrored in-box from `src/rng.ts` / `src/bot/weighted.ts`;
  the rail-links equivalence tests fail if the mirrors diverge). `node:path`
  / `node:url` are pure string shims implemented as host callbacks.

## Limits (enforced by QuickJS, not by guest cooperation)

| Limit | Mechanism | Default |
|---|---|---|
| Memory | `runtime.setMemoryLimit` | 64 MiB |
| Stack | `runtime.setMaxStackSize` | 1 MiB |
| CPU per module load | interrupt handler + wall-clock deadline | 5000 ms |
| CPU per call | interrupt handler + wall-clock deadline | 250 ms |
| Modules | loader whitelist (pack files + host facades) | — |
| Clock / randomness | `Date` and `Math.random` removed from the global | — |
| `process` / `require` / `fetch` / timers | not provided by QuickJS at all | — |

Wall-clock deadlines (not pure CPU time) are a deliberate pragmatic choice;
they also stop a guest that busy-waits on something other than CPU.

## Escape coverage

`src/sandbox/escape.test.ts`: constructor-chain escape, `Function`
constructor, `process`, `require`, `import 'node:fs'`, arbitrary package
imports, infinite loop at load and at call time, memory bomb, stack
exhaustion, box-survives-hostile-call. `src/sandbox/equivalence.test.ts` +
`packs/games/rail-links/scripts/sandbox-equivalence.test.ts`: TS predicate
parity and full-game parity (winner, scores, decision counts, rendered view)
between sandboxed and trusted execution.

## Where the sandbox is wired today

- `runPackScripts` (`pack/load.ts`) — the BOO-165 `node:vm` sketch is
  **replaced**; scripts run in the box. Returns the live sandbox handle
  (caller disposes).
- CLI `play` / `sim` — pack scripts no longer enter the CLI process via
  `import()`. `loadSandboxedPackRuntime(pack)` runs the script in the box:
  `createGame` executes guest-side, the game itself is created host-side via
  the `createGameFromPack` facade (the script only sees an opaque handle),
  `game.bot` / `botDecide` / `renderView` are plain-data calls into the box.
- CLI `check` — never executed pack scripts and still doesn't, so no
  unrestricted code runs during validation. (BOO-186 may add static script
  checks; those should load through this sandbox.)

## Integration notes for BOO-186 / BOO-187

1. **Async load**: `loadPackDefinition` / `createGameFromPack` / `check`
   become async where they load scripts — `PackSandbox.load` is async
   (WASM init). Everything after load is synchronous.
2. **Per-pack scope**: pass `register` to `runPackScripts` /
   `loadPackScriptsSandboxed` to route `definePrimitive`/`defineRule` into a
   BOO-183 pack scope instead of the global registry. `invoke` closes over
   the pack's own box, so same-named primitives in two packs don't clash.
3. **Primitive ctx shape**: sandboxed primitive `run` currently receives the
   engine `args` record as its single argument; state access goes through
   `getSnapshot()`. The host decides what the snapshot contains
   (`setSnapshot(version, data)`) — BOO-186/187 should define the ctx
   projection (and state-version source) here.
4. **CLI shim surface is temporary**: the `createGameFromPack` handle bridge
   and the in-box bot-helper mirrors exist so today's pack scripts run
   unchanged. Once pack.yaml can declare the runtime wiring (BOO-186),
   `createGame`/`renderView` shims can shrink to pure pack functions and the
   `node:path`/`node:url` shims can be dropped.
5. **No top-level await** in guest modules (pack scripts are synchronous by
   design). Dynamic `import()` is not covered by the module map and must not
   be relied on; reject it in the checker if it appears.
6. **One box per pack load**; dispose it when the session ends
   (`scripts.dispose()` / `runtime.dispose()`). QuickJS runtimes remain
   usable after an interrupt, but a timed-out primitive should be treated as
   a broken pack, not retried in a loop.
