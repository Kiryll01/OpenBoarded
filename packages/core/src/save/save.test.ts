/**
 * BOO-336: save = identity + seed + answers; load replays to the identical game.
 */

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { loadGameYamlText } from '../flow/load.js'
import type { DriveResult } from '../play/session.js'
import type { GameDefinition } from '../types/state.js'
import {
  canonicalJson,
  loadSave,
  recordGame,
  rulesFingerprint,
  SaveRefusedError,
  type GameSave,
  type RecordedGame,
} from './save.js'
import { sha256Hex } from './sha256.js'

const RULES = `
game: Signal Hunt
players: { min: 1, max: 1 }

board:
  type: graph
  nodes:
    - { id: port, name: Lotar port }
    - { id: relay, name: Relay station }
    - { id: ridge, name: Glass ridge }
  edges:
    - [port, relay]
    - [relay, ridge]
    - [ridge, port]

entities:
  hero:
    props: {}

flow:
  - phase: setup
    do:
      - "forEach(players(), p => create(hero, port, owner: p))"
  - phase: main
    order: clockwise
    turn:
      - step: act
        options:
          - travel:
              do:
                bind: dest
                from: "choose(neighbors(where(hero)), prompt: 'Travel to')"
                then:
                  - "move(first(owned_by(current_player, hero)), dest)"
                  - "log('{} travels to {}', current_player, dest)"
          - scan:
              do: "log('{} scans {}', current_player, roll('2d6'))"
`

const SEATS = [{ id: 'p1', name: 'Ilen', kind: 'human' as const }]

function definition(rules = RULES): GameDefinition {
  return loadGameYamlText(rules, 'signal.yaml').definition
}

/** Everything a player or the next step could observe, plus the RNG position (next dice roll). */
function snapshot(g: RecordedGame) {
  const engine = g.game.engineRef
  const rng = (engine as unknown as { rng: { getState(): number } }).rng.getState()
  return {
    state: canonicalJson(engine.getState()),
    pending: canonicalJson(g.current?.pendingDecision ?? null),
    view: canonicalJson(g.view('p1')),
    log: g.game.log.join('\n'),
    rng,
  }
}

/** A deterministic varied player: alternates travel and scan, picks varied destinations. */
function pick(r: DriveResult, i: number): unknown {
  const options = r.pendingDecision!.options!.filter((o) => !o.disabled)
  return options[(i * 7 + (i >> 2)) % options.length]!.value
}

test('save at several points, including mid-choice, and load to the identical game', () => {
  const game = recordGame({ definition: definition(), seed: 'hunt-1', players: SEATS, gameVersion: '0.1.0' })
  let r = game.start()
  const saves: Array<{ text: string; snap: ReturnType<typeof snapshot>; kind: string }> = []
  let midChoice = 0
  for (let i = 0; i < 60; i++) {
    // The open question is the destination after "travel": a save in the middle of a choice.
    const kind = r.pendingDecision!.kind === 'chooseOne' && r.pendingDecision!.prompt === 'Travel to' ? 'mid' : 'turn'
    if (kind === 'mid') midChoice++
    if (i % 7 === 0 || (kind === 'mid' && midChoice <= 3)) {
      saves.push({ text: JSON.stringify(game.save()), snap: snapshot(game), kind })
    }
    r = game.submit(pick(r, i))
  }
  saves.push({ text: JSON.stringify(game.save()), snap: snapshot(game), kind: 'end' })
  assert.ok(saves.some((s) => s.kind === 'mid'), 'saved while a destination was being chosen')
  assert.match(game.game.log.join('\n'), /scans \d+/)
  assert.match(game.game.log.join('\n'), /travels to/)

  const finalLog = game.game.log.join('\n')
  for (const s of saves) {
    const save = JSON.parse(s.text) as GameSave
    // A fresh definition object: the fingerprint is of the rules, not of an object.
    const loaded = loadSave(save, { definition: definition(), gameVersion: '0.1.0' })
    assert.deepEqual(snapshot(loaded), s.snap, `save after ${save.choices.length} choices (${s.kind})`)
    assert.deepEqual(loaded.save(), save, 'saving a loaded game gives the same save')

    // Continue with the same answers: the same dice and the same end.
    let lr = loaded.current!
    for (let i = save.choices.length; i < 60; i++) lr = loaded.submit(pick(lr, i))
    assert.equal(loaded.game.log.join('\n'), finalLog)
  }
})

