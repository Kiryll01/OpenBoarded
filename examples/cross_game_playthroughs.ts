/**
 * Run seeded bot playthroughs of the five survey packs plus dungeon-crawl-like.
 *
 *   npm run survey
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  driveSync,
  formatWinner,
  type Controller,
  type DecisionRequest,
  type Playable,
  type Winner,
} from '@boardsmith/core'
import { botDecide as dungeonBot, createGame as createDungeon } from '../games/dungeon-crawl-like/scripts/index.js'
import { botDecide as tttBot, createGame as createTtt } from '../games/tic-tac-toe/scripts/index.js'
import { botDecide as hueBot, createGame as createHue } from '../games/hue-clash/scripts/index.js'
import { botDecide as courtBot, createGame as createCourt } from '../games/court-whisper/scripts/index.js'
import { botDecide as railBot, createGame as createRail } from '../games/rail-links/scripts/index.js'
import { botDecide as containBot, createGame as createContain } from '../games/containment/scripts/index.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const dungeonDir = path.resolve(here, '../games/dungeon-crawl-like')

const two = [
  { id: 'you', name: 'You', kind: 'bot' as const },
  { id: 'scrap', name: 'Scrap', kind: 'bot' as const },
]
const three = [
  ...two,
  { id: 'nib', name: 'Nib', kind: 'bot' as const },
]

export interface SurveyRow {
  pack: string
  seed: string
  ended: boolean
  winner: Winner | null
  decisions: number
  beats: string[]
}

type Decide = (view: never, request: DecisionRequest) => unknown

function controllers(ids: string[], decide: Decide): Record<string, Controller> {
  const out: Record<string, Controller> = {}
  for (const id of ids) out[id] = { decide }
  return out
}

function run(
  pack: string,
  seed: string,
  game: Playable<unknown> & { state: { players: Array<{ id: string }> } },
  decide: Decide,
  beatPatterns: Record<string, RegExp>,
): SurveyRow {
  let decisions = 0
  const ids = game.state.players.map((p) => p.id)
  const result = driveSync(game, controllers(ids, decide), {
    maxDecisions: 2500,
    onDecision: () => {
      decisions += 1
    },
  })
  const text = result.log.join('\n')
  const beats = Object.entries(beatPatterns)
    .filter(([, re]) => re.test(text))
    .map(([name]) => name)
  return { pack, seed, ended: result.ended, winner: result.winner, decisions, beats }
}

export function runSurvey(): SurveyRow[] {
  return [
    run('tic-tac-toe', 'survey-ttt', createTtt({ seed: 'survey-ttt', players: two }), tttBot, {
      place: /places/,
      end: /wins\.|Draw\./,
    }),
    run('hue-clash', 'survey-hue', createHue({ seed: 'survey-hue', players: three }), hueBot, {
      play: /plays|draws/,
      win: /wins\./,
    }),
    run('court-whisper', 'survey-court', createCourt({ seed: 'survey-court', players: three }), courtBot, {
      play: /plays/,
      end: /wins\.|out/,
    }),
    run('rail-links', 'survey-rail', createRail({ seed: 'survey-rail', players: three }), railBot, {
      action: /claims|draws/,
      score: /scores/,
    }),
    run('containment', 'survey-contain', createContain({ seed: 'survey-contain', players: three }), containBot, {
      board: /treats|Infection|moves/,
      end: /contained|outbreaks|supply|empty|Time runs/,
    }),
    run(
      'dungeon-crawl-like',
      'survey-dungeon',
      createDungeon({
        seed: 'survey-dungeon',
        winLevel: 4,
        players: three,
        maxTurns: 40,
        gameDir: dungeonDir,
      }),
      dungeonBot,
      {
        setup: /Dealt/,
        kick: /kicks open the door|kicks the door/,
        end: /wins the dungeon|declared the winner/,
      },
    ),
  ]
}

const isMain = Boolean(process.argv[1] && path.basename(process.argv[1]) === 'cross_game_playthroughs.ts')
if (isMain) {
  const rows = runSurvey()
  console.log('pack                 seed            ended  winner      decisions  beats')
  for (const row of rows) {
    console.log(
      `${row.pack.padEnd(20)} ${row.seed.padEnd(15)} ${String(row.ended).padEnd(6)} ${formatWinner(row.winner).padEnd(10)} ${String(row.decisions).padStart(9)}  ${row.beats.join(',')}`,
    )
  }
  if (rows.some((r) => !r.ended)) process.exitCode = 1
}
