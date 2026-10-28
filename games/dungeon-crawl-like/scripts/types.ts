import type { DecisionRequest, Winner } from '@boardsmith/core'

export type CardType =
  | 'monster'
  | 'curse'
  | 'class'
  | 'race'
  | 'wandering_monster'
  | 'enhancer'
  | 'item'
  | 'one_shot'
  | 'go_up_a_level'

export type Slot = 'headgear' | 'armor' | 'footgear' | 'hands' | 'none'

export type HelpTerms = 'nothing' | 'first_pick' | 'split'

export type Phase =
  | 'setup'
  | 'prep'
  | 'kick_door'
  | 'combat'
  | 'after_door'
  | 'charity'
  | 'game_over'

export interface VsBonus {
  race?: string
  class?: string
  bonus: number
}

export type CardEffect =
  | { type: 'lose_levels'; n: number }
  | { type: 'discard_cards'; n: number }
  | { type: 'lose_item'; which: 'highest_value'; or_lose_level?: boolean }
  | { type: 'lose_slot'; slot: Slot }
  | { type: 'lose_class' }
  | { type: 'lose_race' }
  | { type: 'lose_equipped' }
  | { type: 'death' }
  | { type: 'gain_level'; n: number }
  | { type: 'modify_side'; amount: number }
  | { type: 'modify_monster'; amount: number }
  | { type: 'modify_flee'; amount: number }

export interface CardTemplate {
  id: string
  name: string
  type: CardType
  copies: number
  deck: 'door' | 'treasure'
  tags: string[]
  extras: string[]
  timing?: string
  level?: number
  treasures?: number
  levels?: number
  vs: VsBonus[]
  badStuff?: CardEffect
  effect?: CardEffect
  slot?: Slot
  hands: number
  bonus: number
  flee: number
  value: number
  big: boolean
  cannot: { class: string[]; race: string[] }
  treasureMult: number
}

export interface Card {
  id: string
  templateId: string
  name: string
  type: CardType
  space: string
  owner: string | null
  template: CardTemplate
}

export interface Seat {
  id: string
  name: string
  kind: 'human' | 'bot'
  level: number
  raceId: string | null
  classId: string | null
}

export interface CombatState {
  fighterId: string
  helperId: string | null
  helpTerms: HelpTerms | null
  monsters: string[]
  heroBonus: number
  monsterBonus: number
  fleeBonus: number
  treasureMult: number
  asked: string[]
  berserkUsed: string[]
  backstabUsed: string[]
  wizardUsed: string[]
  halflingRerollUsed: string[]
}

export interface DungeonState {
  seed: string
  winLevel: number
  fleeTarget: number
  turn: number
  round: number
  phase: Phase
  activePlayer: string
  players: Seat[]
  cards: Map<string, Card>
  spaces: Map<string, string[]>
  combat: CombatState | null
  foughtThisTurn: boolean
  log: string[]
  ended: boolean
  winner: Winner | null
}

export interface PublicSeat {
  id: string
  name: string
  kind: 'human' | 'bot'
  level: number
  race: string | null
  class: string | null
  combat: number
  flee: number
  handCount: number
  equipped: CardView[]
  carried: CardView[]
}

export interface CardView {
  id: string
  templateId: string
  name: string
  type: CardType
  summary: string
}

export interface PublicCombat {
  fighterId: string
  helperId: string | null
  helpTerms: HelpTerms | null
  monsters: CardView[]
  heroPower: number
  monsterPower: number
  winning: boolean
}

export interface DungeonView {
  forPlayer: string
  turn: number
  round: number
  phase: Phase
  activePlayer: string
  activeName: string
  players: PublicSeat[]
  self: {
    hand: CardView[]
    equipped: CardView[]
    carried: CardView[]
    race: CardView | null
    class: CardView | null
    level: number
    combat: number
    flee: number
    gold: number
  }
  combat: PublicCombat | null
  log: string[]
  doorCount: number
  treasureCount: number
  ended: boolean
  winner: Winner | null
  winnerName: string | null
  pending: DecisionRequest | null
}

export type ActionValue =
  | { op: 'done' }
  | { op: 'pass' }
  | { op: 'equip'; cardId: string }
  | { op: 'unequip'; cardId: string }
  | { op: 'carry'; cardId: string }
  | { op: 'play_race'; cardId: string }
  | { op: 'play_class'; cardId: string }
  | { op: 'play_gual'; cardId: string }
  | { op: 'play_curse'; cardId: string }
  | { op: 'sell_start' }
  | { op: 'look_for_trouble' }
  | { op: 'loot' }
  | { op: 'choose_card'; cardId: string }
  | { op: 'choose_player'; playerId: string }
  | { op: 'choose_side'; side: 'heroes' | 'monsters' }
  | { op: 'choose_terms'; terms: HelpTerms }
  | { op: 'play_oneshot'; cardId: string }
  | { op: 'play_enhancer'; cardId: string }
  | { op: 'play_wandering'; cardId: string }
  | { op: 'ask_help' }
  | { op: 'accept_help' }
  | { op: 'reject_help' }
  | { op: 'berserk' }
  | { op: 'backstab' }
  | { op: 'wizard_bolt' }
  | { op: 'halfling_reroll'; accept: boolean }
  | { op: 'stop_picking' }

export interface PlayerSpec {
  id: string
  name: string
  kind: 'human' | 'bot'
}

export interface StartingHandSpec {
  doors?: string[]
  treasures?: string[]
}

export interface GameOptions {
  seed?: string
  winLevel?: number
  fleeTarget?: number
  players: PlayerSpec[]
  gameDir?: string
  catalog?: { doors: CardTemplate[]; treasures: CardTemplate[] }
  doorDeckTop?: string[]
  treasureDeckTop?: string[]
  startingHands?: Record<string, StartingHandSpec>
  maxTurns?: number
}

export type { DriveResult } from '@boardsmith/core'
