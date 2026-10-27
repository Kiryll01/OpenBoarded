import type { DecisionRequest } from '@boardsmith/core'
import { botDecide } from './bots.js'
import { DungeonGame } from './game.js'
import { driveSync, type Controller } from './run.js'
import type { ActionValue, DungeonView, GameOptions } from './types.js'

/** Human-like policy that exercises identities, gear, combat, LFT, loot, curses. */
export function beatPolicy(): Controller {
  return {
    decide(view: DungeonView, request: DecisionRequest): ActionValue {
      const opts = (request.options ?? []).filter((o) => !o.disabled)
      const val = (o: (typeof opts)[0]): ActionValue => o.value as ActionValue
      const find = (pred: (a: ActionValue) => boolean) => opts.find((o) => pred(val(o)))

      const race = find((a) => a.op === 'play_race')
      if (race) return val(race)
      const cls = find((a) => a.op === 'play_class')
      if (cls) return val(cls)
      const equip = find((a) => a.op === 'equip')
      if (equip && request.prompt.toLowerCase().includes('prep')) return val(equip)
      const curse = find((a) => a.op === 'play_curse')
      if (curse && request.prompt.toLowerCase().includes('prep') && view.round === 1) return val(curse)
      const gual = find((a) => a.op === 'play_gual')
      if (gual && view.self.level < view.players.reduce((m, p) => Math.max(m, p.level), 1)) return val(gual)

      const done = find((a) => a.op === 'done')
      if (done && request.prompt.toLowerCase().includes('prep')) return val(done)

      const lft = find((a) => a.op === 'look_for_trouble')
      if (lft) return val(lft)
      const loot = find((a) => a.op === 'loot')
      if (loot) return val(loot)

      if (view.combat?.winning) {
        const pass = find((a) => a.op === 'pass')
        if (pass) return val(pass)
      }
      if (view.combat && !view.combat.winning) {
        const potion = find((a) => a.op === 'play_oneshot')
        if (potion) return val(potion)
        const help = find((a) => a.op === 'ask_help')
        if (help) return val(help)
        const side = find((a) => a.op === 'choose_side' && a.side === 'heroes')
        if (side) return val(side)
      }

      return botDecide(view, request)
    },
  }
}

export function scriptedGame(overrides: Partial<GameOptions> = {}): DungeonGame {
  return new DungeonGame({
    seed: 'beats-1',
    winLevel: 3,
    players: [
      { id: 'you', name: 'You', kind: 'human' },
      { id: 'scrap', name: 'Scrap', kind: 'bot' },
      { id: 'nib', name: 'Nib', kind: 'bot' },
    ],
    startingHands: {
      you: {
        doors: ['warrior_class', 'elf_race', 'dire_rat', 'cursed_rust'],
        treasures: ['flaming_blade', 'horned_helm', 'rage_potion', 'go_up_a_level'],
      },
      scrap: {
        doors: ['burglar_class', 'dwarf_race', 'wandering_monster_card', 'plus_five'],
        treasures: ['rusty_dagger', 'leather_jerkin', 'panic_dust', 'lucky_charm'],
      },
      nib: {
        doors: ['wizard_class', 'orc_race', 'cursed_rust', 'plus_ten'],
        treasures: ['swiss_polearm', 'cloak_of_drafts', 'friendship_broth', 'healing_draught'],
      },
    },
    doorDeckTop: [
      'lost_in_fog',
      'priest_class',
      'halfling_race',
      'wandering_monster_card',
      'pink_slip',
      'cave_slime',
      'chicken_curse',
      'elf_race',
      'warrior_class',
      'dwarf_race',
    ],
    treasureDeckTop: [
      'rusty_dagger',
      'horned_helm',
      'rage_potion',
      'go_up_a_level',
      'tower_shield',
    ],
    ...overrides,
  })
}

/** Bots that do not interfere in someone else's combat, so a scripted fighter can resolve fights. */
export function friendlyBot(): Controller {
  return {
    decide(view, request) {
      const opts = (request.options ?? []).filter((o) => !o.disabled)
      const pass = opts.find((o) => (o.value as ActionValue).op === 'pass')
      if (view.combat && view.combat.fighterId !== view.forPlayer && view.combat.helperId !== view.forPlayer && pass) {
        return pass.value as ActionValue
      }
      return botDecide(view, request)
    },
  }
}

export function runScriptedBeats(): { game: DungeonGame; log: string[] } {
  const game = scriptedGame()
  const controllers: Record<string, Controller> = {
    you: beatPolicy(),
    scrap: friendlyBot(),
    nib: friendlyBot(),
  }
  driveSync(game, controllers, { maxDecisions: 2000 })
  return { game, log: game.state.log }
}

export const BEAT_PATTERNS: Record<string, RegExp> = {
  setup: /Dealt 4 door/,
  turn: /── (Your|You's|.+'s) turn/,
  identity: /is now a (Elf|Warrior)/,
  equip: /equips (Flaming Blade|Horned Helm)/,
  kick: /kicks open the door/,
  combat: /Combat!/,
  resolve: /defeats|escapes|Bad stuff|is caught/,
  afterDoor: /looks for trouble|loots the room|tucks a door card/,
  win: /wins the dungeon/,
}

export function missingBeats(log: string[]): string[] {
  const text = log.join('\n')
  return Object.entries(BEAT_PATTERNS)
    .filter(([, re]) => !re.test(text))
    .map(([name]) => name)
}
