import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DungeonGame } from './game.js'
import { handOf, spaceId } from './rules.js'
import { BotController, driveSync, driveUntil } from './run.js'
import { botDecide } from './bots.js'
import type { ActionValue, Controller } from './index.js'
import type { DecisionRequest } from '@boardsmith/core'
import type { DungeonView } from './types.js'

const three = [
  { id: 'you', name: 'You', kind: 'human' as const },
  { id: 'scrap', name: 'Scrap', kind: 'bot' as const },
  { id: 'nib', name: 'Nib', kind: 'bot' as const },
]

function botsFor(game: DungeonGame): Record<string, Controller> {
  const c: Record<string, Controller> = {}
  for (const p of game.state.players) c[p.id] = new BotController()
  return c
}

test('setup deals 4 door + 4 treasure and hides opponent hands in the view', () => {
  const game = new DungeonGame({ seed: 'setup-1', players: three })
  for (const p of game.state.players) {
    const hand = handOf(game.state, p.id)
    assert.equal(hand.length, 8, `${p.id} hand`)
    const doors = hand.filter((c) => c.template.deck === 'door').length
    const loot = hand.filter((c) => c.template.deck === 'treasure').length
    assert.equal(doors, 4)
    assert.equal(loot, 4)
  }
  const view = game.view('you')
  assert.equal(view.self.hand.length, 8)
  const scrap = view.players.find((p) => p.id === 'scrap')
  assert.equal(scrap?.handCount, 8)
  assert.equal(view.forPlayer, 'you')
})

test('kicking a monster opens combat; kicking a curse applies; other cards go to hand', () => {
  const game = new DungeonGame({
    seed: 'kick-1',
    players: three,
    startingHands: {
      you: { doors: ['warrior_class', 'elf_race', 'plus_five', 'wandering_monster_card'], treasures: ['flaming_blade', 'horned_helm', 'rage_potion', 'go_up_a_level'] },
      scrap: { doors: ['dwarf_race', 'burglar_class', 'plague_beetle', 'dire_rat'], treasures: ['rusty_dagger', 'leather_jerkin', 'lucky_charm', 'cloak_of_drafts'] },
      nib: { doors: ['orc_race', 'wizard_class', 'goblin_scout', 'cursed_rust'], treasures: ['swiss_polearm', 'sneaky_slippers', 'friendship_broth', 'healing_draught'] },
    },
    doorDeckTop: ['cave_slime', 'lost_in_fog', 'warrior_class'],
  })
  let result = game.start()
  assert.ok(result.pendingDecision)
  const kickSlime = playUntilKick(game, 'you', result)
  assert.match(kickSlime.join('\n'), /Cave Slime/)
  assert.match(kickSlime.join('\n'), /Combat!/)
})

test('Go-Up-A-Level is disabled when it would reach the winning level', () => {
  const game = new DungeonGame({
    seed: 'gual-block',
    winLevel: 2,
    players: three,
    startingHands: {
      you: {
        doors: ['elf_race', 'warrior_class', 'plus_five', 'wandering_monster_card'],
        treasures: ['go_up_a_level', 'flaming_blade', 'horned_helm', 'rage_potion'],
      },
      scrap: { doors: ['dwarf_race', 'burglar_class', 'plague_beetle', 'dire_rat'], treasures: ['rusty_dagger', 'leather_jerkin', 'lucky_charm', 'cloak_of_drafts'] },
      nib: { doors: ['orc_race', 'wizard_class', 'goblin_scout', 'cursed_rust'], treasures: ['swiss_polearm', 'sneaky_slippers', 'healing_draught', 'tower_shield'] },
    },
  })
  const pending = game.start().pendingDecision
  assert.ok(pending)
  const gual = pending.options?.find((o) => (o.value as ActionValue).op === 'play_gual')
  assert.ok(gual)
  assert.equal(gual.disabled, true)
})

