/**
 * BOO-157: player seating / elimination.
 *
 * Covers:
 *   - eliminated player is skipped in turn order
 *   - lastAlive returns sole remaining active player id
 *   - eliminated player's state (entities / stats) is still queryable
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FlowGame } from '../flow/game.js'
import { loadFlowGameYamlText } from '../flow/index.js'
import { driveSync } from './session.js'
import { getPrimitive, definePrimitive } from '../primitives/registry.js'
import { lastAlive } from './seating.js'

// ---------------------------------------------------------------------------
// Shared test primitive registry (idempotent)
// ---------------------------------------------------------------------------

/** Sequence of (actor, turn) pairs recorded by the test game. */
const seq: string[] = []
/** How many total turns before the test game ends itself. */
let maxTurns = 999
/** On which actor + visit index to eliminate bob (1-indexed visit of that actor). */
let eliminateBobOnActorVisit: { actor: string; visit: number } | null = null
const actorVisits: Record<string, number> = {}
let eliminateAliceOnFirstVisit = false

function resetSeq(max: number, onVisit: { actor: string; visit: number } | null = null): void {
  seq.length = 0
  maxTurns = max
  eliminateBobOnActorVisit = onVisit
  for (const k of Object.keys(actorVisits)) delete actorVisits[k]
}

function ensurePrimitives(): void {
  if (getPrimitive('seating_record')) return
  definePrimitive({
    name: 'seating_record',
    params: {},
    returns: { kind: 'any' },
    run(ctx) {
      actorVisits[ctx.actor] = (actorVisits[ctx.actor] ?? 0) + 1
      seq.push(ctx.actor)
      const cfg = eliminateBobOnActorVisit
      if (cfg && ctx.actor === cfg.actor && actorVisits[ctx.actor] === cfg.visit) {
        const bob = ctx.state.players.find((p) => p.id === 'bob')
        if (bob && bob.status !== 'eliminated') {
          ctx.emit({ type: 'player_eliminated', payload: { player: 'bob' } })
        }
      }
      if (eliminateAliceOnFirstVisit && ctx.actor === 'alice' && actorVisits['alice'] === 1) {
        ctx.emit({ type: 'player_eliminated', payload: { player: 'alice' } })
      }
      if (seq.length >= maxTurns) {
        ctx.emit({ type: 'game_ended', payload: { winner: null } })
      }
      return null
    },
  })
}

const SEATING_YAML = `
game: Seating Test
players: { min: 3, max: 3 }
flow:
  - phase: main
    order: clockwise
    turn:
      - step: act
        do: "seating_record()"
`

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

test('normal rotation visits all three players in order', () => {
  ensurePrimitives()
  resetSeq(6)

  const { definition } = loadFlowGameYamlText(SEATING_YAML, 'seating.yaml')
  const game = new FlowGame({
    definition,
    seed: 'seat-1',
    players: [
      { id: 'alice', name: 'Alice', kind: 'bot' },
      { id: 'bob', name: 'Bob', kind: 'bot' },
      { id: 'charlie', name: 'Charlie', kind: 'bot' },
    ],
  })
  driveSync(game, {})

  assert.deepEqual(seq, ['alice', 'bob', 'charlie', 'alice', 'bob', 'charlie'])
})

test('eliminated player is skipped in turn order', () => {
  ensurePrimitives()
  // Eliminate bob on alice's 2nd visit (turn 4 in a 3-player game)
  resetSeq(7, { actor: 'alice', visit: 2 })

  const { definition } = loadFlowGameYamlText(SEATING_YAML, 'seating.yaml')
  const game = new FlowGame({
    definition,
    seed: 'seat-2',
    players: [
      { id: 'alice', name: 'Alice', kind: 'bot' },
      { id: 'bob', name: 'Bob', kind: 'bot' },
      { id: 'charlie', name: 'Charlie', kind: 'bot' },
    ],
  })
  driveSync(game, {})

  // turns 1-3: alice, bob, charlie (normal)
  // turn 4: alice (eliminates bob here)
  // turns 5-7: charlie, alice, charlie (bob skipped)
  assert.deepEqual(seq, ['alice', 'bob', 'charlie', 'alice', 'charlie', 'alice', 'charlie'])
})

