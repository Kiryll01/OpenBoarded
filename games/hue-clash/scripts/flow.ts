/**
 * Hue Clash — FlowGame entry point (BOO-168).
 * game.yaml drives the turn loop; hue_* primitives here hold all card logic.
 * scripts/index.ts (TypeScript HueClash) is kept intact for existing tests.
 */

import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  FlowGame,
  definePrimitive,
  getPrimitive,
  legalActionBot,
  loadFlowGameYamlText,
  type DecisionRequest,
  type DriveResult,
  type Playable,
  type PlayerView,
  type Seat,
  type Winner,
} from '@boardsmith/core'

// ---------------------------------------------------------------------------
// Card model — mirrors HueClash.HueCard but lives only in hue_* primitives
// ---------------------------------------------------------------------------

const COLORS = ['red', 'yellow', 'green', 'blue'] as const
type Color = (typeof COLORS)[number] | 'wild'
type Rank = '0' | '1' | '2' | '3' | '4' | '5' | 'skip' | 'reverse' | 'plus2' | 'wild'

interface HueCard {
  id: string
  color: Color
  rank: Rank
}

function cardLabel(c: HueCard): string {
  return c.rank === 'wild' ? 'Wild' : `${c.color} ${c.rank}`
}

// ---------------------------------------------------------------------------
// Shared in-memory state — reset by each hue_setup() call
// ---------------------------------------------------------------------------

const hs = {
  deck: [] as HueCard[],
  discard: [] as HueCard[],
  hands: new Map<string, HueCard[]>(),
  wildColor: null as Color | null,
}

function hueTop(): HueCard | null {
  return hs.discard[hs.discard.length - 1] ?? null
}

function hueMatches(card: HueCard): boolean {
  if (card.rank === 'wild') return true
  const top = hueTop()
  if (!top) return true
  if (hs.wildColor) return card.color === hs.wildColor
  if (top.rank === 'wild') return true
  return card.color === top.color || card.rank === top.rank
}

function hueDrawOne(): HueCard | null {
  if (hs.deck.length === 0) {
    const top = hs.discard.pop()
    hs.deck = [...hs.discard].reverse()
    hs.discard = top ? [top] : []
    if (hs.deck.length === 0) return null
  }
  return hs.deck.shift() ?? null
}

function buildDeck(randomInt: (min: number, max: number) => number): HueCard[] {
  let id = 1
  const spawn = (color: Color, rank: Rank): HueCard => ({ id: `hc${id++}`, color, rank })
  const cards: HueCard[] = []
  for (const color of COLORS) {
    for (const rank of ['0', '1', '2', '3', '4', '5'] as Rank[]) {
      cards.push(spawn(color, rank), spawn(color, rank))
    }
    cards.push(spawn(color, 'skip'), spawn(color, 'reverse'), spawn(color, 'plus2'))
  }
  for (let i = 0; i < 4; i++) cards.push(spawn('wild', 'wild'))
  // Fisher-Yates shuffle
  const a = [...cards]
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(0, i)
    const tmp = a[i]!; a[i] = a[j]!; a[j] = tmp
  }
  return a
}

// ---------------------------------------------------------------------------
// Primitive registrations
// ---------------------------------------------------------------------------