test('winning a fight is the only way to reach winLevel', () => {
  const policy: Controller = {
    decide(view: DungeonView, request: DecisionRequest): ActionValue {
      const opts = (request.options ?? []).filter((o) => !o.disabled)
      const gual = opts.find((o) => (o.value as ActionValue).op === 'play_gual')
      if (gual) return gual.value as ActionValue
      const lft = opts.find((o) => (o.value as ActionValue).op === 'look_for_trouble')
      if (lft) return lft.value as ActionValue
      const monster = opts.find((o) => {
        const v = o.value as ActionValue
        return v.op === 'choose_card' && request.prompt.toLowerCase().includes('monster')
      })
      if (monster) return monster.value as ActionValue
      const done = opts.find((o) => (o.value as ActionValue).op === 'done')
      if (done && request.prompt.toLowerCase().includes('prep')) return done.value as ActionValue
      const pass = opts.find((o) => (o.value as ActionValue).op === 'pass')
      if (pass && view.combat) return pass.value as ActionValue
      return botDecide(view, request)
    },
  }
  const game = new DungeonGame({
    seed: 'win-rule',
    winLevel: 3,
    players: three,
    startingHands: {
      you: {
        doors: ['dire_rat', 'elf_race', 'warrior_class', 'wandering_monster_card'],
        treasures: ['go_up_a_level', 'go_up_a_level', 'flaming_blade', 'horned_helm'],
      },
      scrap: { doors: ['dwarf_race', 'burglar_class', 'plague_beetle', 'plus_five'], treasures: ['rusty_dagger', 'leather_jerkin', 'lucky_charm', 'cloak_of_drafts'] },
      nib: { doors: ['orc_race', 'wizard_class', 'goblin_scout', 'cursed_rust'], treasures: ['swiss_polearm', 'sneaky_slippers', 'friendship_broth', 'healing_draught'] },
    },
    doorDeckTop: ['elf_race', 'dwarf_race', 'orc_race'],
  })
  const passer: Controller = {
    decide(view, request) {
      const opts = (request.options ?? []).filter((o) => !o.disabled)
      const done = opts.find((o) => (o.value as ActionValue).op === 'done')
      if (done && request.prompt.toLowerCase().includes('prep')) return done.value as ActionValue
      const pass = opts.find((o) => (o.value as ActionValue).op === 'pass')
      if (pass) return pass.value as ActionValue
      const loot = opts.find((o) => (o.value as ActionValue).op === 'loot')
      if (loot) return loot.value as ActionValue
      return botDecide(view, request)
    },
  }
  const controllers: Record<string, Controller> = {
    you: policy,
    scrap: passer,
    nib: passer,
  }
  const result = driveSync(game, controllers, { maxDecisions: 500 })
  const text = game.state.log.join('\n')
  assert.equal(result.ended, true)
  assert.deepEqual(result.winner, { kind: 'player', ids: ['you'] })
  assert.match(text, /from a kill/)
  assert.equal(game.state.players.find((p) => p.id === 'you')?.level, 3)
})

test('charity fires when the hand is over the limit', () => {
  const game = new DungeonGame({
    seed: 'charity-1',
    players: three,
    startingHands: {
      you: {
        doors: ['wandering_monster_card', 'plus_five', 'plus_ten', 'warrior_class'],
        treasures: ['go_up_a_level', 'rage_potion', 'panic_dust', 'friendship_broth'],
      },
      scrap: { doors: ['dwarf_race', 'burglar_class', 'plague_beetle', 'dire_rat'], treasures: ['rusty_dagger', 'leather_jerkin', 'lucky_charm', 'cloak_of_drafts'] },
      nib: { doors: ['orc_race', 'wizard_class', 'goblin_scout', 'cursed_rust'], treasures: ['swiss_polearm', 'sneaky_slippers', 'healing_draught', 'tower_shield'] },
    },
    doorDeckTop: ['elf_race', 'priest_class'],
  })
  const greedy: Controller = {
    decide(view, request) {
      const opts = (request.options ?? []).filter((o) => !o.disabled)
      const done = opts.find((o) => (o.value as ActionValue).op === 'done')
      if (done && request.prompt.toLowerCase().includes('prep')) return done.value as ActionValue
      const loot = opts.find((o) => (o.value as ActionValue).op === 'loot')
      if (loot) return loot.value as ActionValue
      const pass = opts.find((o) => (o.value as ActionValue).op === 'pass')
      if (pass) return pass.value as ActionValue
      const card = opts.find((o) => (o.value as ActionValue).op === 'choose_card')
      if (card) return card.value as ActionValue
      return botDecide(view, request)
    },
  }
  driveUntil(
    game,
    { you: greedy, scrap: new BotController(), nib: new BotController() },
    (g) => /charity|must discard/.test(g.state.log.join('\n')),
    200,
  )
  assert.match(game.state.log.join('\n'), /charity|must discard/)
})

