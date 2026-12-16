import type { GameState, StatDefinition } from './types/state.js'
import type { Modifier } from './types/concepts.js'

/**
 * Stats are never stored. They are computed as:
 * base → set → add → multiply → clamp
 * (DECISIONS.md D9). Same-layer modifiers apply in timestamp / insertion order.
 */
export function computeStat(
  state: GameState,
  targetId: string,
  statId: string,
  /** Base from a derived stat's expression (see `statValue`); replaces the entity prop. */
  baseOverride?: number,
  /**
   * The declared stat (BOO-335). A plain-number base is the starting value when
   * the entity has no value of its own (the entity's own value wins); `min` and
   * `max` limit the result.
   */
  def?: Pick<StatDefinition, 'base' | 'min' | 'max'>,
): number {
  const entity = state.entities.get(targetId)
  const raw = entity?.props[statId]
  const declared = typeof def?.base === 'number' ? def.base : 0
  const base = baseOverride ?? (typeof raw === 'number' ? raw : declared)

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

  return limitStat(value, def)
}

/** Applies a declared stat's `min` and `max` (BOO-335). */
export function limitStat(value: number, def?: Pick<StatDefinition, 'min' | 'max'>): number {
  let out = value
  if (def?.max !== undefined && out > def.max) out = def.max
  if (def?.min !== undefined && out < def.min) out = def.min
  return out
}

/**
 * Layered stat computation (DECISIONS.md D24). Within each layer, permanent
 * modifiers apply before scoped ones. Entity identity modifiers appear here
 * after applyEntityModifiers pushed them into state.modifiers when the entity
 * entered an equipped or in_play space.
 */
export function getStat(state: GameState, targetId: string, statId: string): number {
  const entity = state.entities.get(targetId)
  const raw = entity?.props[statId]
  const base = typeof raw === 'number' ? raw : 0

  const mods = state.modifiers.filter((m) => m.target === targetId && m.statId === statId)

  // Permanent modifiers apply before scoped within each layer.
  const ordered = [
    ...mods.filter((m) => m.scope.type === 'permanent'),
    ...mods.filter((m) => m.scope.type !== 'permanent'),
  ]

  let value = base
  for (const m of ordered.filter((x) => x.layer === 'set')) value = modifierNumber(m)
  for (const m of ordered.filter((x) => x.layer === 'add')) value += modifierNumber(m)
  for (const m of ordered.filter((x) => x.layer === 'multiply')) value *= modifierNumber(m)
  for (const m of ordered.filter((x) => x.layer === 'clamp')) {
    const cap = modifierNumber(m)
    if (value > cap) value = cap
  }

  return value
}

/**
 * Reads modifier definitions from entity.props['modifiers'] and pushes them
 * into state.modifiers with source=entityId. Call when an entity enters an
 * equipped or in_play space so getStat picks them up automatically.
 */
export function applyEntityModifiers(state: GameState, entityId: string): void {
  const entity = state.entities.get(entityId)
  if (!entity) return

  const rawModifiers = entity.props['modifiers']
  if (!Array.isArray(rawModifiers)) return

  for (const raw of rawModifiers) {
    if (typeof raw !== 'object' || raw === null) continue
    const m = raw as Record<string, unknown>
    const id = String(m['id'] ?? '')
    if (!id || !m['statId'] || !m['target'] || !m['layer']) continue

    // Skip if already applied from this source.
    if (state.modifiers.some((x) => x.id === id && x.source === entityId)) continue

    state.modifiers.push({
      id,
      statId: String(m['statId']),
      target: String(m['target']),
      layer: m['layer'] as Modifier['layer'],
      value: typeof m['value'] === 'number' ? m['value'] : 0,
      source: entityId,
      scope: (m['scope'] as Modifier['scope']) ?? { type: 'permanent' },
      persistIfSourceDestroyed: m['persistIfSourceDestroyed'] === true,
      persistOnZoneChange: m['persistOnZoneChange'] === true,
    })
  }
}

/**
 * Removes modifiers sourced from entityId unless persistIfSourceDestroyed is
 * true. Call when an entity leaves play.
 */
export function removeEntityModifiers(state: GameState, entityId: string): void {
  state.modifiers = state.modifiers.filter(
    (m) => m.source !== entityId || m.persistIfSourceDestroyed === true,
  )
}

function modifierNumber(m: Modifier): number {
  if (typeof m.value === 'number') return m.value
  throw new Error(`Modifier ${m.id} has an unevaluated expression value`)
}
