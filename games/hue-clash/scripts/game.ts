import {
  GeneratorGame,
  option,
  playerWinner,
  type DecisionRequest,
  type Seat,
  type Winner,
} from '@boardsmith/core'

const COLORS = ['red', 'yellow', 'green', 'blue'] as const
type Color = (typeof COLORS)[number] | 'wild'
type Rank = '0' | '1' | '2' | '3' | '4' | '5' | 'skip' | 'reverse' | 'plus2' | 'wild'

export interface HueCard {
  id: string
  color: Color
  rank: Rank
}

export interface HueView {
  forPlayer: string
  current: string
  top: HueCard | null
  wildColor: Color | null
  hand: HueCard[]
  handCounts: Record<string, number>
  ended: boolean
  winner: Winner | null
  log: string[]
}

type Action =
  | { op: 'play'; cardId: string }
  | { op: 'draw' }
  | { op: 'color'; color: Color }

function label(card: HueCard): string {
  if (card.rank === 'wild') return 'Wild'
  return `${card.color} ${card.rank}`
}

export class HueClash extends GeneratorGame<HueView> {
  deck: HueCard[] = []
  discard: HueCard[] = []
  hands = new Map<string, HueCard[]>()
  wildColor: Color | null = null
  direction = 1
  current = 0
  nextId = 1
  readonly maxTurns = 80

  constructor(opts: { seed: string; players: Seat[] }) {
    super({ seed: opts.seed, players: opts.players.slice(0, 4) })
    for (const p of this.players) this.hands.set(p.id, [])
  }

  view(playerId: string): HueView {
    return {
      forPlayer: playerId,
      current: this.players[this.current]?.id ?? '',
      top: this.discard[this.discard.length - 1] ?? null,
      wildColor: this.wildColor,
      hand: [...(this.hands.get(playerId) ?? [])],
      handCounts: Object.fromEntries(this.players.map((p) => [p.id, this.hands.get(p.id)?.length ?? 0])),
      ended: this.ended,
      winner: this.winner,
      log: this.log.slice(-8),
    }
  }

  protected *play(): Generator<DecisionRequest, void, unknown> {
    this.buildDeck()
    for (let i = 0; i < 5; i++) {
      for (const p of this.players) this.give(p.id, this.drawCard())
    }
    const opener = this.drawCard()
    if (opener) this.discard.push(opener)
    this.note(`Hue Clash. Top: ${this.top() ? label(this.top()!) : 'empty'}.`)
    let turns = 0
    while (!this.ended && turns < this.maxTurns) {
      turns += 1
      const player = this.players[this.current]!
      const playable = this.hand(player.id).filter((c) => this.matches(c))
      const opts = [
        ...playable.map((c) => option({ op: 'play', cardId: c.id } satisfies Action, `Play ${label(c)}`)),
        option({ op: 'draw' } satisfies Action, 'Draw'),
      ]
      const choice = (yield* this.ask(player.id, `${player.name}: match ${this.topLabel()}`, opts)) as Action
      if (choice.op === 'draw') {
        const drawn = this.drawCard()
        if (!drawn) {
          this.note('Deck empty — reshuffle failed.')
          break
        }
        if (this.matches(drawn)) {
          this.note(`${player.name} draws and plays ${label(drawn)}.`)
          yield* this.resolvePlay(player.id, drawn)
        } else {
          this.give(player.id, drawn)
          this.note(`${player.name} draws ${label(drawn)}.`)
        }
      } else if (choice.op === 'play') {
        const card = this.take(player.id, choice.cardId)
        this.note(`${player.name} plays ${label(card)}.`)
        yield* this.resolvePlay(player.id, card)
      }
      if ((this.hands.get(player.id)?.length ?? 0) === 0) {
        this.finish(playerWinner(player.id))
        return
      }
      this.advance()
    }
    if (!this.ended) {
      const best = [...this.players].sort((a, b) => (this.hands.get(a.id)?.length ?? 0) - (this.hands.get(b.id)?.length ?? 0))[0]
      this.note('Turn cap — fewest cards wins.')
      this.finish(best ? playerWinner(best.id) : null)
    }
  }

