#!/usr/bin/env npx tsx
/**
 * Batch bot simulation of a game pack.
 *
 *   npm run sim -- ../boardsmith-packs/games/tic-tac-toe --runs 50
 *   npm run sim -- ../boardsmith-packs/games/tic-tac-toe --runs 100 --seed myseed
 */
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  BotController,
  driveSync,
  formatWinner,
  weightedBot,
  loadPack,
  type Controller,
  type DecisionRequest,
  type Playable,
  type Winner,
} from '@boardsmith/core'

interface PackScript {
  createGame: (opts: {
    seed: string
    players: Array<{ id: string; name: string; kind: 'human' | 'bot' }>
    gameDir?: string
    winLevel?: number
  }) => Playable<unknown> & {
    state: { players: Array<{ id: string; name: string }> }
  }
  botDecide?: (view: unknown, request: DecisionRequest) => unknown
}

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`)
  if (i >= 0) return process.argv[i + 1] ?? fallback
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`))
  if (eq) return eq.slice(name.length + 3)
  return fallback
}

function packDirFromArgs(): string {
  const flagsWithValue = new Set(['runs', 'seed'])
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
  const fromCwd = path.resolve('games/tic-tac-toe')
  if (existsSync(path.join(fromCwd, 'pack.yaml'))) return fromCwd
  const here = path.dirname(fileURLToPath(import.meta.url))
  return path.resolve(here, '../../../../boardsmith-packs/games/tic-tac-toe')
}

async function loadScript(scriptPath: string): Promise<PackScript> {
  const mod = (await import(pathToFileURL(scriptPath).href)) as Partial<PackScript>
  if (typeof mod.createGame !== 'function') {
    throw new Error(`Pack script ${scriptPath} must export createGame()`)
  }
  return {
    createGame: mod.createGame,
    ...(typeof mod.botDecide === 'function' ? { botDecide: mod.botDecide } : {}),
  }
}

async function main(): Promise<void> {
  const packDir = packDirFromArgs()
  const pack = loadPack(packDir)
  const scriptPath = pack.scriptPaths[0]
  if (!scriptPath) {
    throw new Error(`Pack "${pack.manifest.id}" has no scripts — YAML-only packs not yet supported by sim`)
  }
  const script = await loadScript(scriptPath)

  const runs = Math.max(1, Number(arg('runs', '1000')))
  const baseSeed = arg('seed', 'sim')

  const bounds = pack.manifest.players ?? { min: 2, max: 2 }
  const playerCount = bounds.min
  const playerNames = ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Zeta']
  const players = Array.from({ length: playerCount }, (_, i) => ({
    id: `p${i + 1}`,
    name: playerNames[i] ?? `P${i + 1}`,
    kind: 'bot' as const,
  }))

  let ended = 0
  let failures = 0
  let totalDecisions = 0
  const winnerCounts = new Map<string, number>()

  process.stdout.write(`Simulating ${pack.manifest.name} × ${runs} runs...\n`)

  for (let i = 0; i < runs; i++) {
    const seed = `${baseSeed}-${i}`
    let decisions = 0
    try {
      const game = script.createGame({ seed, players, gameDir: pack.dir })
      const ids = game.state.players.map((p) => p.id)
      const controllers: Record<string, Controller> = {}
      // Pack bot if it ships one; otherwise legal actions biased by YAML `bot.weight` hints (D20).
      const bot = new BotController(script.botDecide ?? weightedBot({ seed }))
      for (const id of ids) controllers[id] = bot

      const result = driveSync(game, controllers, {
        maxDecisions: 5000,
        onDecision: () => { decisions += 1 },
      })

      if (result.ended) ended += 1
      totalDecisions += decisions
      const key = formatWinner(result.winner)
      winnerCounts.set(key, (winnerCounts.get(key) ?? 0) + 1)
    } catch {
      failures += 1
    }
  }

  const successful = runs - failures
  const avgDecisions = successful > 0 ? (totalDecisions / successful).toFixed(1) : '—'

  console.log()
  console.log(`Pack:            ${pack.manifest.name} (${pack.manifest.id}@${pack.manifest.version})`)
  console.log(`Runs:            ${runs}`)
  console.log(`Ended:           ${ended} / ${successful} (${successful > 0 ? Math.round((ended / successful) * 100) : 0}%)`)
  console.log(`Avg decisions:   ${avgDecisions}`)
  console.log(`Failures/hangs:  ${failures}`)
  console.log()
  console.log('Winner histogram:')

  const sorted = [...winnerCounts.entries()].sort((a, b) => b[1] - a[1])
  for (const [label, count] of sorted) {
    const pct = successful > 0 ? Math.round((count / successful) * 100) : 0
    console.log(`  ${label.padEnd(20)} ${String(count).padStart(6)}  (${pct}%)`)
  }
  if (sorted.length === 0) console.log('  (none)')
}

main().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