test('a save from different rules is refused with a readable reason', () => {
  const game = recordGame({ definition: definition(), seed: 'hunt-2', players: SEATS })
  let r = game.start()
  for (let i = 0; i < 5; i++) r = game.submit(pick(r, i))
  const save = game.save()

  const refused = (s: unknown, opts: Parameters<typeof loadSave>[1], kind: string, words: RegExp) =>
    assert.throws(
      () => loadSave(s, opts),
      (e: unknown) => e instanceof SaveRefusedError && e.kind === kind && words.test(e.message),
      kind,
    )

  refused(save, { definition: definition(RULES.replace("roll('2d6')", "roll('3d6')")) }, 'rules', /different rules of "Signal Hunt"/)
  refused(save, { definition: definition(), gameVersion: '0.2.0' }, 'game-version', /version null of "Signal Hunt"; this is version 0\.2\.0/)
  refused(save, { definition: definition(RULES.replace('game: Signal Hunt', 'game: Other')) }, 'game', /belongs to the game "Signal Hunt"/)
  refused({ ...save, engine: '9.9.9' }, { definition: definition() }, 'engine', /made with engine 9\.9\.9/)
  refused({ ...save, saveVersion: 2 }, { definition: definition() }, 'save-version', /format version 2/)
  refused({ hello: 'world' }, { definition: definition() }, 'format', /not a Boardsmith save/)
  refused(save, { definition: definition(), bindings: { world: 'other' } }, 'bindings', /different starting data/)
  refused(
    { ...save, choices: [...save.choices.slice(0, 2), 'nowhere'] },
    { definition: definition() },
    'choice',
    /Answer 3 of 3 cannot be replayed/,
  )
  // The untouched save still loads.
  assert.equal(loadSave(save, { definition: definition() }).choices.length, 5)
})

test('the rules fingerprint is stable: same text, same fingerprint, unchanged by play', () => {
  const a = definition()
  const before = rulesFingerprint(a)
  assert.match(before, /^sha256:[0-9a-f]{64}$/)
  assert.equal(rulesFingerprint(definition()), before)
  const game = recordGame({ definition: a, seed: 'x', players: SEATS })
  let r = game.start()
  for (let i = 0; i < 10; i++) r = game.submit(pick(r, i))
  assert.equal(rulesFingerprint(a), before)
})

test('a refused answer is not recorded; a non-JSON answer is not accepted', () => {
  const game = recordGame({ definition: definition(), seed: 'y', players: SEATS })
  game.start()
  assert.throws(() => game.submit('nowhere'))
  assert.equal(game.choices.length, 0)
  assert.throws(() => game.submit(undefined), /not a JSON value/)
  game.submit('scan')
  assert.deepEqual(game.save().choices, ['scan'])
})

test('sha256 matches node:crypto', () => {
  assert.equal(sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  for (const text of ['', 'é', '𝄞 signal', 'x'.repeat(1000), canonicalJson(definition())]) {
    assert.equal(sha256Hex(text), createHash('sha256').update(text, 'utf8').digest('hex'))
  }
})

test('loading a save with 500 choices (timed)', (t) => {
  const game = recordGame({ definition: definition(), seed: 'long', players: SEATS })
  let r = game.start()
  for (let i = 0; i < 500; i++) r = game.submit(pick(r, i))
  const text = JSON.stringify(game.save())
  const def = definition()
  const times: number[] = []
  for (let k = 0; k < 7; k++) {
    const t0 = performance.now()
    const loaded = loadSave(JSON.parse(text), { definition: def })
    times.push(performance.now() - t0)
    assert.equal(loaded.choices.length, 500)
  }
  times.sort((a, b) => a - b)
  t.diagnostic(`load 500 choices: median ${times[3]!.toFixed(1)} ms, min ${times[0]!.toFixed(1)} ms, save ${text.length} bytes`)
  assert.ok(times[3]! < 5000)
})