function registerHuePrimitives(): void {
  if (getPrimitive('hue_setup')) return

  definePrimitive({
    name: 'hue_setup',
    params: {},
    returns: { kind: 'any' },
    run(ctx) {
      const players = [...ctx.state.players]
      hs.deck = buildDeck((min, max) => ctx.randomInt(min, max))
      hs.discard = []
      hs.wildColor = null
      hs.hands.clear()
      for (const p of players) hs.hands.set(p.id, [])
      // Deal 5 cards per player
      for (let i = 0; i < 5; i++) {
        for (const p of players) {
          const c = hueDrawOne()
          if (c) hs.hands.get(p.id)!.push(c)
        }
      }
      // Flip first non-wild card to discard
      for (let tries = 0; tries < hs.deck.length + 1; tries++) {
        const c = hueDrawOne()
        if (!c) break
        if (c.rank !== 'wild') { hs.discard.push(c); break }
        hs.deck.push(c) // put wild at bottom
      }
      return null
    },
  })

  definePrimitive({
    name: 'hue_can_play',
    params: {},
    returns: { kind: 'boolean' },
    run(ctx) {
      const hand = hs.hands.get(ctx.actor) ?? []
      return hand.some(hueMatches)
    },
  })

  definePrimitive({
    name: 'hue_legal_plays',
    params: {},
    returns: { kind: 'list', of: { kind: 'any' } },
    run(ctx) {
      const hand = hs.hands.get(ctx.actor) ?? []
      return hand.filter(hueMatches).map((c) => c.id)
    },
  })

  definePrimitive({
    name: 'hue_play',
    params: { card: { type: { kind: 'any' } } },
    returns: { kind: 'any' },
    isPausePoint: true,
    run(ctx, args) {
      const cardId = String(args['card'])
      const hand = hs.hands.get(ctx.actor) ?? []
      const idx = hand.findIndex((c) => c.id === cardId)
      if (idx < 0) return null
      const [card] = hand.splice(idx, 1)!
      hs.discard.push(card!)
      hs.wildColor = null

      if (card!.rank === 'wild') {
        const picked = ctx.ask({
          type: 'decision',
          player: ctx.actor,
          kind: 'chooseOne',
          prompt: 'Wild: choose a color',
          options: COLORS.map((c) => ({ value: c, label: c })),
        }) as Color
        hs.wildColor = picked
      } else if (card!.rank === 'skip') {
        ctx.emit({ type: 'custom:turn_skipped', payload: { n: 1 } })
      } else if (card!.rank === 'reverse') {
        ctx.emit({ type: 'custom:direction_reversed', payload: {} })
        if (ctx.state.players.length === 2) {
          ctx.emit({ type: 'custom:turn_skipped', payload: { n: 1 } })
        }
      } else if (card!.rank === 'plus2') {
        // Draw 2 for next player, skip them
        const players = ctx.state.players
        const n = players.length
        const curIdx = players.findIndex((p) => p.id === ctx.actor)
        if (curIdx >= 0) {
          const dir = ctx.state.flowState.direction === 0 ? 1 : ctx.state.flowState.direction
          const nextIdx = ((curIdx + dir) % n + n) % n
          const nextId = players[nextIdx]?.id
          if (nextId) {
            for (let i = 0; i < 2; i++) {
              const drawn = hueDrawOne()
              if (drawn) hs.hands.get(nextId)?.push(drawn)
            }
          }
        }
        ctx.emit({ type: 'custom:turn_skipped', payload: { n: 1 } })
      }
      return cardId
    },
  })

  definePrimitive({
    name: 'hue_draw_turn',
    params: {},
    returns: { kind: 'any' },
    isPausePoint: true,
    run(ctx) {
      const drawn = hueDrawOne()
      if (!drawn) return null
      if (hueMatches(drawn)) {
        const picked = ctx.ask({
          type: 'decision',
          player: ctx.actor,
          kind: 'chooseOne',
          prompt: 'Drawn card matches — play it?',
          options: [
            { value: 'play', label: `Play ${cardLabel(drawn)}` },
            { value: 'pass', label: 'Pass' },
          ],
        })
        if (picked === 'play') {
          hs.discard.push(drawn)
          hs.wildColor = null
          if (drawn.rank === 'wild') {
            const color = ctx.ask({
              type: 'decision',
              player: ctx.actor,
              kind: 'chooseOne',
              prompt: 'Wild: choose a color',
              options: COLORS.map((c) => ({ value: c, label: c })),
            }) as Color
            hs.wildColor = color
          } else if (drawn.rank === 'skip') {
            ctx.emit({ type: 'custom:turn_skipped', payload: { n: 1 } })
          } else if (drawn.rank === 'reverse') {
            ctx.emit({ type: 'custom:direction_reversed', payload: {} })
            if (ctx.state.players.length === 2) {
              ctx.emit({ type: 'custom:turn_skipped', payload: { n: 1 } })
            }
          } else if (drawn.rank === 'plus2') {
            const players = ctx.state.players
            const n = players.length
            const curIdx = players.findIndex((p) => p.id === ctx.actor)
            if (curIdx >= 0) {
              const dir = ctx.state.flowState.direction === 0 ? 1 : ctx.state.flowState.direction
              const nextIdx = ((curIdx + dir) % n + n) % n
              const nextId = players[nextIdx]?.id
              if (nextId) {
                for (let i = 0; i < 2; i++) {
                  const c = hueDrawOne()
                  if (c) hs.hands.get(nextId)?.push(c)
                }
              }
            }
            ctx.emit({ type: 'custom:turn_skipped', payload: { n: 1 } })
          }
          return drawn.id
        }
      }
      hs.hands.get(ctx.actor)?.push(drawn)
      return null
    },
  })

  definePrimitive({
    name: 'hue_hand_empty',
    params: {},
    returns: { kind: 'boolean' },
    run(ctx) {
      return (hs.hands.get(ctx.actor)?.length ?? 0) === 0
    },
  })
}

// ---------------------------------------------------------------------------
// HueFlowGame — thin Playable wrapper around FlowGame
// ---------------------------------------------------------------------------

export class HueFlowGame implements Playable<PlayerView> {
  private readonly inner: FlowGame
  readonly players: Seat[]

  constructor(opts: { seed: string; players: Seat[] }) {
    this.players = opts.players.slice(0, 4)
    registerHuePrimitives()
    const dir = path.dirname(fileURLToPath(import.meta.url))
    const yamlText = readFileSync(path.join(dir, '../game.yaml'), 'utf-8')
    const { definition } = loadFlowGameYamlText(yamlText, 'game.yaml')
    this.inner = new FlowGame({ definition, seed: opts.seed, players: this.players })
  }

  get state() {
    return {
      players: this.players,
      winner: this.inner.engineRef.getState().winner,
      ended: this.inner.engineRef.getState().ended,
    }
  }

  get log(): string[] {
    return this.inner.log
  }

  start(): DriveResult {
    return this.inner.start()
  }

  submit(answer: unknown): DriveResult {
    return this.inner.submit(answer)
  }

  view(playerId: string): PlayerView {
    return this.inner.view(playerId)
  }
}

// ---------------------------------------------------------------------------
// Public API expected by the play CLI
// ---------------------------------------------------------------------------

export function createGame(opts: {
  seed: string
  players: Seat[]
  gameDir?: string
  winLevel?: number
}): HueFlowGame {
  return new HueFlowGame(opts)
}

export function renderView(view: PlayerView): string {
  const top = hueTop()
  const topStr = hs.wildColor
    ? `wild → ${hs.wildColor}`
    : top
    ? cardLabel(top)
    : '—'
  const hand = hs.hands.get(view.forPlayer) ?? []
  return [
    `HUE CLASH  top ${topStr}`,
    `Hand: ${hand.map(cardLabel).join(', ') || '(empty)'}`,
  ].join('\n')
}

export { legalActionBot as botDecide }
export type { PlayerView as HueView }
