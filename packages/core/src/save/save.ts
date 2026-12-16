/**
 * Save and load a FlowGame (BOO-336).
 *
 * A save is the game's identity (engine version, game id and version, a
 * fingerprint of the rules and of the starting bindings), the seed, the seats
 * and the list of answers in the order they were given. Loading starts a fresh
 * game from the same rules and seed and replays the answers (the engine is
 * deterministic: DECISIONS.md D7), so state, open question and the RNG
 * position come out identical. Nothing else is stored, so a save cannot
 * disagree with the rules. Format: docs/EMBEDDING.md.
 *
 * Browser-safe: no Node imports.
 */

import { FlowGame, type FlowGameOptions } from '../flow/game.js'
import type { BotView } from '../bot/view.js'
import type { Seat } from '../play/generator.js'
import type { DriveResult, Playable } from '../play/session.js'
import type { DecisionAnswer } from '../types/decisions.js'
import type { GameDefinition, PlayerView } from '../types/state.js'
import { ENGINE_VERSION } from '../version.js'
import { sha256Hex } from './sha256.js'

export const SAVE_FORMAT = 'boardsmith.save'
export const SAVE_VERSION = 1

export interface GameSave {
  format: typeof SAVE_FORMAT
  saveVersion: typeof SAVE_VERSION
  /** `ENGINE_VERSION` of the engine that made the save. */
  engine: string
  /** `definition.id` and the host's own version of the game content (null when not given). */
  game: { id: string; version: string | null }
  /** `sha256:<hex>` of the rules (see `rulesFingerprint`). */
  rules: string
  /** `sha256:<hex>` of the starting bindings, or null when the game had none. */
  bindings: string | null
  seed: string
  players: Seat[]
  /** Every answer, in order: the value given to `submit` (JSON). */
  choices: unknown[]
}

export type SaveRefusalKind =
  | 'format'
  | 'save-version'
  | 'engine'
  | 'game'
  | 'game-version'
  | 'rules'
  | 'bindings'
  | 'choice'

/** A save that cannot be loaded into these rules; `message` says why in plain words. */
export class SaveRefusedError extends Error {
  readonly kind: SaveRefusalKind
  constructor(kind: SaveRefusalKind, message: string) {
    super(message)
    this.name = 'SaveRefusedError'
    this.kind = kind
  }
}

export interface RecordGameOptions extends FlowGameOptions {
  /** The host's version of the game content, stored in the save and checked on load. */
  gameVersion?: string
}

export type LoadSaveOptions = Omit<RecordGameOptions, 'seed' | 'players'>

/**
 * A FlowGame that records every answer. Use it wherever a FlowGame is used
 * (it is `Playable`, so `drive()` works); `save()` returns the save.
 */
export class RecordedGame implements Playable<PlayerView> {
  readonly game: FlowGame
  private readonly answers: unknown[] = []
  private readonly identity: Omit<GameSave, 'choices'>
  private last: DriveResult | null = null

  constructor(opts: RecordGameOptions) {
    const { gameVersion, ...flow } = opts
    this.game = new FlowGame(flow)
    this.identity = {
      format: SAVE_FORMAT,
      saveVersion: SAVE_VERSION,
      engine: ENGINE_VERSION,
      game: { id: opts.definition.id, version: gameVersion ?? null },
      rules: rulesFingerprint(opts.definition),
      bindings: bindingsFingerprint(opts.bindings),
      seed: opts.seed,
      players: opts.players.map((p) => ({ id: p.id, name: p.name, kind: p.kind })),
    }
  }

  /** The result of the last `start` or `submit` (null before `start`). */
  get current(): DriveResult | null {
    return this.last
  }

  /** Answers given so far, in order. */
  get choices(): readonly unknown[] {
    return this.answers
  }

  start(): DriveResult {
    this.answers.length = 0
    this.last = this.game.start()
    return this.last
  }

  submit(answer: DecisionAnswer | unknown): DriveResult {
    const value = isAnswer(answer) ? answer.value : answer
    const stored = jsonCopy(value, this.answers.length)
    this.last = this.game.submit(answer)
    // Only an accepted answer is recorded; a refused one throws above.
    this.answers.push(stored)
    return this.last
  }

  view(playerId: string): PlayerView {
    return this.game.view(playerId)
  }

  botView(playerId: string): BotView {
    return this.game.botView(playerId)
  }

  /** The save of the game as it stands: plain JSON, safe to `JSON.stringify`. */
  save(): GameSave {
    return {
      ...this.identity,
      game: { ...this.identity.game },
      players: this.identity.players.map((p) => ({ ...p })),
      choices: this.answers.map((c) => structuredCloneJson(c)),
    }
  }
}

/** Start a game that records its answers. Call `start()` on it as on a FlowGame. */
export function recordGame(opts: RecordGameOptions): RecordedGame {
  return new RecordedGame(opts)
}

/**
 * Check that `save` belongs to these rules; throws `SaveRefusedError` with a
 * readable message when it does not. `save` may be untrusted JSON.
 */
