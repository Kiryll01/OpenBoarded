import type { DecisionOption, DecisionRequest } from '@boardsmith/core'
import type { ActionValue, CardView, DungeonView } from './types.js'

export function botDecide(view: DungeonView, request: DecisionRequest): ActionValue {
  const options = (request.options ?? []).filter((o) => !o.disabled)
  if (options.length === 0) throw new Error(`Bot ${view.forPlayer} has no options for: ${request.prompt}`)
  let best = options[0]!
  let bestScore = -Infinity
  for (const option of options) {
    const score = scoreAction(view, request.prompt, option)
    if (score > bestScore) {
      bestScore = score
      best = option
    }
  }
  return best.value as ActionValue
}

function scoreAction(view: DungeonView, prompt: string, option: DecisionOption): number {
  const action = option.value as ActionValue
  const combat = view.combat
  const inFight = Boolean(combat && (combat.fighterId === view.forPlayer || combat.helperId === view.forPlayer))
  const winning = combat?.winning ?? false
  const p = prompt.toLowerCase()

  switch (action.op) {
    case 'done':
      return 25
    case 'pass':
      if (p.includes('cancel')) return 5
      if (!combat) return 18
      if (inFight && !winning) return 8
      if (!inFight && winning) return 22
      if (!inFight && !winning) return 35
      return 40
    case 'equip':
      return 50 + bonusFrom(option.label)
    case 'carry':
      return 6
    case 'unequip':
      return 1
    case 'play_race':
      return view.self.race ? 12 : 85
    case 'play_class':
      return view.self.class ? 12 : 85
    case 'play_gual':
      if (combat && winning) return 12
      if (combat && !winning) return 74
      return 62
    case 'play_curse':
      return 28
    case 'sell_start':
      return view.self.gold >= 1000 ? 60 : 0
    case 'look_for_trouble': {
      const beatable = view.self.hand.some((c) => {
        const lvl = monsterLevel(c)
        return lvl !== null && view.self.combat > lvl
      })
      return beatable ? 92 : 0
    }
    case 'loot':
      return 48
    case 'play_oneshot':
      if (!combat) return 0
      if (inFight && !winning) return 110
      if (!inFight && winning) return 95
      if (!inFight && !winning) return 20
      return 15
    case 'play_enhancer':
      if (!combat) return 0
      return inFight ? 4 : 88
    case 'play_wandering':
      if (!combat) return 0
      return inFight ? 3 : 80
    case 'ask_help':
      return inFight && !winning ? 100 : 5
    case 'accept_help':
      return p.includes('nothing') ? 25 : 78
    case 'reject_help':
      return 40
    case 'berserk':
      return inFight && !winning ? 96 : 10
    case 'backstab':
      return inFight && !winning ? 90 : 12
    case 'wizard_bolt':
      return inFight && !winning ? 93 : 12
    case 'choose_side':
      if (action.side === 'heroes') return inFight || !winning ? 90 : 10
      return inFight ? 8 : 90
    case 'choose_terms':
      if (action.terms === 'split') return 70
      if (action.terms === 'first_pick') return 60
      return 25
    case 'choose_player': {
      const target = view.players.find((pl) => pl.id === action.playerId)
      if (p.includes('curse')) return (target?.level ?? 0) * 10
      if (p.includes('help')) return target?.combat ?? 0
      return target?.level ?? 0
    }
    case 'choose_card': {
      const card = findCard(view, action.cardId)
      if (p.includes('monster') || p.includes('fight') || p.includes('trouble')) {
        const lvl = card ? monsterLevel(card) : null
        if (lvl === null) return 0
        return view.self.combat > lvl ? 100 - lvl : 5 - lvl
      }
      if (p.includes('wandering') || p.includes('add which')) {
        return inFight ? -(monsterLevel(card) ?? 0) : (monsterLevel(card) ?? 0) * 10
      }
      if (p.includes('first pick') || p.includes('split') || p.includes('treasure')) {
        return valueFrom(card) + bonusFrom(card?.summary ?? '')
      }
      if (p.includes('discard') || p.includes('give') || p.includes('berserk') || p.includes('bolt') || p.includes('reroll')) {
        return 40 - valueFrom(card)
      }
      if (p.includes('selling') || p.includes('add ')) {
        return valueFrom(card)
      }
      return 10
    }
    case 'stop_picking':
      if (p.includes('selling') || p.includes('confirm')) return 80
      if (p.includes('berserk')) return winning ? 70 : 20
      if (p.includes('reroll') || p.includes('halfling')) return 15
      return 30
    case 'halfling_reroll':
      return action.accept ? 80 : 20
    default:
      return 10
  }
}

function findCard(view: DungeonView, id: string): CardView | undefined {
  return (
    view.self.hand.find((c) => c.id === id)
    ?? view.self.equipped.find((c) => c.id === id)
    ?? view.self.carried.find((c) => c.id === id)
    ?? view.combat?.monsters.find((c) => c.id === id)
  )
}

function monsterLevel(card: CardView | undefined): number | null {
  if (!card) return null
  const m = /monster (\d+)/i.exec(card.summary)
  return m ? Number(m[1]) : null
}

function bonusFrom(text: string): number {
  const m = /\+(\d+)/.exec(text)
  return m ? Number(m[1]) : 0
}

function valueFrom(card: CardView | undefined): number {
  if (!card) return 0
  const m = /(\d+)g/.exec(card.summary)
  return m ? Number(m[1]) : 0
}