test('lastAlive returns null when multiple active players remain', () => {
  ensurePrimitives()
  resetSeq(1)

  const { definition } = loadFlowGameYamlText(SEATING_YAML, 'seating.yaml')
  const game = new FlowGame({
    definition,
    seed: 'seat-3',
    players: [
      { id: 'alice', name: 'Alice', kind: 'bot' },
      { id: 'bob', name: 'Bob', kind: 'bot' },
      { id: 'charlie', name: 'Charlie', kind: 'bot' },
    ],
  })
  driveSync(game, {})

  assert.equal(lastAlive(game.engineRef.getState()), null)
})

test('lastAlive returns the sole survivor after two eliminations', () => {
  ensurePrimitives()
  resetSeq(1)

  const { definition } = loadFlowGameYamlText(SEATING_YAML, 'seating.yaml')
  const game = new FlowGame({
    definition,
    seed: 'seat-4',
    players: [
      { id: 'alice', name: 'Alice', kind: 'bot' },
      { id: 'bob', name: 'Bob', kind: 'bot' },
      { id: 'charlie', name: 'Charlie', kind: 'bot' },
    ],
  })
  game.start()
  game.engineRef.runEffect('eliminate("alice")', 'bob')
  game.engineRef.runEffect('eliminate("charlie")', 'bob')

  assert.equal(lastAlive(game.engineRef.getState()), 'bob')
})

test('eliminated player record persists in state for scoring purposes', () => {
  ensurePrimitives()
  resetSeq(1)

  const { definition } = loadFlowGameYamlText(SEATING_YAML, 'seating.yaml')
  const game = new FlowGame({
    definition,
    seed: 'seat-5',
    players: [
      { id: 'alice', name: 'Alice', kind: 'bot' },
      { id: 'bob', name: 'Bob', kind: 'bot' },
      { id: 'charlie', name: 'Charlie', kind: 'bot' },
    ],
  })
  game.start()
  game.engineRef.runEffect('eliminate("bob")', 'alice')

  const state = game.engineRef.getState()
  // Bob is still in state.players (not removed)
  assert.equal(state.players.length, 3)
  const bob = state.players.find((p) => p.id === 'bob')
  assert.equal(bob?.status, 'eliminated')
  assert.equal(bob?.id, 'bob')
  // Modifiers on bob's entities are still in state
  const aliceAndCharlie = state.players.filter((p) => p.status === 'active')
  assert.equal(aliceAndCharlie.length, 2)
})

test('eliminate primitive is idempotent', () => {
  ensurePrimitives()
  resetSeq(1)

  const { definition } = loadFlowGameYamlText(SEATING_YAML, 'seating.yaml')
  const game = new FlowGame({
    definition,
    seed: 'seat-6',
    players: [
      { id: 'alice', name: 'Alice', kind: 'bot' },
      { id: 'bob', name: 'Bob', kind: 'bot' },
      { id: 'charlie', name: 'Charlie', kind: 'bot' },
    ],
  })
  game.start()
  game.engineRef.runEffect('eliminate("bob")', 'alice')
  game.engineRef.runEffect('eliminate("bob")', 'alice')

  const state = game.engineRef.getState()
  const bob = state.players.find((p) => p.id === 'bob')
  assert.equal(bob?.status, 'eliminated')
  // Only one player_eliminated event should be in the log
  const elimEvents = state.log.filter((e) => e.type === 'player_eliminated')
  assert.equal(elimEvents.length, 1)
})

test('turn passes to the real successor when the acting seat eliminates itself', () => {
  ensurePrimitives()
  const yaml = `
game: Self Out
players: { min: 3, max: 3 }
flow:
  - phase: main
    order: clockwise
    turn:
      - step: act
        do: "seating_record()"
`
  // alice (first seat) is eliminated during her own turn: bob must be next, not charlie.
  resetSeq(3)
  const { definition } = loadFlowGameYamlText(yaml, 'self-out.yaml')
  const game = new FlowGame({
    definition,
    seed: 'seat-7',
    players: [
      { id: 'alice', name: 'Alice', kind: 'bot' },
      { id: 'bob', name: 'Bob', kind: 'bot' },
      { id: 'charlie', name: 'Charlie', kind: 'bot' },
    ],
  })
  // Start paused? seating_record ends the game at maxTurns; eliminate alice on her first visit.
  eliminateAliceOnFirstVisit = true
  driveSync(game, {})
  eliminateAliceOnFirstVisit = false
  assert.deepEqual(seq, ['alice', 'bob', 'charlie'])
})
