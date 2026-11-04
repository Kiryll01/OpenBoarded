import type { PlayerView } from '../types/state.js'

/**
 * Plain-text rendering of a redacted `PlayerView`: who is where, what this
 * player may see, what they were shown by a reveal. Knows nothing about any
 * game, so a pack can hand it to a terminal client as its `renderView`.
 */
export function renderPlayerView(view: PlayerView): string {
  const name = (id: string): string => view.players.find((p) => p.id === id)?.name ?? id
  const lines: string[] = []

  const fs = view.flowState
  lines.push(`Turn ${fs.turn}${fs.activePlayer ? ` - ${name(fs.activePlayer)}` : ''}`)

  for (const p of view.players) {
    const stats = Object.entries(p.stats)
      .filter(([, value]) => value !== 0)
      .map(([stat, value]) => `${stat} ${value}`)
    lines.push(`  ${p.name}${p.id === view.forPlayer ? ' (you)' : ''}${stats.length ? ` [${stats.join(', ')}]` : ''}`)
  }

  const spaces = Object.values(view.spaces).filter((s) => s.count > 0)
  for (const space of spaces) {
    const cards = space.entities.map((e) => {
      if (!e.revealed) return '?'
      const label = e.props['name']
      return typeof label === 'string' && label.length > 0 ? label : e.id
    })
    lines.push(`${space.id} (${space.count}): ${cards.join(', ')}`)
  }

  for (const r of view.revealed) {
    const label = r.props['name']
    lines.push(`You were shown ${typeof label === 'string' ? label : r.entity} (from ${r.space}, turn ${r.turn})`)
  }

  if (view.ended) lines.push('The game is over.')
  return lines.join('\n')
}
