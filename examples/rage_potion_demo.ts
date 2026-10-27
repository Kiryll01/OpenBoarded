/**
 * M0 demo — one round of Rage Potion combat in the terminal.
 *
 * Run:
 *   npm run demo
 *   npx ts-node examples/rage_potion_demo.ts
 *   npx tsx examples/rage_potion_demo.ts --hero
 */
import * as readline from 'node:readline/promises'
import { stdin as input, stdout as output } from 'node:process'
import { createSandbox } from '@boardsmith/core'

const RAGE_POTION = 'modify(choose(combat.sides), strength, +5, until: combat_end)'

async function main(): Promise<void> {
  const engine = createSandbox({
    id: 'rage_potion_demo',
    name: 'Rage Potion Combat',
    seed: 'm0-demo',
    players: [{ id: 'p1', name: 'You' }],
    entities: [
      {
        id: 'hero',
        type: 'hero',
        tags: ['hero'],
        props: { name: 'Hero', strength: 4 },
        space: 'field',
        owner: 'p1',
      },
      {
        id: 'goblin',
        type: 'monster',
        tags: ['monster'],
        props: { name: 'Goblin', strength: 6 },
        space: 'field',
        owner: null,
      },
    ],
  })

  const hero = engine.getState().entities.get('hero')
  const goblin = engine.getState().entities.get('goblin')
  engine.setBinding('combat', { sides: [hero, goblin] })

  printBanner()
  printCombat(engine)

  console.log('You play Rage Potion!')
  console.log(`  effect: ${RAGE_POTION}`)
  console.log()

  const paused = engine.runEffect(RAGE_POTION, 'p1')
  const decision = paused.pendingDecision
  if (!decision) {
    throw new Error('Expected the potion to pause on choose(combat.sides)')
  }

  console.log('Engine decision request:')
  console.log(JSON.stringify({
    type: decision.type,
    id: decision.id,
    player: decision.player,
    kind: decision.kind,
    prompt: decision.prompt,
    options: decision.options,
  }, null, 2))
  console.log()

  const choice = await pickSide(decision.options?.map((o) => String(o.value)) ?? ['hero', 'goblin'])

  const done = engine.submitAnswer({
    type: 'answer',
    id: decision.id,
    player: 'p1',
    value: choice,
  })
  if (done.pendingDecision) {
    throw new Error('Unexpected second pause')
  }

  const buffed = choice === 'hero' ? 'Hero' : 'Goblin'
  console.log(`Rage Potion: ${buffed} gets +5 strength until combat ends.`)
  printCombat(engine)

  const heroStr = engine.getStat('hero', 'strength')
  const goblinStr = engine.getStat('goblin', 'strength')
  const winner = heroStr > goblinStr ? 'Hero' : goblinStr > heroStr ? 'Goblin' : 'nobody (tie)'
  console.log(`Combat resolves: Hero ${heroStr} vs Goblin ${goblinStr} — ${winner} wins!`)
  console.log()

  engine.emitCustom('combat_end')
  console.log('combat_end — Rage Potion expires.')
  printCombat(engine)
}

function printBanner(): void {
  console.log()
  console.log('══════════════════════════════════════════')
  console.log('  OpenBoarded  ·  Rage Potion combat (M0)')
  console.log('══════════════════════════════════════════')
  console.log()
}

function printCombat(engine: ReturnType<typeof createSandbox>): void {
  const h = engine.getStat('hero', 'strength')
  const g = engine.getStat('goblin', 'strength')
  console.log(`  Hero   strength ${h}`)
  console.log(`  Goblin strength ${g}`)
  console.log()
}

async function pickSide(values: string[]): Promise<string> {
  const args = process.argv.slice(2)
  if (args.includes('--hero')) return 'hero'
  if (args.includes('--goblin')) return 'goblin'
  if (args.includes('--auto') || !input.isTTY) return values[0] ?? 'hero'

  const rl = readline.createInterface({ input, output })
  try {
    for (;;) {
      const raw = (await rl.question('Choose a combat side [hero / goblin]: ')).trim().toLowerCase()
      if (values.includes(raw)) return raw
      const asIndex = Number(raw)
      if (Number.isInteger(asIndex) && asIndex >= 1 && asIndex <= values.length) {
        return values[asIndex - 1] ?? 'hero'
      }
      console.log('Please type "hero" or "goblin".')
    }
  } finally {
    rl.close()
  }
}

main().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
