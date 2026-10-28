import {
  GeneratorGame,
  option,
  playerWinner,
  type DecisionRequest,
  type Seat,
  type Winner,
} from '@boardsmith/core'

interface RankDef {
  rank: number
  name: string
  copies: number
}

const RANKS: RankDef[] = [
  { rank: 1, name: 'Probe', copies: 5 },
  { rank: 2, name: 'Glance', copies: 2 },
  { rank: 3, name: 'Duel', copies: 2 },
  { rank: 4, name: 'Veil', copies: 2 },
  { rank: 5, name: 'Edict', copies: 2 },
  { rank: 6, name: 'Crown', copies: 1 },
  { rank: 7, name: 'Caution', copies: 1 },
  { rank: 8, name: 'Heir', copies: 1 },
]

export interface WhisperCard {
  id: string
  rank: number
  name: string
}

interface CourtSeat extends Seat {
  alive: boolean
  protectedUntil: number
  hand: WhisperCard[]
  discarded: WhisperCard[]
}

export interface WhisperView {
  forPlayer: string
  hand: WhisperCard[]
  alive: Array<{ id: string; name: string; discarded: string[]; protected: boolean; handCount: number }>
  deckCount: number
  ended: boolean
  winner: Winner | null
  log: string[]
}

type Action =
  | { op: 'play'; cardId: string }
  | { op: 'target'; playerId: string }
  | { op: 'guess'; rank: number }

export class CourtWhisper extends GeneratorGame<WhisperView> {
  deck: WhisperCard[] = []
  seats: CourtSeat[]
  round = 0
  current = 0
  nextId = 1

  constructor(opts: { seed: string; players: Seat[] }) {
    super({ seed: opts.seed, players: opts.players.slice(0, 4) })
    this.seats = this.players.map((p) => ({
      ...p,
      alive: true,
      protectedUntil: -1,
      hand: [],
      discarded: [],
    }))
  }

  view(playerId: string): WhisperView {
    const me = this.seat(playerId)
    return {
      forPlayer: playerId,
      hand: [...me.hand],
      alive: this.seats.map((s) => ({
        id: s.id,
        name: s.name,
        discarded: s.discarded.map((c) => c.name),
        protected: s.protectedUntil > this.round,
        handCount: s.hand.length,
      })),
      deckCount: this.deck.length,
      ended: this.ended,
      winner: this.winner,
      log: this.log.slice(-10),
    }
  }

  protected *play(): Generator<DecisionRequest, void, unknown> {
    this.buildDeck()
    this.deck.pop()
    this.note('Burned one card.')
    for (const s of this.seats) {
      const card = this.deck.shift()
      if (card) s.hand.push(card)
    }
    this.note('Court Whisper — last courtier standing, or highest remaining rank.')
    while (!this.ended) {
      const alive = this.seats.filter((s) => s.alive)
      if (alive.length <= 1) {
        this.finish(alive[0] ? playerWinner(alive[0].id) : null)
        return
      }
      if (this.deck.length === 0) {
        this.note('Deck empty — highest hand wins.')
        const ranked = [...alive].sort((a, b) => (b.hand[0]?.rank ?? 0) - (a.hand[0]?.rank ?? 0))
        this.finish(ranked[0] ? playerWinner(ranked[0].id) : null)
        return
      }
      const seat = this.seats[this.current]!
      this.round += 1
      if (seat.alive) {
        const drawn = this.deck.shift()
        if (drawn) seat.hand.push(drawn)
        this.note(`${seat.name} draws (${seat.hand.map((c) => c.name).join(', ')}).`)
        yield* this.playCard(seat)
        if (!this.ended && this.seats.filter((s) => s.alive).length <= 1) {
          const last = this.seats.find((s) => s.alive)
          this.finish(last ? playerWinner(last.id) : null)
          return
        }
      }
      this.current = (this.current + 1) % this.seats.length
    }
  }

  private *playCard(seat: CourtSeat): Generator<DecisionRequest, void, unknown> {
    const forced = this.mustPlayCaution(seat)
    const legal = forced ? seat.hand.filter((c) => c.rank === 7) : seat.hand
    const choice = (yield* this.ask(
      seat.id,
      `${seat.name}: play a whisper`,
      legal.map((c) => option({ op: 'play', cardId: c.id } satisfies Action, `Play ${c.name} (${c.rank})`)),
    )) as Action
    if (choice.op !== 'play') return
    const card = this.take(seat, choice.cardId)
    seat.discarded.push(card)
    this.note(`${seat.name} plays ${card.name}.`)
    if (card.rank === 8) {
      this.eliminate(seat, 'played the Heir')
      return
    }
    if (card.rank === 4) {
      seat.protectedUntil = this.round + this.seats.length
      this.note(`${seat.name} is veiled.`)
      return
    }
    if (card.rank === 7) return
    const targets = this.targets(seat, card.rank === 5)
    if (targets.length === 0) {
      this.note('No legal target — the whisper fizzles.')
      return
    }
    const pick = (yield* this.ask(
      seat.id,
      `Target for ${card.name}`,
      targets.map((t) => option({ op: 'target', playerId: t.id } satisfies Action, t.name)),
    )) as Action
    if (pick.op !== 'target') return
    const target = this.seat(pick.playerId)
    yield* this.resolve(seat, target, card)
  }

  private readonly resolveByRank: Partial<
    Record<number, (actor: CourtSeat, target: CourtSeat, card: WhisperCard) => Generator<DecisionRequest, void, unknown>>
  > = {
    1: (actor, target, card) => this.resolveProbe(actor, target, card),
    2: (actor, target, card) => this.resolveGlance(actor, target, card),
    3: (actor, target, card) => this.resolveDuel(actor, target, card),
    5: (actor, target, card) => this.resolveEdict(actor, target, card),
    6: (actor, target, card) => this.resolveSwap(actor, target, card),
  }

