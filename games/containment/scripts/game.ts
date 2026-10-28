import {
  adjacency,
  allWinner,
  GeneratorGame,
  option,
  type DecisionRequest,
  type Seat,
  type Winner,
} from '@boardsmith/core'

const CITIES = ['lab', 'harbor', 'market', 'slums'] as const
type City = (typeof CITIES)[number]
const COLOR: Record<City, 'blue' | 'red'> = {
  lab: 'blue',
  harbor: 'blue',
  market: 'red',
  slums: 'red',
}
const EDGES = [
  { a: 'lab', b: 'harbor' },
  { a: 'harbor', b: 'market' },
  { a: 'market', b: 'slums' },
  { a: 'slums', b: 'lab' },
  { a: 'lab', b: 'market' },
]

interface CityCard {
  id: string
  city: City
}

interface Agent extends Seat {
  at: City
  hand: CityCard[]
}

export interface ContainView {
  forPlayer: string
  at: City
  hand: CityCard[]
  cubes: Record<City, number>
  cured: { blue: boolean; red: boolean }
  outbreaks: number
  locations: Record<string, City>
  ended: boolean
  winner: Winner | null
  log: string[]
}

type Action =
  | { op: 'move'; city: City }
  | { op: 'treat' }
  | { op: 'cure'; color: 'blue' | 'red' }
  | { op: 'share'; playerId: string }
  | { op: 'pass' }

export class Containment extends GeneratorGame<ContainView> {
  cubes: Record<City, number> = { lab: 0, harbor: 2, market: 2, slums: 0 }
  cured = { blue: false, red: false }
  outbreaks = 0
  playerDeck: CityCard[] = []
  infection: City[] = []
  infectionDiscard: City[] = []
  agents: Agent[]
  current = 0
  nextId = 1
  readonly maxRounds = 24

  constructor(opts: { seed: string; players: Seat[] }) {
    super({ seed: opts.seed, players: opts.players.slice(0, 4) })
    this.agents = this.players.map((p) => ({ ...p, at: 'lab', hand: [] }))
  }

  view(playerId: string): ContainView {
    const me = this.agent(playerId)
    return {
      forPlayer: playerId,
      at: me.at,
      hand: [...me.hand],
      cubes: { ...this.cubes },
      cured: { ...this.cured },
      outbreaks: this.outbreaks,
      locations: Object.fromEntries(this.agents.map((a) => [a.id, a.at])),
      ended: this.ended,
      winner: this.winner,
      log: this.log.slice(-10),
    }
  }

  protected *play(): Generator<DecisionRequest, void, unknown> {
    this.buildDecks()
    for (const a of this.agents) {
      for (let i = 0; i < 3; i++) {
        const c = this.playerDeck.shift()
        if (c) a.hand.push(c)
      }
    }
    this.note('Containment — cure blue and red at the Lab. Everyone wins or everyone loses.')
    let rounds = 0
    while (!this.ended && rounds < this.maxRounds) {
      const agent = this.agents[this.current]!
      this.note(`── ${agent.name} at ${agent.at} ──`)
      for (let i = 0; i < 4; i++) {
        if (this.ended) return
        yield* this.act(agent)
        if (this.checkWin()) return
      }
      this.infect()
      if (this.checkLose()) return
      this.current = (this.current + 1) % this.agents.length
      if (this.current === 0) rounds += 1
    }
    if (!this.ended) {
      this.note('Time runs out — the outbreak spreads.')
      this.finish(null)
    }
  }

