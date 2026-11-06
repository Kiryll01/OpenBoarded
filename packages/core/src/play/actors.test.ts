/**
 * Bots and storyteller brains handed to the engine: `WeightedBot`, `game.bot`,
 * host selection (`botFor`), a pack-supplied storyteller brain, and a solo game
 * (one seat plus a non-seated storyteller).
 */

import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { WeightedBot, weightedBot } from '../bot/weighted.js'
import { FlowGame } from '../flow/game.js'
import { createGameFromPack } from '../flow/from-pack.js'
import { loadGameYamlText } from '../flow/load.js'
import { definePrimitive, getPrimitive } from '../primitives/registry.js'
import type { DecisionRequest } from '../types/decisions.js'
import { botFor, hasBot, hasStoryteller, type Bot, type StorytellerBrain } from './actors.js'
import { BotController, driveSync } from './session.js'

const recorded: unknown[] = []

function ensurePrimitives(): void {
  if (!getPrimitive('ac_menu')) {
    definePrimitive({ name: 'ac_menu', params: {}, returns: { kind: 'entityList' }, run: () => ['alpha', 'beta', 'gamma'] })
  }
  if (!getPrimitive('ac_record')) {
    definePrimitive({
      name: 'ac_record',
      params: { value: { type: { kind: 'any' } } },
      returns: { kind: 'any' },
      run(_ctx, args) {
        recorded.push(args['value'])
        return args['value']
      },
    })
  }
}

const SOLO = `
game: Solo Fate
players: { min: 1, max: 1 }
storyteller:
  id: fate
  name: Fate
  flows:
    - on: turn_started
      do:
        - bind: pick
          from: "choose(ac_menu())"
          then: "ac_record(pick)"
stats:
  steps: {}
flow:
  - phase: main
    turn:
      - step: act
        options:
          go:
            bot: { weight: 1 }
            do:
              - "ac_record(go)"
              - "gain(current_player, steps, 1)"
          rest:
            bot: { weight: 5 }
            do:
              - "ac_record(rest)"
              - "gain(current_player, steps, 1)"
end:
  when: "any(players(), p => gte(getStat(p, steps), 3))"
  winner: "max_by(players(), p => getStat(p, steps))"
`

const SEAT = [{ id: 'you', name: 'You', kind: 'bot' as const }]

function solo(opts: { bot?: Bot<never>; storyteller?: StorytellerBrain; seed?: string } = {}): FlowGame {
  ensurePrimitives()
  const { definition } = loadGameYamlText(SOLO, 'solo.yaml')
  return new FlowGame({ definition, seed: opts.seed ?? 's1', players: SEAT, ...(opts as object) })
}

const request = (weights: number[]): DecisionRequest =>
  ({
    id: 'd1',
    player: 'you',
    kind: 'choose',
    prompt: 'pick',
    options: weights.map((weight, i) => ({ id: `o${i}`, label: `o${i}`, value: `v${i}`, weight })),
  }) as unknown as DecisionRequest

test('WeightedBot (best) takes the highest weight; weightedBot() is the same logic', () => {
  const bot = new WeightedBot({ mode: 'best' })
  assert.equal(bot.decide(null, request([1, 5, 2])), 'v1')
  assert.equal(weightedBot({ mode: 'best' })(null, request([1, 5, 2])), 'v1')
})

test('a subclass can add pack rules on top of the weighted default', () => {
  class Contrary extends WeightedBot {
    override decide(view: unknown, req: DecisionRequest): unknown {
      return req.kind === 'confirm' ? false : super.decide(view, req)
    }
  }
  const bot = new Contrary({ mode: 'best' })
  assert.equal(bot.decide(null, { ...request([1]), kind: 'confirm' } as DecisionRequest), false)
  assert.equal(bot.decide(null, request([1, 9])), 'v1')
})

test('game.bot is exposed and botFor prefers it over the legacy function', () => {
  const own: Bot = { decide: () => 'own' }
  const game = solo({ bot: own as Bot<never> })
  assert.equal(game.bot, own)
  assert.ok(hasBot(game))
  assert.equal(botFor(game, () => 'legacy').decide(null, request([1])), 'own')

  const bare = solo()
  assert.ok(!hasBot(bare))
  assert.equal(botFor(bare, () => 'legacy').decide(null, request([1])), 'legacy')
  assert.equal(botFor(bare, undefined, 'x').decide(null, request([1, 2])) !== undefined, true)
})

test('BotController accepts a bot object and follows its richView', () => {
  const rich = new BotController({ decide: () => 1, richView: true })
  assert.equal(rich.richView, true)
  assert.equal(new BotController(() => 1).richView, false)
})

test('solo game: one seat plus a storyteller; the brain replaces the YAML policy', () => {
  recorded.length = 0
  const seen: string[] = []
  const brain: StorytellerBrain = {
    decide(state, req) {
      assert.ok(state.spaces, 'the brain sees the full engine state')
      seen.push(req.player)
      return 'gamma'
    },
  }
  const game = solo({ storyteller: brain })
  assert.deepEqual(game.storytellerInfo, { id: 'fate', name: 'Fate' })
  assert.ok(hasStoryteller(game))

  const bot = new WeightedBot({ mode: 'best' })
  const result = driveSync(game, { you: new BotController(bot) }, { maxDecisions: 50 })
  assert.equal(result.ended, true)
  assert.ok(seen.length >= 1 && seen.every((p) => p === 'fate'), 'only the storyteller was asked')
  const picks = recorded.filter((v) => ['alpha', 'beta', 'gamma'].includes(String(v)))
  assert.ok(picks.length >= 1 && picks.every((v) => v === 'gamma'), 'the brain, not the policy, answered')
  assert.ok(recorded.includes('rest') && !recorded.includes('go'), 'the seat bot took the heavier option')
  assert.deepEqual(game.state.players.map((p) => p.id), ['you'], 'the storyteller is never seated')
})

test('without a brain the YAML policy still answers (unchanged default)', () => {
  recorded.length = 0
  const game = solo()
  driveSync(game, { you: new BotController(new WeightedBot({ mode: 'best' })) }, { maxDecisions: 50 })
  const picks = recorded.filter((v) => ['alpha', 'beta', 'gamma'].includes(String(v)))
  assert.ok(picks.length >= 1)
})

test('createGameFromPack loads game.yaml from a folder and passes bot and storyteller through', () => {
  ensurePrimitives()
  const dir = mkdtempSync(path.join(tmpdir(), 'pack-'))
  writeFileSync(path.join(dir, 'game.yaml'), SOLO)
  const own: Bot = { decide: () => 'own' }
  const game = createGameFromPack({
    gameDir: dir,
    seed: 'p1',
    players: [...SEAT, { id: 'extra', name: 'Extra', kind: 'bot' }],
    bot: own as Bot<never>,
  })
  assert.equal(game.players.length, 1, 'trimmed to definition.players.max')
  assert.equal(game.bot, own)
})
