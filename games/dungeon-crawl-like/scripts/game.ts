import {
  SeededRng,
  playerWinner,
  winnerSeatId,
  type DecisionAnswer,
  type DecisionOption,
  type DecisionRequest,
  type DriveResult,
} from '@boardsmith/core'
import { loadCatalog, type Catalog } from './catalog.js'
import {
  bigItemLimit,
  canUse,
  cardView,
  carriedOf,
  className,
  discardPileFor,
  equipBlocked,
  equippedOf,
  fleeStat,
  handLimit,
  handOf,
  hasExtra,
  heroSidePower,
  heroesWin,
  isStrictlyLowest,
  itemsInPlay,
  lowestLevelOthers,
  monsterPower,
  playerCombat,
  raceName,
  seat,
  slotTaken,
  spaceId,
  totalGold,
  warriorPresent,
} from './rules.js'
import type {
  ActionValue,
  Card,
  CardEffect,
  CardTemplate,
  CombatState,
  DungeonState,
  DungeonView,
  GameOptions,
  HelpTerms,
  PublicSeat,
  Seat,
  Slot,
} from './types.js'

type AskGen = Generator<DecisionRequest, ActionValue, unknown>
type StepGen = Generator<DecisionRequest, void, unknown>
type PrepStrategy = (player: Seat, choice: ActionValue) => StepGen
type CombatStrategy = (player: Seat, combat: CombatState, choice: ActionValue) => StepGen
type CardEffectStrategy = (player: Seat, effect: CardEffect, source: string) => StepGen

export class DungeonGame {
  readonly state: DungeonState
  private readonly rng: SeededRng
  private readonly catalog: Catalog
  private readonly maxTurns: number
  private seq = 0
  private gen: Generator<DecisionRequest, void, unknown> | null = null
  private pending: DecisionRequest | null = null
  private nextInstance = 1

  constructor(opts: GameOptions) {
    this.rng = new SeededRng(opts.seed ?? 'dungeon')
    this.catalog = opts.catalog
      ? {
          doors: opts.catalog.doors,
          treasures: opts.catalog.treasures,
          byId: new Map([...opts.catalog.doors, ...opts.catalog.treasures].map((t) => [t.id, t])),
        }
      : loadCatalog(opts.gameDir)
    this.maxTurns = opts.maxTurns ?? 200
    const players: Seat[] = opts.players.map((p) => ({
      id: p.id,
      name: p.name,
      kind: p.kind,
      level: 1,
      raceId: null,
      classId: null,
    }))
    this.state = {
      seed: opts.seed ?? 'dungeon',
      winLevel: opts.winLevel ?? 10,
      fleeTarget: opts.fleeTarget ?? 5,
      turn: 1,
      round: 1,
      phase: 'setup',
      activePlayer: players[0]?.id ?? '',
      players,
      cards: new Map(),
      spaces: new Map([
        ['door_deck', []],
        ['door_discard', []],
        ['treasure_deck', []],
        ['treasure_discard', []],
        ['combat', []],
      ]),
      combat: null,
      foughtThisTurn: false,
      log: [],
      ended: false,
      winner: null,
    }
    for (const p of players) {
      this.state.spaces.set(spaceId('hand', p.id), [])
      this.state.spaces.set(spaceId('equipped', p.id), [])
      this.state.spaces.set(spaceId('carried', p.id), [])
      this.state.spaces.set(spaceId('board', p.id), [])
    }
    this.buildDecks(opts)
    this.dealStartingHands(opts)
    this.note(
      `Dealt 4 door + 4 treasure to ${players.map((p) => p.name).join(', ')}. First to level ${this.state.winLevel} by killing a monster wins.`,
    )
  }

  start(): DriveResult {
    this.gen = this.play()
    return this.step(undefined)
  }

  submit(answer: DecisionAnswer | unknown): DriveResult {
    const value = isAnswer(answer) ? answer.value : answer
    if (this.pending && isAnswer(answer)) {
      if (answer.id !== this.pending.id) {
        throw new Error(`Answer id "${answer.id}" does not match pending "${this.pending.id}"`)
      }
      if (answer.player !== this.pending.player) {
        throw new Error(`Answer player "${answer.player}" does not match pending "${this.pending.player}"`)
      }
    }
    return this.step(value)
  }

  view(playerId: string): DungeonView {
    const me = seat(this.state, playerId)
    const pending = this.pending?.player === playerId ? this.pending : null
    const winnerId = winnerSeatId(this.state.winner)
    const winner = winnerId ? seat(this.state, winnerId) : null
    return {
      forPlayer: playerId,
      turn: this.state.turn,
      round: this.state.round,
      phase: this.state.phase,
      activePlayer: this.state.activePlayer,
      activeName: this.state.activePlayer ? seat(this.state, this.state.activePlayer).name : '',
      players: this.state.players.map((p) => this.publicSeat(p)),
      self: {
        hand: handOf(this.state, playerId).map(cardView),
        equipped: equippedOf(this.state, playerId).map(cardView),
        carried: carriedOf(this.state, playerId).map(cardView),
        race: me.raceId ? cardView(this.mustCard(me.raceId)) : null,
        class: me.classId ? cardView(this.mustCard(me.classId)) : null,
        level: me.level,
        combat: playerCombat(this.state, playerId, this.state.combat),
        flee: fleeStat(this.state, playerId, this.state.combat),
        gold: totalGold(this.state, playerId),
      },
      combat: this.publicCombat(),
      log: this.state.log.slice(-12),
      doorCount: (this.state.spaces.get('door_deck') ?? []).length,
      treasureCount: (this.state.spaces.get('treasure_deck') ?? []).length,
      ended: this.state.ended,
      winner: this.state.winner,
      winnerName: winner?.name ?? null,
      pending,
    }
  }

  private step(value: unknown): DriveResult {
    if (!this.gen) throw new Error('Game has not started')
    const result = this.gen.next(value as ActionValue)
    if (result.done) {
      this.pending = null
      this.state.phase = 'game_over'
      return this.result()
    }
    this.pending = result.value
    return this.result()
  }

  private result(): DriveResult {
    return {
      pendingDecision: this.pending,
      ended: this.state.ended,
      winner: this.state.winner,
      log: this.state.log,
    }
  }

