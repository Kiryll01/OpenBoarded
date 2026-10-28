/**
 * Thin pack façade over the core YAML table loader.
 * Card file format ownership lives in packages/core + game.yaml schema.
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadGameYamlSync, type EntityTemplate } from '@boardsmith/core'
import type { CardEffect, CardTemplate, CardType, Slot, VsBonus } from './types.js'

export interface Catalog {
  doors: CardTemplate[]
  treasures: CardTemplate[]
  byId: Map<string, CardTemplate>
}

export function defaultGameDir(): string {
  const here = path.dirname(fileURLToPath(import.meta.url))
  return path.resolve(here, '..')
}

export function loadCatalog(gameDir = defaultGameDir()): Catalog {
  const { definition } = loadGameYamlSync(gameDir)
  const cards = definition.entityTemplates.filter((t) => t.type === 'card')
  const doors = cards.filter((t) => t.props['deck'] === 'door').map(toCardTemplate)
  const treasures = cards.filter((t) => t.props['deck'] === 'treasure').map(toCardTemplate)
  const byId = new Map<string, CardTemplate>()
  for (const t of [...doors, ...treasures]) {
    if (byId.has(t.id)) throw new Error(`Duplicate card id "${t.id}"`)
    byId.set(t.id, t)
  }
  return { doors, treasures, byId }
}

/** Map a generic entity template onto the pack's CardTemplate shape (no re-parse). */
function toCardTemplate(t: EntityTemplate): CardTemplate {
  const p = t.props
  const cannotRaw = (p['cannot'] ?? {}) as Record<string, unknown>
  return {
    id: t.id,
    name: String(p['name'] ?? t.id),
    type: String(p['type'] ?? '') as CardType,
    copies: t.copies,
    deck: (p['deck'] === 'treasure' ? 'treasure' : 'door'),
    tags: Array.isArray(p['tags']) ? (p['tags'] as unknown[]).map(String) : t.tags,
    extras: Array.isArray(p['extras']) ? (p['extras'] as unknown[]).map(String) : [],
    ...(typeof p['timing'] === 'string' ? { timing: p['timing'] } : {}),
    ...(typeof p['level'] === 'number' ? { level: p['level'] } : {}),
    ...(typeof p['treasures'] === 'number' ? { treasures: p['treasures'] } : {}),
    ...(typeof p['levels'] === 'number' ? { levels: p['levels'] } : {}),
    vs: Array.isArray(p['vs']) ? (p['vs'] as VsBonus[]) : [],
    ...(p['bad_stuff'] !== undefined ? { badStuff: p['bad_stuff'] as CardEffect } : {}),
    ...(p['effect'] !== undefined ? { effect: p['effect'] as CardEffect } : {}),
    ...(typeof p['slot'] === 'string' ? { slot: p['slot'] as Slot } : {}),
    hands: typeof p['hands'] === 'number' ? p['hands'] : p['slot'] === 'hands' ? 1 : 0,
    bonus: typeof p['bonus'] === 'number' ? p['bonus'] : 0,
    flee: typeof p['flee'] === 'number' ? p['flee'] : 0,
    value: typeof p['value'] === 'number' ? p['value'] : 0,
    big: Boolean(p['big']),
    cannot: {
      class: Array.isArray(cannotRaw['class']) ? (cannotRaw['class'] as unknown[]).map(String) : [],
      race: Array.isArray(cannotRaw['race']) ? (cannotRaw['race'] as unknown[]).map(String) : [],
    },
    treasureMult: typeof p['treasure_mult'] === 'number' ? p['treasure_mult'] : 1,
  }
}

const cardSummaries: Record<CardType, (t: CardTemplate) => string> = {
  monster(t) {
    const vs = t.vs.map((v) => `+${v.bonus} vs ${v.race ?? v.class}`).join(', ')
    const extra = vs ? ` · ${vs}` : ''
    return `monster ${t.level} · ${t.treasures} treasure · ${t.levels} level${extra}`
  },
  curse: (t) => `curse · ${effectText(t.effect)}`,
  class: (t) => `class · ${t.extras.join(', ') || 'identity'}`,
  race: (t) => `race · ${t.extras.join(', ') || 'identity'}`,
  wandering_monster: () => 'add a monster from hand to combat',
  enhancer(t) {
    const bits = []
    if (t.bonus) bits.push(`monster +${t.bonus}`)
    if (t.treasureMult > 1) bits.push(`×${t.treasureMult} treasure`)
    return bits.join(' · ') || 'enhancer'
  },
  item(t) {
    const slot = t.slot === 'none' ? 'trinket' : t.slot === 'hands' ? `${t.hands}h` : t.slot
    const flee = t.flee ? ` · flee +${t.flee}` : ''
    const big = t.big ? ' · BIG' : ''
    return `item +${t.bonus}${flee} · ${slot} · ${t.value}g${big}`
  },
  one_shot: (t) => `one-shot · ${effectText(t.effect)}`,
  go_up_a_level: () => 'gain 1 level (not the winning level)',
}

export function summarize(t: CardTemplate): string {
  const summarizeCard = cardSummaries[t.type]
  return summarizeCard ? summarizeCard(t) : t.type
}

const effectTextByType: {
  [K in CardEffect['type']]: (effect: Extract<CardEffect, { type: K }>) => string
} = {
  lose_levels: (effect) => `lose ${effect.n} level${effect.n === 1 ? '' : 's'}`,
  gain_level: (effect) => `gain ${effect.n} level`,
  discard_cards: (effect) => `discard ${effect.n}`,
  lose_item: () => 'lose highest-value item',
  lose_slot: (effect) => `lose ${effect.slot}`,
  lose_class: () => 'lose class',
  lose_race: () => 'lose race',
  lose_equipped: () => 'lose all equipped items',
  death: () => 'death (level 1, lose stuff)',
  modify_side: (effect) => `${effect.amount >= 0 ? '+' : ''}${effect.amount} to a combat side`,
  modify_monster: (effect) => `${effect.amount} to monster`,
  modify_flee: (effect) => `flee ${effect.amount >= 0 ? '+' : ''}${effect.amount}`,
}

function effectText(effect: CardEffect | undefined): string {
  if (!effect) return 'effect'
  const render = effectTextByType[effect.type] as ((effect: CardEffect) => string) | undefined
  return render ? render(effect) : effect.type
}
