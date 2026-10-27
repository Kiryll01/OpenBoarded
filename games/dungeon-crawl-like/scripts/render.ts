import type { CardView, DungeonView, PublicSeat } from './types.js'

export function renderView(view: DungeonView): string {
  const lines: string[] = []
  lines.push('╔══════════════════════════════════════════════════════════════════════╗')
  const title = `DUNGEON-CRAWL-LIKE   Round ${view.round} · ${phaseName(view.phase)} · ${view.activeName}`
  lines.push(`║  ${pad(title, 68)}║`)
  lines.push('╚══════════════════════════════════════════════════════════════════════╝')
  lines.push('')
  lines.push(' TABLE')
  for (const p of view.players) {
    const you = p.id === view.forPlayer ? ' ← you' : ''
    const ident = [p.race, p.class].filter(Boolean).join(' ') || 'human'
    const gear = p.equipped.length ? p.equipped.map((c) => c.name).join(', ') : '—'
    lines.push(`  ${pad(p.name + you, 12)} L${p.level}  ${pad(ident, 16)}  combat ${String(p.combat).padStart(2)}  flee ${fmtBonus(p.flee)}  hand ${p.handCount}`)
    lines.push(`               equipped: ${gear}`)
  }
  lines.push('')
  lines.push(`  Door deck ${view.doorCount}     Treasure deck ${view.treasureCount}`)
  lines.push('')
  if (view.combat) {
    const names = view.combat.monsters.map((m) => `${m.name} (${m.summary})`).join(' + ')
    const helper = view.combat.helperId
      ? view.players.find((p) => p.id === view.combat?.helperId)?.name
      : null
    lines.push(' COMBAT')
    lines.push(`  ${view.players.find((p) => p.id === view.combat?.fighterId)?.name ?? 'fighter'}${helper ? ` + ${helper}` : ''}`)
    lines.push(`    ${view.combat.heroPower}  vs  ${view.combat.monsterPower}  ${names}`)
    lines.push(`    ${view.combat.winning ? 'Heroes are winning' : 'Monsters are winning'}`)
    lines.push('')
  }
  lines.push(' YOUR HAND')
  if (view.self.hand.length === 0) lines.push('  (empty)')
  for (const [i, card] of view.self.hand.entries()) {
    lines.push(`  ${i + 1}. [${deckMark(card)}] ${card.name} — ${card.summary}`)
  }
  lines.push('')
  lines.push(` EQUIPPED  combat ${view.self.combat}  flee ${fmtBonus(view.self.flee)}  gold ${view.self.gold}g`)
  const eq = view.self.equipped
  if (eq.length === 0) lines.push('  (nothing)')
  for (const card of eq) lines.push(`  • ${card.name} — ${card.summary}`)
  if (view.self.carried.length) {
    lines.push(' BACKPACK')
    for (const card of view.self.carried) lines.push(`  • ${card.name} — ${card.summary}`)
  }
  const ident = [view.self.race?.name, view.self.class?.name].filter(Boolean).join(' / ')
  if (ident) lines.push(` IDENTITY  ${ident}`)
  lines.push('')
  lines.push(' HAPPENING')
  const log = view.log.slice(-8)
  if (log.length === 0) lines.push('  …')
  for (const line of log) lines.push(`  ${line}`)
  if (view.ended) {
    lines.push('')
    lines.push(`  ★ ${view.winnerName ?? 'Someone'} wins the dungeon!`)
  }
  return lines.join('\n')
}

export function renderPublicTable(players: PublicSeat[]): string {
  return players.map((p) => `${p.name} L${p.level}`).join(' · ')
}

function phaseName(phase: string): string {
  return phase.replace(/_/g, ' ')
}

function deckMark(card: CardView): string {
  if (card.type === 'item' || card.type === 'one_shot' || card.type === 'go_up_a_level') return 'Loot'
  return 'Door'
}

function fmtBonus(n: number): string {
  if (n > 0) return `+${n}`
  return String(n)
}

function pad(s: string, n: number): string {
  if (s.length >= n) return s.slice(0, n)
  return s + ' '.repeat(n - s.length)
}
