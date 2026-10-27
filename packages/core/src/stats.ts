import type { GameState } from './types/state.js'
import type { Modifier } from './types/concepts.js'

/**
 * Stats are never stored. They are computed as:
 * base → set → add → multiply → clamp
 * (DECISIONS.md D9). Same-layer modifiers apply in timestamp / insertion order.
 */
export function computeStat(state: GameState, targetId: string, statId: string): number {
  const entity = state.entities.get(targetId)
  const raw = entity?.props[statId]
  const base = typeof raw === 'number' ? raw : 0

  const mods = state.modifiers.filter((m) => m.target === targetId && m.statId === statId)

  let value = base
  for (const m of mods.filter((x) => x.layer === 'set')) value = modifierNumber(m)
  for (const m of mods.filter((x) => x.layer === 'add')) value += modifierNumber(m)
  for (const m of mods.filter((x) => x.layer === 'multiply')) value *= modifierNumber(m)

  const clamps = mods.filter((x) => x.layer === 'clamp')
  for (const m of clamps) {
    const cap = modifierNumber(m)
    if (value > cap) value = cap
  }

  return value
}

function modifierNumber(m: Modifier): number {
  if (typeof m.value === 'number') return m.value
  throw new Error(`Modifier ${m.id} has an unevaluated expression value`)
}