export function checkSave(save: unknown, opts: LoadSaveOptions): GameSave {
  const s = save as Partial<GameSave> | null
  if (!s || typeof s !== 'object' || s.format !== SAVE_FORMAT) {
    throw new SaveRefusedError('format', 'This is not a Boardsmith save.')
  }
  if (s.saveVersion !== SAVE_VERSION) {
    throw new SaveRefusedError(
      'save-version',
      `The save has format version ${String(s.saveVersion)}; this engine reads version ${SAVE_VERSION}.`,
    )
  }
  if (
    typeof s.seed !== 'string' ||
    !Array.isArray(s.choices) ||
    !Array.isArray(s.players) ||
    !s.game ||
    typeof s.rules !== 'string'
  ) {
    throw new SaveRefusedError('format', 'The save is damaged: seed, players, choices or rules are missing.')
  }
  if (s.engine !== ENGINE_VERSION) {
    throw new SaveRefusedError(
      'engine',
      `The save was made with engine ${String(s.engine)}; this is engine ${ENGINE_VERSION}.`,
    )
  }
  if (s.game.id !== opts.definition.id) {
    throw new SaveRefusedError(
      'game',
      `The save belongs to the game "${String(s.game.id)}", not "${opts.definition.id}".`,
    )
  }
  const version = opts.gameVersion ?? null
  if ((s.game.version ?? null) !== version) {
    throw new SaveRefusedError(
      'game-version',
      `The save was made with version ${String(s.game.version)} of "${opts.definition.id}"; this is version ${String(version)}.`,
    )
  }
  if (s.rules !== rulesFingerprint(opts.definition)) {
    throw new SaveRefusedError(
      'rules',
      `The save was made with different rules of "${opts.definition.id}" (the rules fingerprint differs), so it cannot be replayed.`,
    )
  }
  if ((s.bindings ?? null) !== bindingsFingerprint(opts.bindings)) {
    throw new SaveRefusedError(
      'bindings',
      'The save was made with different starting data (bindings) than this game is given.',
    )
  }
  return s as GameSave
}

/**
 * Load a save: check it, start a fresh game from the same rules and seed, and
 * replay every answer. The returned game continues recording, so it can be
 * saved again. A replayed answer that is no longer offered refuses the load.
 */
export function loadSave(save: unknown, opts: LoadSaveOptions): RecordedGame {
  const s = checkSave(save, opts)
  const game = new RecordedGame({ ...opts, seed: s.seed, players: s.players })
  let result = game.start()
  s.choices.forEach((choice, i) => {
    if (!result.pendingDecision) {
      throw new SaveRefusedError(
        'choice',
        `Answer ${i + 1} of ${s.choices.length} cannot be replayed: the game has no open question at that point.`,
      )
    }
    try {
      result = game.submit(choice)
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err)
      throw new SaveRefusedError(
        'choice',
        `Answer ${i + 1} of ${s.choices.length} cannot be replayed: ${why}`,
      )
    }
  })
  return game
}

/**
 * `sha256:<hex>` of the rules: a canonical JSON of the GameDefinition (object
 * keys sorted, Maps and Sets as sorted entries, functions by name). Equal
 * rules give an equal fingerprint in Node and in a browser.
 */
export function rulesFingerprint(definition: GameDefinition): string {
  return `sha256:${sha256Hex(canonicalJson(definition))}`
}

function bindingsFingerprint(bindings: Record<string, unknown> | undefined): string | null {
  if (!bindings || Object.keys(bindings).length === 0) return null
  return `sha256:${sha256Hex(canonicalJson(bindings))}`
}

/** Deterministic JSON-like text of any value; cycles become "[cycle]". */
export function canonicalJson(value: unknown): string {
  const seen = new WeakSet<object>()
  const walk = (v: unknown): string => {
    if (v === null || v === undefined) return 'null'
    switch (typeof v) {
      case 'string':
        return JSON.stringify(v)
      case 'number':
        return Number.isFinite(v) ? String(v) : JSON.stringify(String(v))
      case 'boolean':
        return v ? 'true' : 'false'
      case 'bigint':
        return JSON.stringify(`${v}n`)
      case 'function':
        return JSON.stringify(`[function ${(v as { name?: string }).name ?? ''}]`)
      case 'symbol':
        return JSON.stringify(String(v))
    }
    const o = v as object
    if (seen.has(o)) return '"[cycle]"'
    seen.add(o)
    try {
      if (Array.isArray(o)) return `[${o.map(walk).join(',')}]`
      if (o instanceof Map) {
        const entries = [...o.entries()].map(([k, x]) => `[${walk(k)},${walk(x)}]`).sort()
        return `{"$map":[${entries.join(',')}]}`
      }
      if (o instanceof Set) return `{"$set":[${[...o].map(walk).sort().join(',')}]}`
      const rec = o as Record<string, unknown>
      const keys = Object.keys(rec)
        .filter((k) => rec[k] !== undefined)
        .sort()
      return `{${keys.map((k) => `${JSON.stringify(k)}:${walk(rec[k])}`).join(',')}}`
    } finally {
      seen.delete(o)
    }
  }
  return walk(value)
}

function isAnswer(v: unknown): v is DecisionAnswer {
  return Boolean(v && typeof v === 'object' && (v as DecisionAnswer).type === 'answer')
}

function jsonCopy(value: unknown, index: number): unknown {
  const text = value === undefined ? undefined : JSON.stringify(value)
  if (text === undefined) {
    throw new Error(`Answer ${index + 1} cannot be saved: it is not a JSON value`)
  }
  return JSON.parse(text) as unknown
}

function structuredCloneJson(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value)) as unknown
}
