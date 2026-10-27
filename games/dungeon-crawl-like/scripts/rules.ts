import { summarize } from './catalog.js'
import type {
  Card,
  CardView,
  CombatState,
  DungeonState,
  Seat,
  Slot,
} from './types.js'

export function spaceId(kind: string, playerId?: string): string {
  return playerId ? `${kind}:${playerId}` : kind
}

export function cardsIn(state: DungeonState, space: string): Card[] {
  const ids = state.spaces.get(space) ?? []
  return ids.map((id) => {
    const card = state.cards.get(id)
    if (!card) throw new Error(`Missing card ${id} in space ${space}`)
    return card
  })
}

export function seat(state: DungeonState, id: string): Seat {
  const found = state.players.find((p) => p.id === id)
  if (!found) throw new Error(`Unknown player ${id}`)
  return found
}

export function identityName(state: DungeonState, cardId: string | null): string | null {
  if (!cardId) return null
  return state.cards.get(cardId)?.templateId.replace(/_class$|_race$/, '') ?? null
}

export function className(state: DungeonState, playerId: string): string | null {
  return identityName(state, seat(state, playerId).classId)
}

export function raceName(state: DungeonState, playerId: string): string | null {
  return identityName(state, seat(state, playerId).raceId)
}

export function hasExtra(state: DungeonState, playerId: string, extra: string): boolean {
  const p = seat(state, playerId)
  const ids = [p.raceId, p.classId]
  return ids.some((id) => {
    if (!id) return false
    return state.cards.get(id)?.template.extras.includes(extra) ?? false
  })
}

export function handLimit(state: DungeonState, playerId: string): number {
  return hasExtra(state, playerId, 'hand_limit_6') ? 6 : 5
}

export function bigItemLimit(state: DungeonState, playerId: string): number {
  return hasExtra(state, playerId, 'unlimited_big_items') ? 99 : 1
}

export function equippedOf(state: DungeonState, playerId: string): Card[] {
  return cardsIn(state, spaceId('equipped', playerId))
}

export function carriedOf(state: DungeonState, playerId: string): Card[] {
  return cardsIn(state, spaceId('carried', playerId))
}

export function handOf(state: DungeonState, playerId: string): Card[] {
  return cardsIn(state, spaceId('hand', playerId))
}

export function itemsInPlay(state: DungeonState, playerId: string): Card[] {
  return [...equippedOf(state, playerId), ...carriedOf(state, playerId)]
}

export function handsUsed(state: DungeonState, playerId: string): number {
  return equippedOf(state, playerId)
    .filter((c) => c.template.slot === 'hands')
    .reduce((n, c) => n + c.template.hands, 0)
}

export function slotTaken(state: DungeonState, playerId: string, slot: Slot): Card[] {
  if (slot === 'none' || slot === 'hands') return []
  return equippedOf(state, playerId).filter((c) => c.template.slot === slot)
}

export function bigCount(state: DungeonState, playerId: string): number {
  return equippedOf(state, playerId).filter((c) => c.template.big).length
}

export function canUse(state: DungeonState, playerId: string, card: Card): boolean {
  const cls = className(state, playerId)
  const race = raceName(state, playerId)
  if (cls && card.template.cannot.class.includes(cls)) return false
  if (race && card.template.cannot.race.includes(race)) return false
  return true
}

export function equipBlocked(state: DungeonState, playerId: string, card: Card): string | null {
  if (card.type !== 'item') return 'Not an item'
  if (!canUse(state, playerId, card)) return 'Your race/class cannot use this'
  const slot = card.template.slot ?? 'none'
  if (card.template.big) {
    const already = equippedOf(state, playerId).some((c) => c.id === card.id)
    const count = bigCount(state, playerId) - (already && card.template.big ? 1 : 0)
    if (count >= bigItemLimit(state, playerId)) return 'Big-item limit reached'
  }
  if (slot === 'hands') {
    const others = equippedOf(state, playerId).filter((c) => c.id !== card.id && c.template.slot === 'hands')
    const used = others.reduce((n, c) => n + c.template.hands, 0)
    if (used + card.template.hands > 2) return null
  }
  return null
}