  private *act(agent: Agent): Generator<DecisionRequest, void, unknown> {
    const neighbors = (adjacency(EDGES).get(agent.at) ?? []) as City[]
    const opts = [
      ...neighbors.map((c) => option({ op: 'move', city: c } satisfies Action, `Move to ${c}`)),
    ]
    if (this.cubes[agent.at] > 0) opts.push(option({ op: 'treat' } satisfies Action, `Treat ${COLOR[agent.at]} in ${agent.at}`))
    if (agent.at === 'lab') {
      for (const color of ['blue', 'red'] as const) {
        const n = agent.hand.filter((c) => COLOR[c.city] === color).length
        if (!this.cured[color] && n >= 3) {
          opts.push(option({ op: 'cure', color } satisfies Action, `Cure ${color}`))
        }
      }
    }
    for (const other of this.agents) {
      if (other.id === agent.id || other.at !== agent.at) continue
      if (agent.hand.some((c) => c.city === agent.at)) {
        opts.push(option({ op: 'share', playerId: other.id } satisfies Action, `Share ${agent.at} with ${other.name}`))
      }
    }
    opts.push(option({ op: 'pass' } satisfies Action, 'Pass'))
    const choice = (yield* this.ask(agent.id, `${agent.name}: action`, opts)) as Action
    if (choice.op === 'move') {
      agent.at = choice.city
      this.note(`${agent.name} moves to ${choice.city}.`)
    } else if (choice.op === 'treat') {
      this.cubes[agent.at] = Math.max(0, this.cubes[agent.at] - 1)
      this.note(`${agent.name} treats ${agent.at} (${this.cubes[agent.at]} left).`)
    } else if (choice.op === 'cure') {
      let n = 3
      agent.hand = agent.hand.filter((c) => {
        if (n > 0 && COLOR[c.city] === choice.color) {
          n -= 1
          return false
        }
        return true
      })
      this.cured[choice.color] = true
      this.note(`${agent.name} discovers a ${choice.color} cure.`)
    } else if (choice.op === 'share') {
      const i = agent.hand.findIndex((c) => c.city === agent.at)
      const card = agent.hand.splice(i, 1)[0]
      const other = this.agent(choice.playerId)
      if (card) other.hand.push(card)
      this.note(`${agent.name} shares a ${agent.at} card with ${other.name}.`)
    }
  }

  private infect(): void {
    if (this.infection.length === 0) {
      this.infection = this.shuffle(this.infectionDiscard)
      this.infectionDiscard = []
    }
    const city = this.infection.shift()
    if (!city) return
    this.infectionDiscard.push(city)
    this.addCube(city, new Set())
  }

  private addCube(city: City, chain: Set<City>): void {
    if (chain.has(city)) return
    if (this.cubes[city] >= 3) {
      chain.add(city)
      this.outbreaks += 1
      this.note(`Outbreak in ${city}! (${this.outbreaks})`)
      for (const n of adjacency(EDGES).get(city) ?? []) this.addCube(n as City, chain)
      return
    }
    this.cubes[city] += 1
    this.note(`Infection: ${city} now ${this.cubes[city]}.`)
  }

  private checkWin(): boolean {
    if (this.cured.blue && this.cured.red) {
      this.note('Both diseases contained.')
      this.finish(allWinner())
      return true
    }
    return false
  }

  private checkLose(): boolean {
    if (this.outbreaks >= 5) {
      this.note('Too many outbreaks.')
      this.finish(null)
      return true
    }
    const cubes = CITIES.reduce((n, c) => n + this.cubes[c], 0)
    if (cubes >= 12) {
      this.note('The cube supply is gone.')
      this.finish(null)
      return true
    }
    if (this.playerDeck.length === 0) {
      this.note('Player deck empty.')
      this.finish(null)
      return true
    }
    return false
  }

  private agent(id: string): Agent {
    const a = this.agents.find((x) => x.id === id)
    if (!a) throw new Error(id)
    return a
  }

  private buildDecks(): void {
    const cards: CityCard[] = []
    for (const city of CITIES) {
      for (let i = 0; i < 4; i++) cards.push({ id: `p${this.nextId++}`, city })
    }
    this.playerDeck = this.shuffle(cards)
    this.infection = this.shuffle([...CITIES, ...CITIES])
  }
}

export function createGame(opts: { seed: string; players: Seat[]; gameDir?: string; winLevel?: number }): Containment {
  return new Containment(opts)
}

export function renderView(view: ContainView): string {
  const board = CITIES.map((c) => `${c}:${view.cubes[c]}`).join('  ')
  return [
    `CONTAINMENT  outbreaks ${view.outbreaks}  cured ${view.cured.blue ? 'blue' : '—'} ${view.cured.red ? 'red' : '—'}`,
    `  ${board}`,
    `You at ${view.at}. Hand: ${view.hand.map((c) => c.city).join(', ') || '(empty)'}`,
    ...view.log,
  ].join('\n')
}

export function botDecide(view: ContainView, request: DecisionRequest): Action {
  const opts = (request.options ?? []).filter((o) => !o.disabled).map((o) => o.value as Action)
  const cure = opts.find((a) => a.op === 'cure')
  if (cure) return cure
  const treat = opts.find((a) => a.op === 'treat')
  if (treat) return treat
  const share = opts.find((a) => a.op === 'share')
  if (share) return share
  const hottest = CITIES.slice().sort((a, b) => view.cubes[b] - view.cubes[a])[0] ?? 'market'
  const toward = opts.find((a) => a.op === 'move' && a.city === hottest)
  if (toward && view.cubes[hottest] > 0) return toward
  const move = opts.find((a) => a.op === 'move')
  if (move) return move
  return opts[0]!
}
