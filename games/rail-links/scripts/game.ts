import {
  connected,
  GeneratorGame,
  option,
  playerWinner,
  type DecisionRequest,
  type Seat,
  type Winner,
} from '@boardsmith/core'

const COLORS = ['blue', 'red', 'green', 'yellow', 'black', 'orange', 'white'] as const
type Color = (typeof COLORS)[number] | 'wild'

interface RouteDef {
  id: string
  a: string
  b: string
  color: string
  length: number
}

const ROUTES: RouteDef[] = [
  { id: 'nm_blue', a: 'Northport', b: 'Midfield', color: 'blue', length: 2 },
  { id: 'ms_red', a: 'Midfield', b: 'Southgate', color: 'red', length: 2 },
  { id: 'ne_green', a: 'Northport', b: 'Eastmere', color: 'green', length: 3 },
  { id: 'es_yellow', a: 'Eastmere', b: 'Southgate', color: 'yellow', length: 2 },
  { id: 'me_black', a: 'Midfield', b: 'Eastmere', color: 'black', length: 2 },
  { id: 'mw_orange', a: 'Midfield', b: 'Westford', color: 'orange', length: 2 },
  { id: 'ws_white', a: 'Westford', b: 'Southgate', color: 'white', length: 2 },
  { id: 'nw_gray', a: 'Northport', b: 'Westford', color: 'gray', length: 2 },
]

const TICKETS: Array<{ a: string; b: string; points: number }> = [
  { a: 'Northport', b: 'Southgate', points: 6 },
  { a: 'Northport', b: 'Westford', points: 4 },
  { a: 'Eastmere', b: 'Westford', points: 5 },
  { a: 'Midfield', b: 'Southgate', points: 3 },
  { a: 'Northport', b: 'Eastmere', points: 4 },
  { a: 'Westford', b: 'Eastmere', points: 5 },
]

const LENGTH_POINTS: Record<number, number> = { 1: 1, 2: 2, 3: 4 }

export interface TrainCard {
  id: string
  color: Color
}

export interface Ticket {
  id: string
  a: string
  b: string
  points: number
}

interface RailSeat extends Seat {
  trains: number
  hand: TrainCard[]
  tickets: Ticket[]
  claimed: string[]
}

export interface RailView {
  forPlayer: string
  trains: number
  hand: TrainCard[]
  tickets: Ticket[]
  openRoutes: Array<RouteDef & { owner: string | null }>
  scores: Record<string, number>
  ended: boolean
  winner: Winner | null
  log: string[]
}

type Action =
  | { op: 'draw' }
  | { op: 'claim'; routeId: string }

export class RailLinks extends GeneratorGame<RailView> {
  deck: TrainCard[] = []
  discard: TrainCard[] = []
  routes: Array<RouteDef & { owner: string | null }>
  seats: RailSeat[]
  current = 0
  lastRoundFrom: string | null = null
  finishedLast = new Set<string>()
  nextId = 1

  constructor(opts: { seed: string; players: Seat[] }) {
    super({ seed: opts.seed, players: opts.players.slice(0, 4) })
    this.routes = ROUTES.map((r) => ({ ...r, owner: null }))
    this.seats = this.players.map((p) => ({ ...p, trains: 10, hand: [], tickets: [], claimed: [] }))
  }

  view(playerId: string): RailView {
    const me = this.seat(playerId)
    return {
      forPlayer: playerId,
      trains: me.trains,
      hand: [...me.hand],
      tickets: [...me.tickets],
      openRoutes: this.routes.map((r) => ({ ...r })),
      scores: Object.fromEntries(this.seats.map((s) => [s.id, this.score(s)])),
      ended: this.ended,
      winner: this.winner,
      log: this.log.slice(-8),
    }
  }

