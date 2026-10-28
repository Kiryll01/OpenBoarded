/**
 * Step-by-step console playthrough of the dungeon-crawl-like pack.
 *
 *   npm run playthrough
 */
import { driveSync, winnerSeatId } from '@boardsmith/core'
import {
  allBots,
  beatPolicy,
  botGame,
  friendlyBot,
  renderView,
  runScriptedBeats,
  scriptedGame,
} from '../games/dungeon-crawl-like/scripts/index.js'
import type { Controller } from '../games/dungeon-crawl-like/scripts/index.js'

const beats = [
  '1. Setup — deal 4 door + 4 treasure, show the private hand',
  '2. Prep — play race/class, equip gear, optional curse',
  '3. Kick the door — monster starts combat, curse applies, else into hand',
  '4. Combat — interference window, potions, help, flee/bad stuff, loot',
  '5. After the door — look for trouble or loot the room',
  '6. Charity — extra cards go to the lowest-level player',
  '7. Win — first to the win level, and only by killing a monster',
  '8. CLI — arrows / pasted ↑↓ pick the highlighted action',
]

function banner(title: string): void {
  console.log()
  console.log('══════════════════════════════════════════════════════════════════════')
  console.log(`  ${title}`)
  console.log('══════════════════════════════════════════════════════════════════════')
}

function main(): void {
  banner('PLAYTHROUGH PLAN')
  for (const beat of beats) console.log(`  ${beat}`)

  banner('PART A — Scripted human vs friendly bots (win at 3)')
  const scripted = scriptedGame()
  const controllers: Record<string, Controller> = {
    you: beatPolicy(),
    scrap: friendlyBot(),
    nib: friendlyBot(),
  }
  let lastLen = 0
  driveSync(scripted, controllers, {
    onDecision(view, request, value) {
      if (view.forPlayer !== 'you') return
      const fresh = view.log.slice(lastLen)
      lastLen = view.log.length
      console.log()
      console.log(renderView(view))
      if (fresh.length) {
        console.log()
        for (const line of fresh) console.log(`  · ${line}`)
      }
      const label = request.options?.find((o) => JSON.stringify(o.value) === JSON.stringify(value))?.label
      console.log()
      console.log(`  ACTION  ${request.prompt}`)
      console.log(`  ▸ ${label ?? JSON.stringify(value)}`)
    },
  })
  console.log()
  console.log(renderView(scripted.view('you')))
  console.log()
  console.log(
    `  Winner: ${scripted.state.players.find((p) => p.id === winnerSeatId(scripted.state.winner))?.name ?? 'none'}`,
  )

  banner('PART B — Beat checklist from the scripted game')
  const { log } = runScriptedBeats()
  const checks: [string, RegExp][] = [
    ['Setup deal', /Dealt 4 door/],
    ['Turn banner', /── You/],
    ['Race/class', /is now a (Elf|Warrior)/],
    ['Equip', /equips /],
    ['Kick door', /kicks open the door/],
    ['Combat', /Combat!/],
    ['Combat resolve', /defeats|escapes|Bad stuff|is caught/],
    ['Look for trouble / loot', /loots the room|Dire Rat|Look for trouble|tucks a door/],
    ['Kill-win', /wins the dungeon/],
  ]
  for (const [name, re] of checks) {
    const ok = re.test(log.join('\n'))
    console.log(`  ${ok ? '✓' : '✗'}  ${name}`)
  }

  banner('PART C — All-bot game (seed playthrough-bots, win at 4)')
  const bots = botGame({ seed: 'playthrough-bots', winLevel: 4, maxTurns: 60 })
  driveSync(bots, allBots(bots), {
    onDecision(view) {
      const line = view.log.at(-1) ?? ''
      if (line.includes('──') || line.includes('kicks open') || line.includes('Combat') || line.includes('wins')) {
        console.log(`  ${line}`)
      }
    },
  })
  console.log()
  console.log(renderView(bots.view('you')))
  console.log()
  const winner = bots.state.players.find((p) => p.id === winnerSeatId(bots.state.winner))
  console.log(`  Winner: ${winner?.name ?? 'none'}  ·  ${bots.state.round} rounds`)
  console.log()
}

main()