  private *resolvePlay(playerId: string, card: HueCard): Generator<DecisionRequest, void, unknown> {
    this.discard.push(card)
    if (card.rank === 'wild') {
      const pick = (yield* this.ask(
        playerId,
        'Wild: choose a color',
        COLORS.map((c) => option({ op: 'color', color: c } satisfies Action, c)),
      )) as Action
      if (pick.op === 'color') {
        this.wildColor = pick.color
        this.note(`Color is now ${pick.color}.`)
      }
      return
    }
    this.wildColor = null
    if (card.rank === 'skip') {
      this.advance()
      this.note(`${this.players[this.current]?.name} is skipped.`)
    } else if (card.rank === 'reverse') {
      this.direction *= -1
      this.note('Direction reverses.')
      if (this.players.length === 2) this.advance()
    } else if (card.rank === 'plus2') {
      this.advance()
      const victim = this.players[this.current]!
      this.give(victim.id, this.drawCard())
      this.give(victim.id, this.drawCard())
      this.note(`${victim.name} draws 2 and is skipped.`)
    }
  }

  private matches(card: HueCard): boolean {
    if (card.rank === 'wild') return true
    const top = this.top()
    if (!top) return true
    if (this.wildColor) return card.color === this.wildColor
    if (top.rank === 'wild') return true
    return card.color === top.color || card.rank === top.rank
  }

  private top(): HueCard | undefined {
    return this.discard[this.discard.length - 1]
  }

  private topLabel(): string {
    const top = this.top()
    if (!top) return 'nothing'
    if (this.wildColor) return this.wildColor
    return label(top)
  }

  private hand(id: string): HueCard[] {
    return this.hands.get(id) ?? []
  }

  private give(id: string, card: HueCard | null): void {
    if (!card) return
    this.hand(id).push(card)
  }

  private take(id: string, cardId: string): HueCard {
    const hand = this.hand(id)
    const i = hand.findIndex((c) => c.id === cardId)
    if (i < 0) throw new Error(`card ${cardId} not in hand`)
    return hand.splice(i, 1)[0]!
  }

  private drawCard(): HueCard | null {
    if (this.deck.length === 0) {
      const top = this.discard.pop()
      this.deck = this.shuffle(this.discard)
      this.discard = top ? [top] : []
      this.note('Reshuffled discard into deck.')
    }
    return this.deck.shift() ?? null
  }

  private advance(): void {
    const n = this.players.length
    this.current = (this.current + this.direction + n) % n
  }

  private buildDeck(): void {
    const cards: HueCard[] = []
    for (const color of COLORS) {
      for (const rank of ['0', '1', '2', '3', '4', '5'] as Rank[]) {
        cards.push(this.spawn(color, rank))
        cards.push(this.spawn(color, rank))
      }
      cards.push(this.spawn(color, 'skip'), this.spawn(color, 'reverse'), this.spawn(color, 'plus2'))
    }
    for (let i = 0; i < 4; i++) cards.push(this.spawn('wild', 'wild'))
    this.deck = this.shuffle(cards)
  }

  private spawn(color: Color, rank: Rank): HueCard {
    return { id: `c${this.nextId++}`, color, rank }
  }
}

export function createGame(opts: { seed: string; players: Seat[]; gameDir?: string; winLevel?: number }): HueClash {
  return new HueClash(opts)
}

export function renderView(view: HueView): string {
  const top = view.wildColor ? `wild → ${view.wildColor}` : view.top ? label(view.top) : '—'
  return [
    `HUE CLASH  top ${top}`,
    `Hand: ${view.hand.map(label).join(', ') || '(empty)'}`,
    ...view.log,
  ].join('\n')
}

export function botDecide(view: HueView, request: DecisionRequest): Action {
  const opts = (request.options ?? []).filter((o) => !o.disabled).map((o) => o.value as Action)
  const play = opts.find((a) => a.op === 'play')
  if (play) return play
  const red = opts.find((a) => a.op === 'color' && a.color === 'red')
  if (red) return red
  return opts[0]!
}