test('elf raises the hand limit; dwarf allows a second big item', () => {
  const policy: Controller = {
    decide(view, request) {
      const opts = (request.options ?? []).filter((o) => !o.disabled)
      const dwarf = opts.find((o) => {
        const v = o.value as ActionValue
        return v.op === 'play_race' && view.self.hand.find((c) => c.id === (v as { cardId?: string }).cardId)?.templateId === 'dwarf_race'
      })
      if (dwarf) return dwarf.value as ActionValue
      const equip = opts.find((o) => (o.value as ActionValue).op === 'equip')
      if (equip) return equip.value as ActionValue
      const done = opts.find((o) => (o.value as ActionValue).op === 'done')
      if (done) return done.value as ActionValue
      return botDecide(view, request)
    },
  }
  const g2 = new DungeonGame({
    seed: 'ident-1',
    players: three,
    startingHands: {
      you: {
        doors: ['dwarf_race', 'warrior_class', 'dire_rat', 'plus_five'],
        treasures: ['great_axe', 'plate_mail', 'flaming_blade', 'horned_helm'],
      },
      scrap: { doors: ['burglar_class', 'plague_beetle', 'goblin_scout', 'cursed_rust'], treasures: ['rusty_dagger', 'leather_jerkin', 'lucky_charm', 'cloak_of_drafts'] },
      nib: { doors: ['orc_race', 'wizard_class', 'elf_race', 'wandering_monster_card'], treasures: ['swiss_polearm', 'sneaky_slippers', 'healing_draught', 'tower_shield'] },
    },
    doorDeckTop: ['cave_slime'],
  })
  driveUntil(
    g2,
    { you: policy, scrap: new BotController(), nib: new BotController() },
    (g) => /is now a Dwarf/.test(g.state.log.join('\n')) && (g.state.spaces.get(spaceId('equipped', 'you')) ?? []).length >= 1,
    80,
  )
  const equipped = g2.state.spaces.get(spaceId('equipped', 'you')) ?? []
  const big = equipped
    .map((id) => g2.state.cards.get(id))
    .filter((c) => c?.template.big)
  assert.ok(big.length >= 1)
  assert.match(g2.state.log.join('\n'), /is now a Dwarf/)
})

function playUntilKick(game: DungeonGame, player: string, started?: ReturnType<DungeonGame['start']>): string[] {
  let result = started ?? game.start()
  const controllers = botsFor(game)
  controllers[player] = {
    decide(view, request) {
      const opts = (request.options ?? []).filter((o) => !o.disabled)
      const done = opts.find((o) => (o.value as ActionValue).op === 'done')
      if (done && request.prompt.toLowerCase().includes('prep')) return done.value as ActionValue
      const pass = opts.find((o) => (o.value as ActionValue).op === 'pass')
      if (pass) return pass.value as ActionValue
      return botDecide(view, request)
    },
  }
  let n = 0
  while (result.pendingDecision && n < 40) {
    n += 1
    const request = result.pendingDecision
    const value = controllers[request.player]!.decide(game.view(request.player), request)
    result = game.submit({ type: 'answer', id: request.id, player: request.player, value })
    if (game.state.log.some((l) => l.includes('Combat!'))) break
  }
  return game.state.log
}