  protected *play(): Generator<DecisionRequest, void, unknown> {
    this.buildDeck()
    const tickets = this.shuffle(TICKETS.map((t, i) => ({ ...t, id: `t${i}` })))
    for (const s of this.seats) {
      for (let i = 0; i < 4; i++) {
        const c = this.drawTrain()
        if (c) s.hand.push(c)
      }
      const t1 = tickets.shift()
      const t2 = tickets.shift()
      if (t1) s.tickets.push(t1)
      if (t2) s.tickets.push(t2)
    }
    this.note('Rail Links — claim routes, complete tickets.')
    let turns = 0
    while (!this.ended && turns < 60) {
      turns += 1
      const seat = this.seats[this.current]!
      const claims = this.routes
        .filter((r) => r.owner === null && seat.trains >= r.length && this.canPay(seat, r))
        .map((r) =>
          option(
            { op: 'claim', routeId: r.id } satisfies Action,
            `Claim ${r.a}–${r.b} (${r.color} ${r.length})`,
          ),
        )
      const choice = (yield* this.ask(
        seat.id,
        `${seat.name}: ${seat.trains} trains`,
        [option({ op: 'draw' } satisfies Action, 'Draw 2 train cards'), ...claims],
      )) as Action
      if (choice.op === 'draw') {
        for (let i = 0; i < 2; i++) {
          const c = this.drawTrain()
          if (c) seat.hand.push(c)
        }
        this.note(`${seat.name} draws two cards.`)
      } else {
        const route = this.routes.find((r) => r.id === choice.routeId)
        if (route) this.claim(seat, route)
      }
      if (this.lastRoundFrom === null && seat.trains <= 2) {
        this.lastRoundFrom = seat.id
        this.note(`${seat.name} has ${seat.trains} trains — last round.`)
      } else if (this.lastRoundFrom) {
        this.finishedLast.add(seat.id)
      }
      if (this.lastRoundFrom && this.finishedLast.size >= this.seats.length) {
        this.scoreAll()
        return
      }
      this.current = (this.current + 1) % this.seats.length
    }
    if (!this.ended) this.scoreAll()
  }

  private claim(seat: RailSeat, route: RouteDef & { owner: string | null }): void {
    const paid = this.pay(seat, route)
    for (const c of paid) this.discard.push(c)
    route.owner = seat.id
    seat.claimed.push(route.id)
    seat.trains -= route.length
    this.note(`${seat.name} claims ${route.a}–${route.b} (${route.length}).`)
  }

  private canPay(seat: RailSeat, route: RouteDef): boolean {
    return this.paySet(seat, route) !== null
  }

  private pay(seat: RailSeat, route: RouteDef): TrainCard[] {
    const set = this.paySet(seat, route)
    if (!set) throw new Error('cannot pay')
    for (const c of set) {
      const i = seat.hand.findIndex((h) => h.id === c.id)
      if (i >= 0) seat.hand.splice(i, 1)
    }
    return set
  }

  private paySet(seat: RailSeat, route: RouteDef): TrainCard[] | null {
    const wilds = seat.hand.filter((c) => c.color === 'wild')
    const colors = route.color === 'gray' ? [...COLORS] : [route.color]
    for (const color of colors) {
      const matching = seat.hand.filter((c) => c.color === color)
      if (matching.length + wilds.length >= route.length) {
        return [...matching, ...wilds].slice(0, route.length)
      }
    }
    return null
  }

  private score(seat: RailSeat): number {
    const edges = this.routes
      .filter((r) => r.owner === seat.id)
      .map((r) => ({ a: r.a, b: r.b }))
    let n = 0
    for (const id of seat.claimed) {
      const r = this.routes.find((x) => x.id === id)
      if (r) n += LENGTH_POINTS[r.length] ?? r.length
    }
    for (const t of seat.tickets) {
      n += connected(edges, t.a, t.b) ? t.points : -t.points
    }
    return n
  }

  private scoreAll(): void {
    const ranked = [...this.seats].sort((a, b) => this.score(b) - this.score(a))
    for (const s of ranked) this.note(`${s.name} scores ${this.score(s)}.`)
    this.finish(ranked[0] ? playerWinner(ranked[0].id) : null)
  }

  private drawTrain(): TrainCard | null {
    if (this.deck.length === 0) {
      this.deck = this.shuffle(this.discard)
      this.discard = []
    }
    return this.deck.shift() ?? null
  }

  private seat(id: string): RailSeat {
    const s = this.seats.find((x) => x.id === id)
    if (!s) throw new Error(id)
    return s
  }

  private buildDeck(): void {
    const cards: TrainCard[] = []
    for (const color of COLORS) {
      for (let i = 0; i < 6; i++) cards.push({ id: `c${this.nextId++}`, color })
    }
    for (let i = 0; i < 8; i++) cards.push({ id: `c${this.nextId++}`, color: 'wild' })
    this.deck = this.shuffle(cards)
  }
}

export function createGame(opts: { seed: string; players: Seat[]; gameDir?: string; winLevel?: number }): RailLinks {
  return new RailLinks(opts)
}

export function renderView(view: RailView): string {
  return [
    `RAIL LINKS  trains ${view.trains}  score ${view.scores[view.forPlayer] ?? 0}`,
    `Hand: ${view.hand.map((c) => c.color).join(', ')}`,
    `Tickets: ${view.tickets.map((t) => `${t.a}–${t.b} (${t.points})`).join('; ')}`,
    ...view.log,
  ].join('\n')
}

export function botDecide(view: RailView, request: DecisionRequest): Action {
  const opts = (request.options ?? []).filter((o) => !o.disabled).map((o) => o.value as Action)
  const claim = opts.find((a) => a.op === 'claim')
  if (claim) return claim
  return opts[0]!
}