  private *play(): Generator<DecisionRequest, void, unknown> {
    while (!this.state.ended) {
      if (this.state.round > this.maxTurns) {
        this.note(`Turn cap (${this.maxTurns}) reached — highest level wins.`)
        this.endByHighest()
        return
      }
      for (const player of this.state.players) {
        if (this.state.ended) return
        this.state.activePlayer = player.id
        this.state.foughtThisTurn = false
        this.state.combat = null
        this.note(`── ${player.name === 'You' ? 'Your' : `${player.name}'s`} turn (level ${player.level}) ──`)
        yield* this.prep(player)
        if (this.state.ended) return
        yield* this.kickDoor(player)
        if (this.state.ended) return
        if (!this.state.foughtThisTurn) {
          yield* this.afterDoor(player)
          if (this.state.ended) return
        }
        yield* this.charity(player)
        this.state.turn += 1
      }
      this.state.round += 1
    }
  }

  private *prep(player: Seat): Generator<DecisionRequest, void, unknown> {
    this.state.phase = 'prep'
    for (;;) {
      const options = this.prepOptions(player)
      const choice = yield* this.ask(player.id, `${player.name}: prep (equip, identities, sell, curses)`, options)
      if (choice.op === 'done') return
      yield* this.applyPrep(player, choice)
      if (this.state.ended) return
    }
  }

  private prepOptions(player: Seat): DecisionOption[] {
    const opts: DecisionOption[] = []
    for (const card of handOf(this.state, player.id)) {
      if (card.type === 'item') {
        const block = equipBlocked(this.state, player.id, card)
        opts.push(option({ op: 'equip', cardId: card.id }, `Equip ${card.name} (${cardView(card).summary})`, Boolean(block), block ?? undefined))
        opts.push(option({ op: 'carry', cardId: card.id }, `Carry ${card.name} (backpack)`))
      }
      if (card.type === 'race') {
        opts.push(option({ op: 'play_race', cardId: card.id }, `Play race: ${card.name}`))
      }
      if (card.type === 'class') {
        opts.push(option({ op: 'play_class', cardId: card.id }, `Play class: ${card.name}`))
      }
      if (card.type === 'go_up_a_level' || (card.type === 'one_shot' && card.template.effect?.type === 'gain_level')) {
        const blocked = player.level >= this.state.winLevel - 1
        opts.push(option(
          { op: 'play_gual', cardId: card.id },
          `Play ${card.name} (+1 level)`,
          blocked,
          blocked ? 'Cannot reach the winning level except by killing a monster' : undefined,
        ))
      }
      if (card.type === 'curse') {
        opts.push(option({ op: 'play_curse', cardId: card.id }, `Play curse: ${card.name}`))
      }
    }
    for (const card of equippedOf(this.state, player.id)) {
      opts.push(option({ op: 'unequip', cardId: card.id }, `Unequip ${card.name}`))
    }
    const gold = totalGold(this.state, player.id)
    const canSell = gold >= 1000 && player.level < this.state.winLevel - 1
    opts.push(option(
      { op: 'sell_start' },
      `Sell items for a level (${gold}g / 1000g)`,
      !canSell,
      player.level >= this.state.winLevel - 1 ? 'Selling cannot win the game' : 'Need 1000g of items',
    ))
    opts.push(option({ op: 'done' }, 'Done — kick open the door'))
    return opts
  }

  private readonly prepStrategies: Partial<Record<ActionValue['op'], PrepStrategy>> = {
    equip: (player, choice) => this.prepEquip(player, choice),
    unequip: (player, choice) => this.prepUnequip(player, choice),
    carry: (player, choice) => this.prepCarry(player, choice),
    play_race: (player, choice) => this.prepPlayRace(player, choice),
    play_class: (player, choice) => this.prepPlayClass(player, choice),
    play_gual: (player, choice) => this.prepPlayGual(player, choice),
    play_curse: (player, choice) => this.prepPlayCurse(player, choice),
    sell_start: (player, choice) => this.prepSellStart(player, choice),
  }

  private *applyPrep(player: Seat, choice: ActionValue): StepGen {
    const strategy = this.prepStrategies[choice.op]
    if (!strategy) return
    yield* strategy(player, choice)
  }

  private *prepEquip(player: Seat, choice: ActionValue): StepGen {
    if (choice.op !== 'equip') return
    this.equip(player, this.mustCard(choice.cardId))
  }

  private *prepUnequip(player: Seat, choice: ActionValue): StepGen {
    if (choice.op !== 'unequip') return
    this.move(this.mustCard(choice.cardId), spaceId('carried', player.id), player.id)
    this.note(`${player.name} unequips ${this.mustCard(choice.cardId).name}.`)
  }

  private *prepCarry(player: Seat, choice: ActionValue): StepGen {
    if (choice.op !== 'carry') return
    this.move(this.mustCard(choice.cardId), spaceId('carried', player.id), player.id)
    this.note(`${player.name} stashes ${this.mustCard(choice.cardId).name} in the backpack.`)
  }

  private *prepPlayRace(player: Seat, choice: ActionValue): StepGen {
    if (choice.op !== 'play_race') return
    this.playIdentity(player, this.mustCard(choice.cardId), 'race')
  }

  private *prepPlayClass(player: Seat, choice: ActionValue): StepGen {
    if (choice.op !== 'play_class') return
    this.playIdentity(player, this.mustCard(choice.cardId), 'class')
  }

  private *prepPlayGual(player: Seat, choice: ActionValue): StepGen {
    if (choice.op !== 'play_gual') return
    this.discard(this.mustCard(choice.cardId))
    this.gainLevels(player, 1, 'other')
  }

  private *prepPlayCurse(player: Seat, choice: ActionValue): StepGen {
    if (choice.op !== 'play_curse') return
    yield* this.playCurseFromHand(player, this.mustCard(choice.cardId))
  }

  private *prepSellStart(player: Seat, _choice: ActionValue): StepGen {
    yield* this.sellForLevel(player)
  }

  private *kickDoor(player: Seat): Generator<DecisionRequest, void, unknown> {
    this.state.phase = 'kick_door'
    const card = this.draw('door_deck')
    if (!card) {
      this.note(`${player.name} kicks the door — the dungeon is empty.`)
      return
    }
    this.note(`${player.name} kicks open the door: ${card.name} (${cardView(card).summary}).`)
    if (card.type === 'monster') {
      yield* this.combat(player, [card])
      return
    }
    if (card.type === 'curse') {
      yield* this.applyEffect(player, card.template.effect, `${card.name}`)
      this.discard(card)
      return
    }
    this.move(card, spaceId('hand', player.id), player.id)
    this.note(`${card.name} goes into ${player.name}'s hand.`)
  }

  private *afterDoor(player: Seat): Generator<DecisionRequest, void, unknown> {
    this.state.phase = 'after_door'
    const monsters = handOf(this.state, player.id).filter((c) => c.type === 'monster')
    const options: DecisionOption[] = [
      option(
        { op: 'look_for_trouble' },
        'Look for trouble (play a monster from hand)',
        monsters.length === 0,
        'No monster in hand',
      ),
      option({ op: 'loot' }, 'Loot the room (draw a face-down door card)'),
      option({ op: 'pass' }, 'Pass'),
    ]
    const choice = yield* this.ask(player.id, `${player.name}: no fight yet — what now?`, options)
    if (choice.op === 'look_for_trouble') {
      const pick = yield* this.ask(
        player.id,
        'Which monster will you fight?',
        monsters.map((c) => option({ op: 'choose_card', cardId: c.id }, `${c.name} (${cardView(c).summary})`)),
      )
      if (pick.op === 'choose_card') {
        const monster = this.mustCard(pick.cardId)
        this.note(`${player.name} looks for trouble with ${monster.name}.`)
        yield* this.combat(player, [monster])
      }
      return
    }
    if (choice.op === 'loot') {
      const card = this.draw('door_deck')
      if (!card) {
        this.note('The door deck is empty.')
        return
      }
      this.move(card, spaceId('hand', player.id), player.id)
      this.note(`${player.name} loots the room and tucks a door card into their hand.`)
    }
  }

  private *charity(player: Seat): Generator<DecisionRequest, void, unknown> {
    this.state.phase = 'charity'
    const limit = handLimit(this.state, player.id)
    let extra = handOf(this.state, player.id).length - limit
    if (extra <= 0) return
    const lowest = lowestLevelOthers(this.state, player.id)
    const discard = isStrictlyLowest(this.state, player.id) || lowest.length === 0
    if (discard) {
      this.note(`${player.name} is lowest level and must discard ${extra} card(s) (hand limit ${limit}).`)
      while (extra > 0 && handOf(this.state, player.id).length > 0) {
        const cards = handOf(this.state, player.id)
        const pick = yield* this.ask(
          player.id,
          `Discard ${extra} more card(s)`,
          cards.map((c) => option({ op: 'choose_card', cardId: c.id }, `${c.name} (${cardView(c).summary})`)),
        )
        if (pick.op === 'choose_card') {
          this.discard(this.mustCard(pick.cardId))
          this.note(`${player.name} discards ${this.mustCard(pick.cardId).name}.`)
          extra -= 1
        }
      }
      return
    }
    let receiver = lowest[0]!
    if (lowest.length > 1) {
      const pick = yield* this.ask(
        player.id,
        'Give excess cards to which lowest-level player?',
        lowest.map((p) => option({ op: 'choose_player', playerId: p.id }, p.name)),
      )
      if (pick.op === 'choose_player') receiver = seat(this.state, pick.playerId)
    }
    this.note(`${player.name} gives ${extra} card(s) to ${receiver.name} (charity).`)
    while (extra > 0 && handOf(this.state, player.id).length > 0) {
      const cards = handOf(this.state, player.id)
      const pick = yield* this.ask(
        player.id,
        `Give ${extra} more card(s) to ${receiver.name}`,
        cards.map((c) => option({ op: 'choose_card', cardId: c.id }, `${c.name} (${cardView(c).summary})`)),
      )
      if (pick.op === 'choose_card') {
        this.move(this.mustCard(pick.cardId), spaceId('hand', receiver.id), receiver.id)
        extra -= 1
      }
    }
  }

  private *combat(fighter: Seat, monsters: Card[]): Generator<DecisionRequest, void, unknown> {
    this.state.phase = 'combat'
    this.state.foughtThisTurn = true
    for (const m of monsters) this.move(m, 'combat', null)
    const combat: CombatState = {
      fighterId: fighter.id,
      helperId: null,
      helpTerms: null,
      monsters: monsters.map((m) => m.id),
      heroBonus: 0,
      monsterBonus: 0,
      fleeBonus: 0,
      treasureMult: 1,
      asked: [],
      berserkUsed: [],
      backstabUsed: [],
      wizardUsed: [],
      halflingRerollUsed: [],
    }
    this.state.combat = combat
    this.note(`Combat! ${this.combatHeadline()}`)
    yield* this.interference(combat)
    if (heroesWin(this.state, combat)) {
      yield* this.combatWin(fighter, combat)
    } else {
      yield* this.combatLose(combat)
    }
    for (const id of [...combat.monsters]) {
      const card = this.state.cards.get(id)
      if (card) this.discard(card)
    }
    this.state.combat = null
    this.state.spaces.set('combat', [])
  }

  private *interference(combat: CombatState): Generator<DecisionRequest, void, unknown> {
    const order = this.state.players.map((p) => p.id)
    let start = order.indexOf(combat.fighterId)
    if (start < 0) start = 0
    const passed = new Set<string>()
    let safety = 0
    while (passed.size < order.length && safety < 80) {
      safety += 1
      for (let k = 0; k < order.length; k++) {
        const pid = order[(start + k) % order.length]!
        if (this.state.ended) return
        const options = this.combatOptions(pid, combat)
        const choice = yield* this.ask(pid, `${seat(this.state, pid).name}: interference — ${this.combatHeadline()}`, options)
        if (choice.op === 'pass') {
          passed.add(pid)
          if (passed.size >= order.length) return
          continue
        }
        passed.clear()
        yield* this.applyCombatAction(pid, combat, choice)
        start = (order.indexOf(pid) + 1) % order.length
        break
      }
    }
  }

  private combatOptions(playerId: string, combat: CombatState): DecisionOption[] {
    const opts: DecisionOption[] = []
    const inFight = playerId === combat.fighterId || playerId === combat.helperId
    for (const card of handOf(this.state, playerId)) {
      if (card.type === 'one_shot' && card.template.timing === 'interference') {
        opts.push(option({ op: 'play_oneshot', cardId: card.id }, `Play ${card.name} (${cardView(card).summary})`))
      }
      if (card.type === 'enhancer' && card.template.timing === 'interference') {
        opts.push(option({ op: 'play_enhancer', cardId: card.id }, `Play ${card.name} (${cardView(card).summary})`))
      }
      if (card.type === 'wandering_monster') {
        const monsters = handOf(this.state, playerId).filter((c) => c.type === 'monster')
        opts.push(option(
          { op: 'play_wandering', cardId: card.id },
          `Play ${card.name}`,
          monsters.length === 0,
          'Need a monster in hand',
        ))
      }
      if (card.type === 'curse') {
        opts.push(option({ op: 'play_curse', cardId: card.id }, `Curse someone: ${card.name}`))
      }
      if (card.type === 'item') {
        const block = equipBlocked(this.state, playerId, card)
        opts.push(option({ op: 'equip', cardId: card.id }, `Equip ${card.name}`, Boolean(block), block ?? undefined))
      }
      if (card.type === 'go_up_a_level' || (card.type === 'one_shot' && card.template.effect?.type === 'gain_level')) {
        const blocked = seat(this.state, playerId).level >= this.state.winLevel - 1
        opts.push(option({ op: 'play_gual', cardId: card.id }, `Play ${card.name}`, blocked, 'Cannot win by this'))
      }
    }
    if (playerId === combat.fighterId && !combat.helperId) {
      const candidates = this.state.players.filter((p) => p.id !== playerId && !combat.asked.includes(p.id))
      opts.push(option(
        { op: 'ask_help' },
        'Ask for help',
        candidates.length === 0,
        'Nobody left to ask',
      ))
    }
    if (inFight && hasExtra(this.state, playerId, 'berserk') && !combat.berserkUsed.includes(playerId)) {
      const n = handOf(this.state, playerId).length
      opts.push(option({ op: 'berserk' }, 'Warrior berserk (discard up to 3 cards for +1 each)', n === 0, 'No cards'))
    }
    if (inFight && hasExtra(this.state, playerId, 'backstab') && !combat.backstabUsed.includes(playerId)) {
      opts.push(option({ op: 'backstab' }, 'Burglar backstab (−2 monster)'))
    }
    if (inFight && hasExtra(this.state, playerId, 'wizard_bolt') && !combat.wizardUsed.includes(playerId)) {
      opts.push(option(
        { op: 'wizard_bolt' },
        'Wizard bolt (discard 1 card for +3)',
        handOf(this.state, playerId).length === 0,
        'No cards',
      ))
    }
    opts.push(option({ op: 'pass' }, 'Pass'))
    return opts
  }

  private readonly combatStrategies: Partial<Record<ActionValue['op'], CombatStrategy>> = {
    play_oneshot: (player, combat, choice) => this.combatPlayOneshot(player, combat, choice),
    play_enhancer: (player, combat, choice) => this.combatPlayEnhancer(player, combat, choice),
    play_wandering: (player, combat, choice) => this.combatPlayWandering(player, combat, choice),
    play_curse: (player, combat, choice) => this.combatPlayCurse(player, combat, choice),
    equip: (player, combat, choice) => this.combatEquip(player, combat, choice),
    play_gual: (player, combat, choice) => this.combatPlayGual(player, combat, choice),
    ask_help: (player, combat, choice) => this.combatAskHelp(player, combat, choice),
    berserk: (player, combat, choice) => this.combatBerserk(player, combat, choice),
    backstab: (player, combat, choice) => this.combatBackstab(player, combat, choice),
    wizard_bolt: (player, combat, choice) => this.combatWizardBolt(player, combat, choice),
  }

  private *applyCombatAction(playerId: string, combat: CombatState, choice: ActionValue): StepGen {
    const player = seat(this.state, playerId)
    const strategy = this.combatStrategies[choice.op]
    if (!strategy) return
    yield* strategy(player, combat, choice)
  }

  private *combatPlayOneshot(player: Seat, combat: CombatState, choice: ActionValue): StepGen {
    if (choice.op !== 'play_oneshot') return
    const card = this.mustCard(choice.cardId)
    const effect = card.template.effect
    if (effect?.type === 'modify_side') {
      const side = yield* this.ask(
        player.id,
        `Apply ${card.name} (${effect.amount >= 0 ? '+' : ''}${effect.amount}) to which side?`,
        [
          option({ op: 'choose_side', side: 'heroes' }, 'Heroes'),
          option({ op: 'choose_side', side: 'monsters' }, 'Monsters'),
        ],
      )
      if (side.op === 'choose_side') {
        if (side.side === 'heroes') combat.heroBonus += effect.amount
        else combat.monsterBonus += effect.amount
        this.note(`${player.name} plays ${card.name} on the ${side.side} (${this.combatHeadline()}).`)
      }
    } else if (effect?.type === 'modify_monster') {
      combat.monsterBonus += effect.amount
      this.note(`${player.name} plays ${card.name} (${this.combatHeadline()}).`)
    } else if (effect?.type === 'modify_flee') {
      combat.fleeBonus += effect.amount
      this.note(`${player.name} plays ${card.name} (flee ${combat.fleeBonus >= 0 ? '+' : ''}${combat.fleeBonus}).`)
    }
    this.discard(card)
  }

  private *combatPlayEnhancer(player: Seat, combat: CombatState, choice: ActionValue): StepGen {
    if (choice.op !== 'play_enhancer') return
    const card = this.mustCard(choice.cardId)
    combat.monsterBonus += card.template.bonus
    combat.treasureMult *= card.template.treasureMult
    this.discard(card)
    this.note(`${player.name} plays ${card.name} (${this.combatHeadline()}).`)
  }

  private *combatPlayWandering(player: Seat, combat: CombatState, choice: ActionValue): StepGen {
    if (choice.op !== 'play_wandering') return
    const card = this.mustCard(choice.cardId)
    const monsters = handOf(this.state, player.id).filter((c) => c.type === 'monster')
    const pick = yield* this.ask(
      player.id,
      'Add which monster to the fight?',
      monsters.map((c) => option({ op: 'choose_card', cardId: c.id }, `${c.name} (${cardView(c).summary})`)),
    )
    if (pick.op === 'choose_card') {
      const monster = this.mustCard(pick.cardId)
      this.move(monster, 'combat', null)
      combat.monsters.push(monster.id)
      this.discard(card)
      this.note(`${player.name} sends ${monster.name} wandering in! (${this.combatHeadline()})`)
    }
  }

  private *combatPlayCurse(player: Seat, _combat: CombatState, choice: ActionValue): StepGen {
    if (choice.op !== 'play_curse') return
    yield* this.playCurseFromHand(player, this.mustCard(choice.cardId))
  }

  private *combatEquip(player: Seat, _combat: CombatState, choice: ActionValue): StepGen {
    if (choice.op !== 'equip') return
    this.equip(player, this.mustCard(choice.cardId))
  }

  private *combatPlayGual(player: Seat, _combat: CombatState, choice: ActionValue): StepGen {
    if (choice.op !== 'play_gual') return
    this.discard(this.mustCard(choice.cardId))
    this.gainLevels(player, 1, 'other')
  }

  private *combatAskHelp(player: Seat, combat: CombatState, _choice: ActionValue): StepGen {
    yield* this.askForHelp(player, combat)
  }

  private *combatBerserk(player: Seat, combat: CombatState, _choice: ActionValue): StepGen {
    yield* this.berserk(player, combat)
  }

  private *combatBackstab(player: Seat, combat: CombatState, _choice: ActionValue): StepGen {
    combat.monsterBonus -= 2
    combat.backstabUsed.push(player.id)
    this.note(`${player.name} backstabs the monster (−2). ${this.combatHeadline()}`)
  }

  private *combatWizardBolt(player: Seat, combat: CombatState, _choice: ActionValue): StepGen {
    yield* this.wizardBolt(player, combat)
  }

  private *askForHelp(fighter: Seat, combat: CombatState): Generator<DecisionRequest, void, unknown> {
    const candidates = this.state.players.filter((p) => p.id !== fighter.id && !combat.asked.includes(p.id))
    if (candidates.length === 0) return
    const who = yield* this.ask(
      fighter.id,
      'Ask whom for help?',
      candidates.map((p) => option({ op: 'choose_player', playerId: p.id }, `${p.name} (combat ${playerCombat(this.state, p.id, combat)})`)),
    )
    if (who.op !== 'choose_player') return
    const helper = seat(this.state, who.playerId)
    combat.asked.push(helper.id)
    const terms = yield* this.ask(
      fighter.id,
      `Offer ${helper.name} which treasure share?`,
      [
        option({ op: 'choose_terms', terms: 'nothing' }, 'Nothing (you keep all treasure)'),
        option({ op: 'choose_terms', terms: 'first_pick' }, 'First pick (they take 1 treasure)'),
        option({ op: 'choose_terms', terms: 'split' }, 'Split (they take half, rounded down)'),
      ],
    )
    if (terms.op !== 'choose_terms') return
    const reply = yield* this.ask(
      helper.id,
      `${fighter.name} offers help for ${terms.terms.replace('_', ' ')}. Join the fight?`,
      [
        option({ op: 'accept_help' }, `Help (combat would be ${heroSidePower(this.state, { ...combat, helperId: helper.id })})`),
        option({ op: 'reject_help' }, 'Refuse'),
      ],
    )
    if (reply.op === 'accept_help') {
      combat.helperId = helper.id
      combat.helpTerms = terms.terms
      this.note(`${helper.name} jumps in to help ${fighter.name} (${terms.terms}). ${this.combatHeadline()}`)
    } else {
      this.note(`${helper.name} refuses to help.`)
    }
  }

  private *berserk(player: Seat, combat: CombatState): Generator<DecisionRequest, void, unknown> {
    combat.berserkUsed.push(player.id)
    let gained = 0
    for (let i = 0; i < 3; i++) {
      const cards = handOf(this.state, player.id)
      if (cards.length === 0) break
      const pick = yield* this.ask(
        player.id,
        `Berserk: discard a card for +1 (${i}/3).`,
        [
          ...cards.map((c) => option({ op: 'choose_card', cardId: c.id }, `Discard ${c.name}`)),
          option({ op: 'stop_picking' }, 'Stop'),
        ],
      )
      if (pick.op !== 'choose_card') break
      this.discard(this.mustCard(pick.cardId))
      gained += 1
    }
    combat.heroBonus += gained
    this.note(`${player.name} berserks for +${gained}. ${this.combatHeadline()}`)
  }

  private *wizardBolt(player: Seat, combat: CombatState): Generator<DecisionRequest, void, unknown> {
    const cards = handOf(this.state, player.id)
    if (cards.length === 0) return
    const pick = yield* this.ask(
      player.id,
      'Discard which card for Wizard bolt (+3)?',
      cards.map((c) => option({ op: 'choose_card', cardId: c.id }, c.name)),
    )
    if (pick.op !== 'choose_card') return
    this.discard(this.mustCard(pick.cardId))
    combat.wizardUsed.push(player.id)
    combat.heroBonus += 3
    this.note(`${player.name} hurls a wizard bolt (+3). ${this.combatHeadline()}`)
  }

  private *combatWin(fighter: Seat, combat: CombatState): Generator<DecisionRequest, void, unknown> {
    const levels = combat.monsters.reduce((n, id) => n + (this.state.cards.get(id)?.template.levels ?? 1), 0)
    const treasures = Math.floor(
      combat.monsters.reduce((n, id) => n + (this.state.cards.get(id)?.template.treasures ?? 1), 0) * combat.treasureMult,
    )
    const names = combat.monsters.map((id) => this.state.cards.get(id)?.name ?? id).join(' + ')
    this.note(`${fighter.name} defeats ${names}! +${levels} level(s), ${treasures} treasure.`)
    this.gainLevels(fighter, levels, 'kill')
    const loot: Card[] = []
    for (let i = 0; i < treasures; i++) {
      const card = this.draw('treasure_deck')
      if (card) loot.push(card)
    }
    yield* this.settleLoot(fighter, combat, loot)
  }

  private *settleLoot(fighter: Seat, combat: CombatState, loot: Card[]): Generator<DecisionRequest, void, unknown> {
    if (loot.length === 0) return
    const helper = combat.helperId ? seat(this.state, combat.helperId) : null
    const terms = combat.helpTerms
    const remaining = [...loot]
    const take = (card: Card, who: Seat): void => {
      this.move(card, spaceId('hand', who.id), who.id)
    }

    if (!helper || !terms || terms === 'nothing') {
      for (const card of remaining) take(card, fighter)
      this.note(`${fighter.name} takes ${remaining.map((c) => c.name).join(', ')}.`)
      return
    }

    if (terms === 'first_pick' && remaining.length > 0) {
      const pick = yield* this.pickLoot(helper, remaining, 'First pick of the treasure')
      if (pick.op === 'choose_card') {
        const card = this.mustCard(pick.cardId)
        take(card, helper)
        this.note(`${helper.name} first-picks ${card.name}.`)
        remaining.splice(remaining.findIndex((c) => c.id === card.id), 1)
      }
      for (const card of remaining) take(card, fighter)
      return
    }

    const helperCount = Math.floor(remaining.length / 2)
    for (let i = 0; i < helperCount; i++) {
      if (remaining.length === 0) break
      const pick = yield* this.pickLoot(helper, remaining, `Split: pick treasure ${i + 1}/${helperCount}`)
      if (pick.op === 'choose_card') {
        const card = this.mustCard(pick.cardId)
        take(card, helper)
        remaining.splice(remaining.findIndex((c) => c.id === card.id), 1)
      }
    }
    for (const card of remaining) take(card, fighter)
  }

  private *pickLoot(player: Seat, loot: Card[], prompt: string): AskGen {
    if (loot.length === 1) return { op: 'choose_card', cardId: loot[0]!.id }
    return yield* this.ask(
      player.id,
      prompt,
      loot.map((c) => option({ op: 'choose_card', cardId: c.id }, `${c.name} (${cardView(c).summary})`)),
    )
  }

  private *combatLose(combat: CombatState): Generator<DecisionRequest, void, unknown> {
    this.note(`The monster side wins (${this.combatHeadline()}). Time to run!`)
    const heroes = [combat.fighterId, ...combat.helperId ? [combat.helperId] : []]
    for (const pid of heroes) {
      yield* this.tryFlee(seat(this.state, pid), combat)
    }
  }

  private *tryFlee(player: Seat, combat: CombatState): Generator<DecisionRequest, void, unknown> {
    const run = (): { face: number; total: number } => {
      const face = this.rng.randomInt(1, 6)
      const total = face + fleeStat(this.state, player.id, combat)
      return { face, total }
    }
    let { face, total } = run()
    this.note(`${player.name} rolls ${face} + flee ${fleeStat(this.state, player.id, combat)} = ${total} (need ${this.state.fleeTarget}).`)
    if (total < this.state.fleeTarget && hasExtra(this.state, player.id, 'flee_reroll') && !combat.halflingRerollUsed.includes(player.id) && handOf(this.state, player.id).length > 0) {
      const cards = handOf(this.state, player.id)
      const pick = yield* this.ask(
        player.id,
        'Halfling: discard a card to reroll flee?',
        [
          ...cards.map((c) => option({ op: 'choose_card', cardId: c.id }, `Discard ${c.name} and reroll`)),
          option({ op: 'stop_picking' }, 'Keep this roll'),
        ],
      )
      if (pick.op === 'choose_card') {
        this.discard(this.mustCard(pick.cardId))
        combat.halflingRerollUsed.push(player.id)
        ;({ face, total } = run())
        this.note(`${player.name} rerolls: ${face} + flee = ${total}.`)
      }
    }
    if (total >= this.state.fleeTarget) {
      this.note(`${player.name} escapes!`)
      return
    }
    this.note(`${player.name} is caught! Bad stuff.`)
    for (const mid of combat.monsters) {
      const monster = this.state.cards.get(mid)
      if (!monster) continue
      yield* this.applyEffect(player, monster.template.badStuff, monster.name)
    }
  }

  private *playCurseFromHand(player: Seat, card: Card): Generator<DecisionRequest, void, unknown> {
    const others = this.state.players.filter((p) => p.id !== player.id)
    const pick = yield* this.ask(
      player.id,
      `Curse whom with ${card.name}?`,
      others.map((p) => option({ op: 'choose_player', playerId: p.id }, p.name)),
    )
    if (pick.op !== 'choose_player') return
    const target = seat(this.state, pick.playerId)
    this.note(`${player.name} plays ${card.name} on ${target.name}.`)
    yield* this.applyEffect(target, card.template.effect, card.name)
    this.discard(card)
  }

  private readonly effectStrategies: Partial<Record<CardEffect['type'], CardEffectStrategy>> = {
    lose_levels: (player, effect, source) => this.effectLoseLevels(player, effect, source),
    gain_level: (player, effect, source) => this.effectGainLevel(player, effect, source),
    discard_cards: (player, effect, source) => this.effectDiscardCards(player, effect, source),
    lose_item: (player, effect, source) => this.effectLoseItem(player, effect, source),
    lose_slot: (player, effect, source) => this.effectLoseSlot(player, effect, source),
    lose_class: (player, effect, source) => this.effectLoseClass(player, effect, source),
    lose_race: (player, effect, source) => this.effectLoseRace(player, effect, source),
    lose_equipped: (player, effect, source) => this.effectLoseEquipped(player, effect, source),
    death: (player, effect, source) => this.effectDeath(player, effect, source),
  }

  private *applyEffect(player: Seat, effect: CardEffect | undefined, source: string): StepGen {
    if (!effect) {
      this.note(`${source} fizzles.`)
      return
    }
    const strategy = this.effectStrategies[effect.type]
    if (!strategy) return
    yield* strategy(player, effect, source)
  }

  private *effectLoseLevels(player: Seat, effect: CardEffect, source: string): StepGen {
    if (effect.type !== 'lose_levels') return
    const next = Math.max(1, player.level - effect.n)
    this.note(`${player.name} loses ${player.level - next} level(s) from ${source} (now ${next}).`)
    player.level = next
  }

  private *effectGainLevel(player: Seat, effect: CardEffect, _source: string): StepGen {
    if (effect.type !== 'gain_level') return
    this.gainLevels(player, effect.n, 'other')
  }

  private *effectDiscardCards(player: Seat, effect: CardEffect, source: string): StepGen {
    if (effect.type !== 'discard_cards') return
    let n = Math.min(effect.n, handOf(this.state, player.id).length)
    if (n === 0) {
      this.note(`${player.name} has no cards to discard.`)
      return
    }
    while (n > 0) {
      const cards = handOf(this.state, player.id)
      const pick = yield* this.ask(
        player.id,
        `Discard ${n} more card(s) (${source})`,
        cards.map((c) => option({ op: 'choose_card', cardId: c.id }, c.name)),
      )
      if (pick.op === 'choose_card') {
        this.discard(this.mustCard(pick.cardId))
        n -= 1
      }
    }
  }

  private *effectLoseItem(player: Seat, effect: CardEffect, source: string): StepGen {
    if (effect.type !== 'lose_item') return
    const items = itemsInPlay(this.state, player.id)
    if (items.length === 0) {
      if (effect.or_lose_level) {
        player.level = Math.max(1, player.level - 1)
        this.note(`${player.name} has no items — loses a level instead (now ${player.level}).`)
      } else {
        this.note(`${player.name} has no items for ${source} to steal.`)
      }
      return
    }
    const best = items.reduce((a, b) => (b.template.value > a.template.value ? b : a))
    this.discard(best)
    this.note(`${player.name} loses ${best.name} to ${source}.`)
  }

  private *effectLoseSlot(player: Seat, effect: CardEffect, source: string): StepGen {
    if (effect.type !== 'lose_slot') return
    const found = equippedOf(this.state, player.id).filter((c) => c.template.slot === effect.slot)
    if (found.length === 0) {
      this.note(`${player.name} has no ${effect.slot} for ${source}.`)
      return
    }
    for (const c of found) {
      this.discard(c)
      this.note(`${player.name} loses ${c.name}.`)
    }
  }

  private *effectLoseClass(player: Seat, effect: CardEffect, source: string): StepGen {
    if (effect.type !== 'lose_class') return
    this.stripIdentity(player, 'class', source)
  }

  private *effectLoseRace(player: Seat, effect: CardEffect, source: string): StepGen {
    if (effect.type !== 'lose_race') return
    this.stripIdentity(player, 'race', source)
  }

  private *effectLoseEquipped(player: Seat, effect: CardEffect, _source: string): StepGen {
    if (effect.type !== 'lose_equipped') return
    for (const c of equippedOf(this.state, player.id)) {
      this.discard(c)
      this.note(`${player.name} loses ${c.name}.`)
    }
  }

  private *effectDeath(player: Seat, effect: CardEffect, source: string): StepGen {
    if (effect.type !== 'death') return
    this.note(`${player.name} is reduced to a smear by ${source}. Back to level 1; stuff is gone.`)
    player.level = 1
    this.stripIdentity(player, 'class', source)
    this.stripIdentity(player, 'race', source)
    for (const c of itemsInPlay(this.state, player.id)) this.discard(c)
  }

  private *sellForLevel(player: Seat): Generator<DecisionRequest, void, unknown> {
    const pool = [...handOf(this.state, player.id), ...itemsInPlay(this.state, player.id)].filter((c) => c.type === 'item')
    const selected: Card[] = []
    let value = 0
    for (;;) {
      const remaining = pool.filter((c) => !selected.includes(c))
      const opts: DecisionOption[] = remaining.map((c) =>
        option({ op: 'choose_card', cardId: c.id }, `Add ${c.name} (${c.template.value}g)`),
      )
      if (value >= 1000) opts.unshift(option({ op: 'stop_picking' }, `Confirm sale (${value}g → 1 level)`))
      opts.push(option({ op: 'pass' }, 'Cancel'))
      const pick = yield* this.ask(player.id, `Selling: ${value}g in the pile`, opts)
      if (pick.op === 'pass') return
      if (pick.op === 'stop_picking') break
      if (pick.op === 'choose_card') {
        const card = this.mustCard(pick.cardId)
        selected.push(card)
        value += card.template.value
      }
    }
    if (value < 1000) return
    for (const c of selected) this.discard(c)
    this.note(`${player.name} sells ${selected.map((c) => c.name).join(', ')} for ${value}g.`)
    this.gainLevels(player, 1, 'other')
  }

  private *ask(playerId: string, prompt: string, options: DecisionOption[]): AskGen {
    const selectable = options.filter((o) => !o.disabled)
    if (selectable.length === 0) {
      throw new Error(`No legal options for ${prompt}`)
    }
    const id = `d${++this.seq}`
    const request: DecisionRequest = {
      type: 'decision',
      id,
      player: playerId,
      kind: 'chooseOne',
      prompt,
      options,
    }
    for (;;) {
      const raw = yield request
      const matched = matchOption(selectable, raw)
      if (matched) return matched.value as ActionValue
    }
  }

  private equip(player: Seat, card: Card): void {
    const reason = equipBlocked(this.state, player.id, card)
    if (reason) {
      this.note(`Cannot equip ${card.name}: ${reason}`)
      return
    }
    const slot: Slot = card.template.slot ?? 'none'
    if (slot !== 'none' && slot !== 'hands') {
      for (const old of slotTaken(this.state, player.id, slot)) {
        this.move(old, spaceId('carried', player.id), player.id)
        this.note(`${player.name} replaces ${old.name}.`)
      }
    }
    if (slot === 'hands') {
      let used = equippedOf(this.state, player.id)
        .filter((c) => c.template.slot === 'hands')
        .reduce((n, c) => n + c.template.hands, 0)
      const need = card.template.hands
      const hands = equippedOf(this.state, player.id).filter((c) => c.template.slot === 'hands')
      while (used + need > 2 && hands.length > 0) {
        const old = hands.pop()!
        used -= old.template.hands
        this.move(old, spaceId('carried', player.id), player.id)
        this.note(`${player.name} puts away ${old.name} to free a hand.`)
      }
    }
    if (card.template.big) {
      const extras = equippedOf(this.state, player.id).filter((c) => c.template.big)
      const limit = bigItemLimit(this.state, player.id)
      while (extras.length >= limit) {
        const old = extras.pop()!
        this.move(old, spaceId('carried', player.id), player.id)
        this.note(`${player.name} cannot wear two big items — ${old.name} goes to the backpack.`)
      }
    }
    this.move(card, spaceId('equipped', player.id), player.id)
    this.note(`${player.name} equips ${card.name} (combat ${playerCombat(this.state, player.id, this.state.combat)}).`)
  }

  private playIdentity(player: Seat, card: Card, kind: 'race' | 'class'): void {
    if (kind === 'race' && player.raceId) this.stripIdentity(player, 'race', 'replaced')
    if (kind === 'class' && player.classId) this.stripIdentity(player, 'class', 'replaced')
    this.move(card, spaceId('board', player.id), player.id)
    if (kind === 'race') player.raceId = card.id
    else player.classId = card.id
    this.note(`${player.name} is now a ${card.name}.`)
    this.dropIllegalGear(player)
  }

  private dropIllegalGear(player: Seat): void {
    for (const card of equippedOf(this.state, player.id)) {
      if (!canUse(this.state, player.id, card)) {
        this.move(card, spaceId('carried', player.id), player.id)
        this.note(`${card.name} is no longer usable and goes to the backpack.`)
      }
    }
  }

  private stripIdentity(player: Seat, kind: 'race' | 'class', source: string): void {
    const id = kind === 'race' ? player.raceId : player.classId
    if (!id) {
      if (source !== 'replaced') this.note(`${player.name} has no ${kind} to lose.`)
      return
    }
    const card = this.mustCard(id)
    if (kind === 'race') player.raceId = null
    else player.classId = null
    this.discard(card)
    if (source !== 'replaced') this.note(`${player.name} loses ${card.name} (${source}).`)
  }

  private gainLevels(player: Seat, n: number, source: 'kill' | 'other'): void {
    if (n <= 0) return
    const cap = source === 'kill' ? this.state.winLevel : this.state.winLevel - 1
    const next = Math.min(player.level + n, cap)
    if (next === player.level) {
      this.note(`${player.name} cannot gain a level that way (winning level only by killing a monster).`)
      return
    }
    player.level = next
    this.note(`${player.name} is now level ${player.level}${source === 'kill' ? ' (from a kill)' : ''}.`)
    if (player.level >= this.state.winLevel) {
      this.state.ended = true
      this.state.winner = playerWinner(player.id)
      this.note(`${player.name} wins the dungeon!`)
    }
  }

  private endByHighest(): void {
    const best = [...this.state.players].sort((a, b) => b.level - a.level)[0]
    if (!best) return
    this.state.ended = true
    this.state.winner = playerWinner(best.id)
    this.note(`${best.name} is declared the winner at level ${best.level}.`)
  }

  private draw(deck: 'door_deck' | 'treasure_deck'): Card | null {
    this.recycleIfEmpty(deck)
    const ids = this.state.spaces.get(deck) ?? []
    const id = ids.shift()
    if (!id) return null
    this.state.spaces.set(deck, ids)
    const card = this.mustCard(id)
    const limbo = this.state.spaces.get('limbo') ?? []
    if (!limbo.includes(id)) limbo.push(id)
    this.state.spaces.set('limbo', limbo)
    card.space = 'limbo'
    card.owner = null
    return card
  }

  private recycleIfEmpty(deck: 'door_deck' | 'treasure_deck'): void {
    const ids = this.state.spaces.get(deck) ?? []
    if (ids.length > 0) return
    const discard = deck === 'door_deck' ? 'door_discard' : 'treasure_discard'
    const pile = this.state.spaces.get(discard) ?? []
    if (pile.length === 0) return
    const shuffled = this.shuffle([...pile])
    this.state.spaces.set(discard, [])
    this.state.spaces.set(deck, shuffled)
    for (const id of shuffled) {
      const card = this.mustCard(id)
      card.space = deck
      card.owner = null
    }
    this.note(`Shuffled ${discard.replace('_', ' ')} back into the deck.`)
  }

  private move(card: Card, to: string, owner: string | null): void {
    const from = this.state.spaces.get(card.space)
    if (from) this.state.spaces.set(card.space, from.filter((id) => id !== card.id))
    const dest = this.state.spaces.get(to) ?? []
    dest.push(card.id)
    this.state.spaces.set(to, dest)
    card.space = to
    card.owner = owner
  }

  private discard(card: Card): void {
    const p = this.state.players.find((s) => s.raceId === card.id)
    if (p) p.raceId = null
    const q = this.state.players.find((s) => s.classId === card.id)
    if (q) q.classId = null
    this.move(card, discardPileFor(card), null)
  }

  private mustCard(id: string): Card {
    const card = this.state.cards.get(id)
    if (!card) throw new Error(`Unknown card ${id}`)
    return card
  }

  private note(line: string): void {
    this.state.log.push(line)
  }

  private combatHeadline(): string {
    const combat = this.state.combat
    if (!combat) return 'no combat'
    const h = heroSidePower(this.state, combat)
    const m = monsterPower(this.state, combat)
    const names = combat.monsters.map((id) => this.state.cards.get(id)?.name ?? id).join(' + ')
    const helper = combat.helperId ? ` + ${seat(this.state, combat.helperId).name}` : ''
    const edge = h > m || (h === m && warriorPresent(this.state, combat)) ? 'heroes ahead' : 'monsters ahead'
    return `${seat(this.state, combat.fighterId).name}${helper} ${h} vs ${names} ${m} (${edge})`
  }

  private publicSeat(p: Seat): PublicSeat {
    return {
      id: p.id,
      name: p.name,
      kind: p.kind,
      level: p.level,
      race: raceName(this.state, p.id),
      class: className(this.state, p.id),
      combat: playerCombat(this.state, p.id, this.state.combat),
      flee: fleeStat(this.state, p.id, this.state.combat),
      handCount: handOf(this.state, p.id).length,
      equipped: equippedOf(this.state, p.id).map(cardView),
      carried: carriedOf(this.state, p.id).map(cardView),
    }
  }

  private publicCombat(): DungeonView['combat'] {
    const combat = this.state.combat
    if (!combat) return null
    return {
      fighterId: combat.fighterId,
      helperId: combat.helperId,
      helpTerms: combat.helpTerms,
      monsters: combat.monsters.map((id) => cardView(this.mustCard(id))),
      heroPower: heroSidePower(this.state, combat),
      monsterPower: monsterPower(this.state, combat),
      winning: heroesWin(this.state, combat),
    }
  }

  private buildDecks(opts: GameOptions): void {
    const doors = this.instantiate(this.catalog.doors)
    const treasures = this.instantiate(this.catalog.treasures)
    const used = new Set<string>()
    const take = (pool: Card[], templateId: string): Card => {
      const found = pool.find((c) => c.templateId === templateId && !used.has(c.id))
      if (found) {
        used.add(found.id)
        return found
      }
      const t = this.catalog.byId.get(templateId)
      if (!t) throw new Error(`Unknown template ${templateId}`)
      const extra = this.spawn(t)
      used.add(extra.id)
      return extra
    }
    if (opts.startingHands) {
      for (const [pid, hand] of Object.entries(opts.startingHands)) {
        for (const tid of hand.doors ?? []) {
          this.move(take(doors, tid), spaceId('hand', pid), pid)
        }
        for (const tid of hand.treasures ?? []) {
          this.move(take(treasures, tid), spaceId('hand', pid), pid)
        }
      }
    }
    const doorTop = (opts.doorDeckTop ?? []).map((tid) => take(doors, tid))
    const treasureTop = (opts.treasureDeckTop ?? []).map((tid) => take(treasures, tid))
    const doorRest = this.shuffle(doors.filter((c) => !used.has(c.id)))
    const treasureRest = this.shuffle(treasures.filter((c) => !used.has(c.id)))
    this.placeDeck('door_deck', [...doorTop, ...doorRest])
    this.placeDeck('treasure_deck', [...treasureTop, ...treasureRest])
  }

  private inAnyHand(card: Card): boolean {
    return card.space.startsWith('hand:')
  }

  private placeDeck(space: string, cards: Card[]): void {
    const unique: Card[] = []
    const seen = new Set<string>()
    for (const c of cards) {
      if (seen.has(c.id) || this.inAnyHand(c)) continue
      seen.add(c.id)
      unique.push(c)
    }
    this.state.spaces.set(space, unique.map((c) => c.id))
    for (const c of unique) {
      c.space = space
      c.owner = null
    }
  }

  private dealStartingHands(opts: GameOptions): void {
    if (opts.startingHands) return
    for (let i = 0; i < 4; i++) {
      for (const p of this.state.players) {
        const door = this.draw('door_deck')
        if (door) this.move(door, spaceId('hand', p.id), p.id)
        const loot = this.draw('treasure_deck')
        if (loot) this.move(loot, spaceId('hand', p.id), p.id)
      }
    }
  }

  private instantiate(templates: CardTemplate[]): Card[] {
    const out: Card[] = []
    for (const t of templates) {
      for (let i = 0; i < t.copies; i++) out.push(this.spawn(t))
    }
    return out
  }

  private spawn(template: CardTemplate): Card {
    const card: Card = {
      id: `${template.id}#${this.nextInstance++}`,
      templateId: template.id,
      name: template.name,
      type: template.type,
      space: 'limbo',
      owner: null,
      template,
    }
    this.state.cards.set(card.id, card)
    if (!this.state.spaces.has('limbo')) this.state.spaces.set('limbo', [])
    this.state.spaces.get('limbo')!.push(card.id)
    return card
  }

  private shuffle<T>(arr: T[]): T[] {
    const a = [...arr]
    for (let i = a.length - 1; i > 0; i--) {
      const j = this.rng.randomInt(0, i)
      const tmp = a[i]!
      a[i] = a[j]!
      a[j] = tmp
    }
    return a
  }
}

function option(value: ActionValue, label: string, disabled = false, reason?: string): DecisionOption {
  const opt: DecisionOption = { value, label }
  if (disabled) opt.disabled = true
  if (reason !== undefined) opt.reason = reason
  return opt
}

function isAnswer(v: unknown): v is DecisionAnswer {
  return Boolean(v && typeof v === 'object' && (v as DecisionAnswer).type === 'answer')
}

export function matchOption(options: DecisionOption[], raw: unknown): DecisionOption | undefined {
  if (raw && typeof raw === 'object' && 'op' in (raw as ActionValue)) {
    return options.find((o) => JSON.stringify(o.value) === JSON.stringify(raw))
  }
  if (typeof raw === 'number' && options[raw] && !options[raw]!.disabled) return options[raw]
  if (typeof raw === 'string') {
    const byLabel = options.find((o) => !o.disabled && o.label === raw)
    if (byLabel) return byLabel
    const asIndex = Number(raw)
    if (Number.isInteger(asIndex) && asIndex >= 1 && asIndex <= options.length) {
      const opt = options[asIndex - 1]
      if (opt && !opt.disabled) return opt
    }
  }
  return undefined
}
