/**
 * BOO-161: window system — LIFO stack, all-pass close, pass-reset, nesting.
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import '../flow/primitives.js'
import { FlowGame } from '../flow/game.js'
import { loadGameYamlText } from '../flow/load.js'
import { createEngine } from '../engine.js'
import { emptyDefinition } from '../definition.js'
import { definePrimitive, getPrimitive } from '../primitives/registry.js'
import { asString } from '../primitives/values.js'
import type { GameState } from '../types/state.js'
import {
  isWindowComplete,
  nextEligible,
  popWindow,
  pushWindow,
  recordAction,
  recordPass,
  topWindow,
} from './stack.js'

function newState(seats: string[]): GameState {
  const engine = createEngine(emptyDefinition())
  engine.startGame(seats.map((id) => ({ id, name: id })), 'w')
  return engine.getState()
}

// ---------------------------------------------------------------------------
// Pure stack
// ---------------------------------------------------------------------------

test('two seats: open a window, both pass, it closes', () => {
  const state = newState(['A', 'B'])
  const frame = pushWindow(state, { name: 'react', eligible: ['A', 'B'] })
  assert.equal(topWindow(state), frame)
  assert.equal(frame.priority, 'A')
  assert.equal(isWindowComplete(frame), false)

  recordPass(frame, 'A')
  assert.equal(frame.passCount, 1)
  assert.equal(frame.priority, 'B')
  assert.equal(isWindowComplete(frame), false)

  recordPass(frame, 'B')
  assert.equal(frame.passCount, 2)
  assert.equal(isWindowComplete(frame), true)

  popWindow(state, 'react')
  assert.equal(topWindow(state), undefined)
  assert.equal(state.openWindows.length, 0)
})

test('seat A acts after B passed: pass count resets', () => {
  const state = newState(['A', 'B'])
  const frame = pushWindow(state, { name: 'react', eligible: ['A', 'B'], priority: 'B' })

  recordPass(frame, 'B')
  assert.equal(frame.passCount, 1)
  assert.deepEqual(frame.passedPlayers, ['B'])

  recordAction(frame, 'A')
  assert.equal(frame.passCount, 0)
  assert.deepEqual(frame.passedPlayers, [])
  assert.equal(isWindowComplete(frame), false)

  // B must pass again, and so must A, before the frame closes.
  recordPass(frame, 'B')
  assert.equal(isWindowComplete(frame), false)
  recordPass(frame, 'A')
  assert.equal(isWindowComplete(frame), true)
})

test('nested windows: inner frame resolves first, then the outer one', () => {
  const state = newState(['A', 'B'])
  const outer = pushWindow(state, { name: 'outer', eligible: ['A', 'B'] })
  recordAction(outer, 'A') // A plays something that opens a nested window
  const inner = pushWindow(state, { name: 'inner', eligible: ['A', 'B'] })

  assert.equal(state.openWindows.length, 2)
  assert.equal(inner.stackIndex, 1)
  assert.equal(topWindow(state), inner)

  recordPass(inner, 'A')
  recordPass(inner, 'B')
  assert.equal(isWindowComplete(inner), true)
  assert.throws(() => popWindow(state, 'outer'), /top of stack is "inner"/)
  popWindow(state, 'inner')

  // Outer is the top again and still needs its own passes.
  assert.equal(topWindow(state), outer)
  assert.equal(isWindowComplete(outer), false)
  recordPass(outer, 'B')
  recordPass(outer, 'A')
  assert.equal(isWindowComplete(outer), true)
})

test('priority wraps; closes_when one_pass and after_n', () => {
  const state = newState(['A', 'B', 'C'])
  const f = pushWindow(state, { name: 'w', eligible: ['A', 'B', 'C'], closesWhen: 'one_pass' })
  assert.equal(nextEligible(f, 'C'), 'A')
  assert.equal(isWindowComplete(f), false)
  recordPass(f, 'A')
  assert.equal(isWindowComplete(f), true)

  const g = pushWindow(state, {
    name: 'g',
    eligible: ['A', 'B', 'C'],
    closesWhen: { type: 'after_n', n: 2 },
  })
  recordPass(g, 'A')
  assert.equal(isWindowComplete(g), false)
  recordPass(g, 'B')
  assert.equal(isWindowComplete(g), true)
})

test('a window with no eligible seats is already complete', () => {
  const state = newState(['A'])
  assert.equal(isWindowComplete(pushWindow(state, { name: 'empty', eligible: [] })), true)
})

// ---------------------------------------------------------------------------
// FlowGame integration
// ---------------------------------------------------------------------------

const played: string[] = []

function ensureNoteTag(): void {
  if (getPrimitive('note_tag')) return
  definePrimitive({
    name: 'note_tag',
    params: { tag: { type: { kind: 'string' } } },
    returns: { kind: 'string' },
    run(_ctx, args) {
      const tag = asString(args['tag'])
      played.push(tag)
      return tag
    },
  })
}

const WINDOW_YAML = `
game: Windowed
players: { min: 2, max: 2 }

windows:
  react:
    open_to: all_players
    closes_when: all_pass
  inner:
    open_to: all_players
    closes_when: all_pass

flow:
  - phase: main
    order: clockwise
    turn:
      - step: before
        do: "open_window(react)"
      - step: window_actions
        options:
          - ping:
              timing: react
              do: "note_tag(ping)"
          - escalate:
              timing: react
              do: ["note_tag(escalate)", "open_window(inner)"]
          - counter:
              timing: inner
              do: "note_tag(counter)"
          - elsewhere:
              timing: some_other_window
              do: "note_tag(elsewhere)"
      - step: finish
        do: "end_game(null)"
`

function newWindowGame() {
  ensureNoteTag()
  played.length = 0
  const { definition } = loadGameYamlText(WINDOW_YAML, 'window.yaml')
  const game = new FlowGame({
    definition,
    seed: 'w1',
    players: [
      { id: 'A', name: 'A', kind: 'bot' },
      { id: 'B', name: 'B', kind: 'bot' },
    ],
  })
  return game
}

function answer(game: FlowGame, request: { id: string; player: string }, value: string) {
  return game.submit({ type: 'answer', id: request.id, player: request.player, value })
}

function labels(request: { options?: { label: string }[] } | null | undefined): string[] {
  return (request?.options ?? []).map((o) => o.label)
}

test('windows: parsed from game.yaml', () => {
  const { definition } = loadGameYamlText(WINDOW_YAML, 'window.yaml')
  assert.deepEqual(definition.windowDefinitions.map((w) => w.id), ['react', 'inner'])
  assert.equal(definition.windowDefinitions[0]?.closesWhen, 'all_pass')
  assert.equal(definition.windowDefinitions[0]?.openTo, 'all_players')
})

test('flow: open_window asks seats in priority order; both pass -> closes and flow resumes', () => {
  const game = newWindowGame()
  let r = game.start()
  assert.equal(r.pendingDecision?.player, 'A')
  assert.equal(game.engineRef.getState().openWindows.length, 1)
  // Only actions whose timing matches the window name are offered (+ pass).
  assert.deepEqual(labels(r.pendingDecision), ['ping', 'escalate', 'pass'])

  r = answer(game, r.pendingDecision!, 'pass')
  assert.equal(r.pendingDecision?.player, 'B')
  assert.equal(r.ended, false)

  r = answer(game, r.pendingDecision!, 'pass')
  assert.equal(r.pendingDecision, null)
  assert.equal(r.ended, true)
  assert.equal(game.engineRef.getState().openWindows.length, 0)
  assert.deepEqual(played, [])
  assert.match(r.log.join('\n'), /Window react closes/)
})

test('flow: acting after the other seat passed resets the pass count', () => {
  const game = newWindowGame()
  const frame = () => game.engineRef.getState().openWindows[0]!
  let r = game.start()

  r = answer(game, r.pendingDecision!, 'ping') // A acts
  assert.equal(frame().passCount, 0)
  assert.equal(r.pendingDecision?.player, 'B')

  r = answer(game, r.pendingDecision!, 'pass') // B passes
  assert.equal(frame().passCount, 1)
  assert.equal(r.pendingDecision?.player, 'A')

  r = answer(game, r.pendingDecision!, 'ping') // A acts after B passed -> reset
  assert.equal(frame().passCount, 0)
  assert.deepEqual(frame().passedPlayers, [])
  assert.equal(r.pendingDecision?.player, 'B')
  assert.equal(r.ended, false)

  r = answer(game, r.pendingDecision!, 'pass')
  r = answer(game, r.pendingDecision!, 'pass') // A passes
  assert.equal(r.ended, true)
  assert.deepEqual(played, ['ping', 'ping'])
})

test('flow: nested window resolves before the outer one', () => {
  const game = newWindowGame()
  const stack = () => game.engineRef.getState().openWindows
  let r = game.start()

  r = answer(game, r.pendingDecision!, 'escalate') // A opens `inner` from inside `react`
  assert.deepEqual(stack().map((w) => w.windowId), ['react', 'inner'])
  assert.deepEqual(labels(r.pendingDecision), ['counter', 'pass']) // inner timing only

  r = answer(game, r.pendingDecision!, 'counter')
  r = answer(game, r.pendingDecision!, 'pass')
  r = answer(game, r.pendingDecision!, 'pass')
  // Inner closed; outer is back on top and fresh.
  assert.deepEqual(stack().map((w) => w.windowId), ['react'])
  assert.equal(stack()[0]!.passCount, 0)
  assert.deepEqual(labels(r.pendingDecision), ['ping', 'escalate', 'pass'])
  assert.equal(r.ended, false)

  const seat1 = r.pendingDecision!.player
  r = answer(game, r.pendingDecision!, 'pass')
  assert.notEqual(r.pendingDecision?.player, seat1)
  r = answer(game, r.pendingDecision!, 'pass')
  assert.equal(r.ended, true)
  assert.deepEqual(played, ['escalate', 'counter'])
})

test('flow: games that never open a window are unaffected', () => {
  const yaml = `
game: NoWindows
players: { min: 2, max: 2 }
flow:
  - phase: main
    order: clockwise
    turn:
      - step: act
        options:
          - go:
              do: "end_game(null)"
`
  const { definition } = loadGameYamlText(yaml, 'nw.yaml')
  assert.deepEqual(definition.windowDefinitions, [])
  const game = new FlowGame({
    definition,
    seed: 'nw',
    players: [
      { id: 'A', name: 'A', kind: 'bot' },
      { id: 'B', name: 'B', kind: 'bot' },
    ],
  })
  const r = game.start()
  assert.deepEqual(labels(r.pendingDecision), ['go'])
  assert.equal(game.engineRef.getState().openWindows.length, 0)
  assert.equal(answer(game, r.pendingDecision!, 'go').ended, true)
})

test('flow: open_to current_player / opponents resolve relative to the actor', () => {
  ensureNoteTag()
  const yaml = `
game: Audience
players: { min: 3, max: 3 }
windows:
  solo: { open_to: current_player, closes_when: all_pass }
  others: { open_to: opponents, closes_when: one_pass }
flow:
  - phase: main
    order: clockwise
    turn:
      - step: a
        do: "open_window(solo)"
      - step: b
        do: "open_window(others)"
      - step: c
        do: "end_game(null)"
`
  const { definition } = loadGameYamlText(yaml, 'aud.yaml')
  const game = new FlowGame({
    definition,
    seed: 'aud',
    players: [
      { id: 'A', name: 'A', kind: 'bot' },
      { id: 'B', name: 'B', kind: 'bot' },
      { id: 'C', name: 'C', kind: 'bot' },
    ],
  })
  let r = game.start()
  assert.deepEqual(game.engineRef.getState().openWindows[0]?.eligible, ['A'])
  assert.equal(r.pendingDecision?.player, 'A')
  r = answer(game, r.pendingDecision!, 'pass') // solo closes
  assert.deepEqual(game.engineRef.getState().openWindows[0]?.eligible, ['B', 'C'])
  assert.equal(r.pendingDecision?.player, 'B')
  r = answer(game, r.pendingDecision!, 'pass') // one_pass closes
  assert.equal(r.ended, true)
})

test('flow: windowActions provider supplies cards-style actions by timing', () => {
  ensureNoteTag()
  played.length = 0
  const yaml = `
game: Provided
players: { min: 2, max: 2 }
flow:
  - phase: main
    order: clockwise
    turn:
      - step: a
        do: "open_window(react)"
      - step: b
        do: "end_game(null)"
`
  const { definition } = loadGameYamlText(yaml, 'prov.yaml')
  const parse = (s: string) => loadGameYamlText(
    `game: X\nplayers: { min: 2, max: 2 }\nflow:\n  - phase: p\n    turn:\n      - step: s\n        options:\n          - x:\n              do: "${s}"\n`,
    'x.yaml',
  ).definition.flow.phases[0]!.steps[0]!.options[0]!
  const card = { ...parse('note_tag(card)'), id: 'card', timing: 'react' }
  const wrong = { ...parse('note_tag(wrong)'), id: 'wrong', timing: 'never' }
  const game = new FlowGame({
    definition,
    seed: 'p',
    players: [
      { id: 'A', name: 'A', kind: 'bot' },
      { id: 'B', name: 'B', kind: 'bot' },
    ],
    windowActions: ({ seat }) => (seat === 'A' ? [card, wrong] : []),
  })
  let r = game.start()
  assert.deepEqual(labels(r.pendingDecision), ['card', 'pass'])
  r = answer(game, r.pendingDecision!, 'card')
  assert.deepEqual(labels(r.pendingDecision), ['pass']) // B has no cards
  r = answer(game, r.pendingDecision!, 'pass')
  r = answer(game, r.pendingDecision!, 'pass')
  assert.equal(r.ended, true)
  assert.deepEqual(played, ['card'])
})
