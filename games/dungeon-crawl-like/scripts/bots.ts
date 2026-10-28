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

interface ScoreContext {
  view: DungeonView
  option: DecisionOption
  action: ActionValue
  combat: DungeonView['combat']
  inFight: boolean
  winning: boolean
  p: string
}

function isOp<K extends ActionValue['op']>(
  action: ActionValue,
  op: K,
): action is Extract<ActionValue, { op: K }> {
  return action.op === op
}

const actionScorers: Record<ActionValue['op'], (ctx: ScoreContext) => number> = {
  done: () => 25,
  pass: ({ p, combat, inFight, winning }) => {
    if (p.includes('cancel')) return 5
    if (!combat) return 18
    if (inFight && !winning) return 8
    if (!inFight && winning) return 22
    if (!inFight && !winning) return 35
    return 40
  },
  equip: ({ option }) => 50 + bonusFrom(option.label),
  carry: () => 6,
  unequip: () => 1,
  play_race: ({ view }) => (view.self.race ? 12 : 85),
  play_class: ({ view }) => (view.self.class ? 12 : 85),
  play_gual: ({ combat, winning }) => {
    if (combat && winning) return 12
    if (combat && !winning) return 74
    return 62
  },
  play_curse: () => 28,
  sell_start: ({ view }) => (view.self.gold >= 1000 ? 60 : 0),
  look_for_trouble: ({ view }) => {
    const beatable = view.self.hand.some((c) => {
      const lvl = monsterLevel(c)
      return lvl !== null && view.self.combat > lvl
    })
    return beatable ? 92 : 0
  },
  loot: () => 48,
  play_oneshot: ({ combat, inFight, winning }) => {
    if (!combat) return 0
    if (inFight && !winning) return 110
    if (!inFight && winning) return 95
    if (!inFight && !winning) return 20
    return 15
  },
  play_enhancer: ({ combat, inFight }) => {
    if (!combat) return 0
    return inFight ? 4 : 88
  },
  play_wandering: ({ combat, inFight }) => {
    if (!combat) return 0
    return inFight ? 3 : 80
  },
  ask_help: ({ inFight, winning }) => (inFight && !winning ? 100 : 5),
  accept_help: ({ p }) => (p.includes('nothing') ? 25 : 78),
  reject_help: () => 40,
  berserk: ({ inFight, winning }) => (inFight && !winning ? 96 : 10),
  backstab: ({ inFight, winning }) => (inFight && !winning ? 90 : 12),
  wizard_bolt: ({ inFight, winning }) => (inFight && !winning ? 93 : 12),
  choose_side: ({ action, inFight, winning }) => {
    if (!isOp(action, 'choose_side')) return 10
    if (action.side === 'heroes') return inFight || !winning ? 90 : 10
    return inFight ? 8 : 90
  },
  choose_terms: ({ action }) => {
    if (!isOp(action, 'choose_terms')) return 10
    if (action.terms === 'split') return 70
    if (action.terms === 'first_pick') return 60
    return 25
  },
  choose_player: ({ action, view, p }) => {
    if (!isOp(action, 'choose_player')) return 10
    const target = view.players.find((pl) => pl.id === action.playerId)
    if (p.includes('curse')) return (target?.level ?? 0) * 10
    if (p.includes('help')) return target?.combat ?? 0
    return target?.level ?? 0
  },
  choose_card: ({ action, view, p, inFight }) => {
    if (!isOp(action, 'choose_card')) return 10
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
  },
  stop_picking: ({ p, winning }) => {
    if (p.includes('selling') || p.includes('confirm')) return 80
    if (p.includes('berserk')) return winning ? 70 : 20
    if (p.includes('reroll') || p.includes('halfling')) return 15
    return 30
  },
  halfling_reroll: ({ action }) => {
    if (!isOp(action, 'halfling_reroll')) return 10
    return action.accept ? 80 : 20
  },
}

function scoreAction(view: DungeonView, prompt: string, option: DecisionOption): number {
  const action = option.value as ActionValue
  const combat = view.combat
  const ctx: ScoreContext = {
    view,
    option,
    action,
    combat,
    inFight: Boolean(combat && (combat.fighterId === view.forPlayer || combat.helperId === view.forPlayer)),
    winning: combat?.winning ?? false,
    p: prompt.toLowerCase(),
  }
  const score = actionScorers[action.op]
  return score ? score(ctx) : 10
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
