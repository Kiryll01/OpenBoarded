#!/usr/bin/env npx tsx
/**
 * Play a game pack in the terminal.
 *
 *   npm run play
 *   npm run play -- packs/games/dungeon-crawl-like --seed demo --win-level 4
 *   npm run play -- --auto
 */
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  botFor,
  BotController,
  drive,
  formatWinner,
  loadPack,
  type Controller,
  type DecisionRequest,
  type Playable,
  type Winner,
} from '@boardsmith/core'
import { HumanController } from './human.js'

interface PackRuntime {
  createGame: (opts: {
    seed: string
    /** Only set when the player passes --win-level; otherwise the pack's own rules decide. */
    winLevel?: number
    players: Array<{ id: string; name: string; kind: 'human' | 'bot' }>
    gameDir: string
  }) => Playable<unknown> & {
    state: { players: Array<{ id: string; name: string }>; winner: Winner | null }
  }
  renderView: (view: unknown) => string
  /** Optional: the game's own `bot` (or the default weighted bot) is used when absent. */
  botDecide?: (view: unknown, request: DecisionRequest) => unknown
}

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`)
  if (i >= 0) return process.argv[i + 1] ?? fallback
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`))
  if (eq) return eq.slice(name.length + 3)
  return fallback
}

function flag(name: string): boolean {
  return process.argv.includes(`--${name}`)
}

function packDirFromArgs(): string {
  const flagsWithValue = new Set(['seed', 'win-level', 'bots'])
  const args = process.argv.slice(2)
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!
    if (a.startsWith('--')) {
      const name = a.slice(2).split('=')[0]!
      if (!a.includes('=') && flagsWithValue.has(name)) i += 1
      continue
    }
    return path.resolve(a)
  }
  const fromCwd = path.resolve('games/dungeon-crawl-like')
  if (existsSync(path.join(fromCwd, 'pack.yaml'))) return fromCwd
  const here = path.dirname(fileURLToPath(import.meta.url))
  return path.resolve(here, '../../../packs/games/dungeon-crawl-like')
}

async function loadRuntime(scriptPath: string): Promise<PackRuntime> {
  const mod = (await import(pathToFileURL(scriptPath).href)) as Partial<PackRuntime>
  if (typeof mod.createGame !== 'function') {
    throw new Error(`Pack script ${scriptPath} must export createGame()`)
  }
  if (typeof mod.renderView !== 'function') {
    throw new Error(`Pack script ${scriptPath} must export renderView()`)
  }
  return {
    createGame: mod.createGame,
    renderView: mod.renderView,
    ...(typeof mod.botDecide === 'function' ? { botDecide: mod.botDecide } : {}),
  }
}

async function main(): Promise<void> {
  const packDir = packDirFromArgs()
  const pack = loadPack(packDir)
  const script = pack.scriptPaths[0]
  if (!script) throw new Error(`Pack "${pack.manifest.id}" has no scripts to run yet`)
  const runtime = await loadRuntime(script)

  const seed = arg('seed', `live-${Date.now()}`)
  const winLevelArg = arg('win-level', '')
  const winLevel = winLevelArg === '' ? undefined : Number(winLevelArg)
  const auto = flag('auto')
  const botsFlag = Number(arg('bots', '2'))
  const bounds = pack.manifest.players ?? { min: 2, max: 6 }
  const minBots = Math.max(0, bounds.min - 1)
  const maxBots = Math.max(0, bounds.max - 1)
  const bots = Math.min(maxBots, Math.max(minBots, botsFlag))
  const names = ['Scrap', 'Nib', 'Moss', 'Pebble', 'Cinder']

  const players = [
    { id: 'you', name: 'You', kind: auto ? 'bot' as const : 'human' as const },
    ...Array.from({ length: bots }, (_, i) => ({
      id: `bot${i + 1}`,
      name: names[i] ?? `Bot${i + 1}`,
      kind: 'bot' as const,
    })),
  ]

  const game = runtime.createGame({ seed, ...(winLevel !== undefined ? { winLevel } : {}), players, gameDir: pack.dir })
  // The game's own bot first, then the pack's legacy `botDecide`, then the hint-weighted default.
  const botBrain = botFor(game, runtime.botDecide, seed)
  const bot = new BotController(botBrain)
  const human = new HumanController({
    render: runtime.renderView,
    fallback: (view, request) => botBrain.decide(view, request),
  })
  const controllers: Record<string, Controller> = {}
  for (const p of game.state.players) {
    const spec = players.find((s) => s.id === p.id)
    controllers[p.id] = spec?.kind === 'human' && !auto ? human : bot
  }

  console.log()
  console.log(`${pack.manifest.name}  ·  OpenBoarded`)
  console.log(`Pack ${pack.manifest.id}@${pack.manifest.version}  ·  seed ${seed}  ·  ${players.length} players`)
  console.log('Select actions with ↑/↓ and Enter (paste ↑/↓ from the clipboard also works).')
  console.log()

  const result = await drive(game, controllers)
  const viewer = game.state.players[0]?.id ?? 'you'
  console.log(runtime.renderView(game.view(viewer)))
  console.log()
  if (result.winner?.kind === 'all') {
    console.log('Everyone wins.')
  } else if (result.winner?.kind === 'draw') {
    console.log('Draw.')
  } else if (result.winner?.kind === 'team' || result.winner?.kind === 'player') {
    const label = formatWinner(result.winner, (id) => game.state.players.find((p) => p.id === id)?.name ?? id)
    console.log(`Winner: ${label}`)
  } else {
    console.log('No winner.')
  }
}

main().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