  private *resolve(actor: CourtSeat, target: CourtSeat, card: WhisperCard): Generator<DecisionRequest, void, unknown> {
    const strategy = this.resolveByRank[card.rank]
    if (!strategy) return
    yield* strategy(actor, target, card)
  }

  private *resolveProbe(actor: CourtSeat, target: CourtSeat, _card: WhisperCard): Generator<DecisionRequest, void, unknown> {
    const guess = (yield* this.ask(
      actor.id,
      `Guess ${target.name}'s rank (not Probe)`,
      RANKS.filter((r) => r.rank !== 1).map((r) =>
        option({ op: 'guess', rank: r.rank } satisfies Action, r.name),
      ),
    )) as Action
    if (guess.op !== 'guess') return
    const held = target.hand[0]
    this.note(`${actor.name} probes ${target.name} as ${RANKS.find((r) => r.rank === guess.rank)?.name}.`)
    if (held && held.rank === guess.rank) this.eliminate(target, 'Probe was right')
    else this.note('Wrong.')
  }

  private *resolveGlance(actor: CourtSeat, target: CourtSeat, _card: WhisperCard): Generator<DecisionRequest, void, unknown> {
    this.note(`${actor.name} glances at ${target.name}: ${target.hand[0]?.name ?? '?'}.`)
  }

  private *resolveDuel(actor: CourtSeat, target: CourtSeat, _card: WhisperCard): Generator<DecisionRequest, void, unknown> {
    const a = actor.hand[0]?.rank ?? 0
    const b = target.hand[0]?.rank ?? 0
    this.note(`Duel: ${actor.name} ${a} vs ${target.name} ${b}.`)
    if (a > b) this.eliminate(target, 'lost the duel')
    else if (b > a) this.eliminate(actor, 'lost the duel')
    else this.note('Tie — both stay.')
  }

  private *resolveEdict(actor: CourtSeat, target: CourtSeat, _card: WhisperCard): Generator<DecisionRequest, void, unknown> {
    const discarded = target.hand.shift()
    if (discarded) {
      target.discarded.push(discarded)
      this.note(`${target.name} discards ${discarded.name} to an Edict.`)
      if (discarded.rank === 8) {
        this.eliminate(target, 'the Heir was discarded')
        return
      }
    }
    const next = this.deck.shift()
    if (next) target.hand.push(next)
  }

  private *resolveSwap(actor: CourtSeat, target: CourtSeat, _card: WhisperCard): Generator<DecisionRequest, void, unknown> {
    const tmp = actor.hand
    actor.hand = target.hand
    target.hand = tmp
    this.note(`${actor.name} swaps hands with ${target.name}.`)
  }

  private mustPlayCaution(seat: CourtSeat): boolean {
    const ranks = seat.hand.map((c) => c.rank)
    return ranks.includes(7) && (ranks.includes(5) || ranks.includes(6))
  }

  private targets(actor: CourtSeat, includeSelf: boolean): CourtSeat[] {
    return this.seats.filter((s) => {
      if (!s.alive) return false
      if (s.protectedUntil > this.round) return false
      if (s.id === actor.id) return includeSelf
      return true
    })
  }

  private eliminate(seat: CourtSeat, why: string): void {
    seat.alive = false
    this.note(`${seat.name} is out (${why}).`)
    for (const c of seat.hand) seat.discarded.push(c)
    seat.hand = []
  }

  private take(seat: CourtSeat, id: string): WhisperCard {
    const i = seat.hand.findIndex((c) => c.id === id)
    if (i < 0) throw new Error('card not in hand')
    return seat.hand.splice(i, 1)[0]!
  }

  private seat(id: string): CourtSeat {
    const s = this.seats.find((x) => x.id === id)
    if (!s) throw new Error(`unknown ${id}`)
    return s
  }

  private buildDeck(): void {
    const cards: WhisperCard[] = []
    for (const def of RANKS) {
      for (let i = 0; i < def.copies; i++) {
        cards.push({ id: `w${this.nextId++}`, rank: def.rank, name: def.name })
      }
    }
    this.deck = this.shuffle(cards)
  }
}

export function createGame(opts: { seed: string; players: Seat[]; gameDir?: string; winLevel?: number }): CourtWhisper {
  return new CourtWhisper(opts)
}

export function renderView(view: WhisperView): string {
  const table = view.alive
    .map((p) => `${p.name}${p.protected ? ' (veil)' : ''} discards ${p.discarded.join(', ') || '—'}`)
    .join('\n  ')
  return [
    'COURT WHISPER',
    `  ${table}`,
    `Hand: ${view.hand.map((c) => `${c.name} (${c.rank})`).join(', ')}`,
    ...view.log,
  ].join('\n')
}

export function botDecide(view: WhisperView, request: DecisionRequest): Action {
  const opts = (request.options ?? []).filter((o) => !o.disabled).map((o) => o.value as Action)
  const play = opts
    .filter((a): a is { op: 'play'; cardId: string } => a.op === 'play')
    .map((a) => {
      const card = view.hand.find((c) => c.id === a.cardId)
      return { a, rank: card?.rank ?? 99 }
    })
    .sort((x, y) => x.rank - y.rank)
  const safe = play.find((p) => p.rank !== 8)
  if (safe) return safe.a
  if (play[0]) return play[0].a
  const others = opts.filter((a) => a.op === 'target' && a.playerId !== view.forPlayer)
  if (others[0]) return others[0]
  return opts[0]!
}