export function gearBonus(state: DungeonState, playerId: string): number {
  return equippedOf(state, playerId).reduce((n, c) => n + c.template.bonus, 0)
}

export function fleeStat(state: DungeonState, playerId: string, combat?: CombatState | null): number {
  let n = equippedOf(state, playerId).reduce((sum, c) => sum + c.template.flee, 0)
  if (hasExtra(state, playerId, 'flee_plus_1')) n += 1
  if (combat) n += combat.fleeBonus
  return n
}

export function playerCombat(state: DungeonState, playerId: string, combat?: CombatState | null): number {
  const p = seat(state, playerId)
  let n = p.level + gearBonus(state, playerId)
  if (hasExtra(state, playerId, 'combat_plus_1')) n += 1
  if (combat) n += combat.heroBonus
  return n
}

export function heroSidePower(state: DungeonState, combat: CombatState): number {
  const ids = [combat.fighterId, ...combat.helperId ? [combat.helperId] : []]
  const gearAndLevels = ids.reduce((n, id) => {
    const p = seat(state, id)
    let v = p.level + gearBonus(state, id)
    if (hasExtra(state, id, 'combat_plus_1')) v += 1
    return n + v
  }, 0)
  return gearAndLevels + combat.heroBonus
}

export function monsterPower(state: DungeonState, combat: CombatState): number {
  let n = 0
  for (const id of combat.monsters) {
    const card = state.cards.get(id)
    if (!card) continue
    n += card.template.level ?? 0
    for (const vs of card.template.vs) {
      for (const hero of [combat.fighterId, combat.helperId]) {
        if (!hero) continue
        if (vs.race && raceName(state, hero) === vs.race) n += vs.bonus
        if (vs.class && className(state, hero) === vs.class) n += vs.bonus
      }
    }
    if (card.template.tags.includes('undead')) {
      for (const hero of [combat.fighterId, combat.helperId]) {
        if (hero && hasExtra(state, hero, 'vs_undead')) n -= 3
      }
    }
  }
  return n + combat.monsterBonus
}

export function warriorPresent(state: DungeonState, combat: CombatState): boolean {
  return [combat.fighterId, combat.helperId].some((id) => id !== null && hasExtra(state, id, 'tie_goes_to_player'))
}

export function heroesWin(state: DungeonState, combat: CombatState): boolean {
  const h = heroSidePower(state, combat)
  const m = monsterPower(state, combat)
  if (h > m) return true
  if (h === m && warriorPresent(state, combat)) return true
  return false
}

export function totalGold(state: DungeonState, playerId: string): number {
  return [...handOf(state, playerId), ...itemsInPlay(state, playerId)]
    .filter((c) => c.type === 'item')
    .reduce((n, c) => n + c.template.value, 0)
}

export function cardView(card: Card): CardView {
  return {
    id: card.id,
    templateId: card.templateId,
    name: card.name,
    type: card.type,
    summary: summarize(card.template),
  }
}

export function lowestLevelOthers(state: DungeonState, playerId: string): Seat[] {
  const others = state.players.filter((p) => p.id !== playerId)
  if (others.length === 0) return []
  const min = Math.min(...others.map((p) => p.level))
  return others.filter((p) => p.level === min)
}

export function isStrictlyLowest(state: DungeonState, playerId: string): boolean {
  const me = seat(state, playerId).level
  return state.players.every((p) => p.id === playerId || p.level > me)
}

export function discardPileFor(card: Card): string {
  return card.template.deck === 'door' ? 'door_discard' : 'treasure_discard'
}

export function nextPlayer(state: DungeonState, playerId: string): string {
  const i = state.players.findIndex((p) => p.id === playerId)
  const next = state.players[(i + 1) % state.players.length]
  if (!next) throw new Error('No players')
  return next.id
}
