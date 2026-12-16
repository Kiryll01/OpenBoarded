# Embedding the engine: install, browser entry, saves

How another application (a web app, a game client) uses `@boardsmith/core`: installing it from git, the two entries, and saving and loading a game. Added in BOO-336.

## Install as a git dependency

The package lives in a subfolder of this repository, so the dependency names a commit and the folder. With pnpm:

```jsonc
"@boardsmith/core": "github:Kiryll01/OpenBoarded#<full commit hash>&path:/packages/core"
```

- Pin a **full commit hash** that is on GitHub (pushed), never a branch.
- The package is TypeScript; on install pnpm runs its `prepare` script (`tsc`, TypeScript 5, in a temporary copy with its own `npm install`), so the installed package holds compiled `dist/*.js` and `dist/*.d.ts`. The consumer never compiles Boardsmith's source and may use any TypeScript version.
- pnpm 10+ runs the build of a git dependency only when it is allowed. pnpm 11 wants the exact dependency in `allowBuilds` (`pnpm-workspace.yaml`); the package name alone is not enough:

  ```yaml
  allowBuilds:
    "@boardsmith/core@github:Kiryll01/OpenBoarded#<hash>&path:/packages/core": true
  ```

  Without it the install stops with `ERR_PNPM_GIT_DEP_PREPARE_NOT_ALLOWED`, and the message names the exact key to add (tested with pnpm 11.28 and a `git+file:` URL of this repository).
- Runtime dependency: `yaml` only. `typescript` and `quickjs-emscripten` are **optional peer dependencies**: only the Node entry's pack-script sandbox needs them, so install them yourself if you use `loadPack` or the sandbox. The sandbox is tested with TypeScript 5; the peer range is open (`>=5.5.0`) so that a consumer on a newer TypeScript, which never loads the sandbox, gets no peer warning (pnpm links an optional peer the consumer already has).

Inside this repository the workspace packages still run from source: the `exports` map has a `boardsmith-source` condition that points at `src/`; the CLI uses it (`tsx --conditions=boardsmith-source`, `customConditions` in its tsconfig). Outside, the condition is unknown and `dist/` is used.

## Two entries

| Import | What it has | Imports |
| -- | -- | -- |
| `@boardsmith/core/browser` | The engine: load a game from **text** (`loadGameYamlText`, `loadFlowGameYamlText`, `parseYamlTable`), `FlowGame`, views, bots, RNG, saves | `yaml` only. No `node:*`, no `typescript`, no `quickjs-emscripten` (checked by `browser.test.ts`) |
| `@boardsmith/core` | Everything above, plus loading from disk (`loadGameYaml`, `loadGameYamlSync`, `loadYamlTable`, `createGameFromPack`), packs (`loadPack`) and the pack-script sandbox | `node:fs`, `node:path`, `node:url`, `typescript`, `quickjs-emscripten` |

A bundler (Vite, esbuild) builds the browser entry with no stand-ins or aliases.

Table files a `game.yaml` names (`entities.<type>.tables`) are read through a `FileAccess`. The Node entry installs one backed by `node:fs`. In the browser, give the files from memory:

```ts
import { FlowGame, loadFlowGameYamlText, memoryFiles } from '@boardsmith/core/browser'

const { definition } = loadFlowGameYamlText(gameYaml, 'game.yaml', {
  files: memoryFiles({ 'cards/doors.yaml': doorsYaml }), // only if the game has tables
})
const game = new FlowGame({ definition, seed: 'abc', players: [{ id: 'p1', name: 'Ilen', kind: 'human' }] })
```

Without `files` and without an installed access, a table is a load error that says so.

## Save and load

A save is **not** a copy of the state. It is the game's identity, the seed and the answers in order; loading starts a fresh game and replays the answers. Because the engine is deterministic (same seed + same answers = same game, [D7](../DECISIONS.md#d7--pause--resume-via-replay)), the loaded game has the same state, the same open question and the same position of the dice (RNG).

```ts
import { loadSave, recordGame, SaveRefusedError } from '@boardsmith/core/browser'

const game = recordGame({ definition, seed, players, gameVersion: '0.1.0' })
let r = game.start()
r = game.submit(choice)            // as FlowGame.submit; every accepted answer is recorded
const save = game.save()           // plain JSON
localStorage.setItem('slot', JSON.stringify(save))

try {
  const again = loadSave(JSON.parse(text), { definition, gameVersion: '0.1.0' })
  again.current                    // the DriveResult after the last replayed answer
} catch (e) {
  if (e instanceof SaveRefusedError) show(e.message) // readable reason, e.kind for code
}
```

`RecordedGame` is `Playable`, so `drive()` and bots work with it; `game.game` is the underlying `FlowGame`.

### Format (save version 1)

```json
{
  "format": "boardsmith.save",
  "saveVersion": 1,
  "engine": "0.0.1",
  "game": { "id": "Signal Hunt", "version": "0.1.0" },
  "rules": "sha256:<64 hex>",
  "bindings": null,
  "seed": "hunt-1",
  "players": [{ "id": "p1", "name": "Ilen", "kind": "human" }],
  "choices": ["travel", "relay", "scan"]
}
```

| Field | Meaning |
| -- | -- |
| `format`, `saveVersion` | This format; a different version is refused (no migration yet) |
| `engine` | `ENGINE_VERSION` of the engine that made it; must equal the running engine |
| `game.id` | `definition.id` (the `game:`/`id:` of game.yaml) |
| `game.version` | The host's version of its game content (`gameVersion`), or null |
| `rules` | `rulesFingerprint(definition)`: SHA-256 of a canonical JSON of the whole `GameDefinition` (keys sorted, Maps and Sets as sorted entries, functions by name). Pure JavaScript, the same in Node and in a browser |
| `bindings` | SHA-256 of the starting `bindings` given to the game, or null when there were none. The bindings themselves are not stored |
| `seed`, `players` | As given to the game |
| `choices` | The value of every accepted answer, in order (a `DecisionAnswer` is stored as its `value`). Must be JSON; a refused answer is not recorded |

### Loading refuses, with a readable message (`SaveRefusedError.kind`)

| kind | When |
| -- | -- |
| `format` | Not a save, or seed/players/choices/rules missing |
| `save-version` | Another `saveVersion` |
| `engine` | Another engine version |
| `game` | A save of another game |
| `game-version` | Another `gameVersion` |
| `rules` | Same game, different rules (the fingerprint differs) |
| `bindings` | Different starting bindings |
| `choice` | An answer is no longer offered during replay, or there is no open question left (message names the answer: "Answer 3 of 40 cannot be replayed: ...") |

### Notes

- Cost: loading replays every answer. A save of 500 answers on a three-place board loads in about 19 ms in Node 22 (`save.test.ts` prints it).
- Undo is a shorter save: replay `choices` without the last entries.
- A bot's answers go through `submit` and are recorded like any other. A storyteller runs inside the game and is replayed, so it must be deterministic (the game's seeded RNG, not `Math.random`).
- Actions from outside the rules (a game master changing the state) are not part of the format.
