import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createEngine } from '../engine.js'
import { loadGameYamlText } from '../flow/load.js'
import { FlowGame } from '../flow/game.js'
import { driveSync, legalActionBot } from '../play/session.js'
import '../primitives/builtins.js'

const SEATS = [
  { id: 'a', name: 'Ann', kind: 'bot' as const },
  { id: 'b', name: 'Bo', kind: 'bot' as const },
]

const HEX_YAML = `
game: Hex Pieces
players: { min: 2, max: 2 }
board: { type: hex, layout: radius(1) }
rules: { target: 2 }
entities:
  road:
    tags: [road]
    props:
      on: edge
      supply: 3
      cost: { gold: 1, wood: 1 }
      placement: >
        and(not(occupied(at, road)),
            if(anchor,
              any(adjacentVertices(at), v => eq(v, anchor)),
              any(adjacentVertices(at), v => or(eq(ownerAt(v, hut), owner),
                any(adjacentEdges(v), e => eq(ownerAt(e, road), owner))))))
  hut:
    tags: [hut]
    props:
      on: vertex
      vp: 1
      placement: "and(not(occupied(at, hut)), all(adjacentVertices(at), n => not(occupied(n, hut))))"
stats:
  gold: 0
  wood: 0
  huts:
    base: "count(filter(entities(hut), h => eq(h.owner, owner)))"
  reach:
    base: "longestPath(filter(entities(road), r => eq(r.owner, owner)))"
`

function engineFor(yaml: string) {
  const { definition } = loadGameYamlText(yaml, 'inline.yaml')
  const engine = createEngine(definition)
  engine.startGame(SEATS.map((p) => ({ id: p.id, name: p.name })), 'seed')
  return { engine, definition }
}

const val = (engine: ReturnType<typeof createEngine>, src: string, actor = 'a') =>
  engine.runEffect(src, actor).value

test('logic and list helpers', () => {
  const { engine } = engineFor(HEX_YAML)
  assert.equal(val(engine, 'add(2, mul(3, sub(10, 4)))'), 20)
  assert.equal(val(engine, 'floor(div(7, 2))'), 3)
  assert.equal(val(engine, 'and(gte(3, 3), gt(4, 3), lt(1, 2))'), true)
  assert.equal(val(engine, 'or(lte(5, 4), ne(1, 2))'), true)
  assert.equal(val(engine, 'not(eq(1, 2))'), true)
  assert.equal(val(engine, 'if(gt(1, 2), 10, 20)'), 20)
  assert.deepEqual(val(engine, 'concat(range(2), reversed(range(3)))'), [0, 1, 2, 1, 0])
  assert.deepEqual(val(engine, 'map(range(3), n => mul(n, n))'), [0, 1, 4])
  assert.equal(val(engine, 'first(pair(7, 8))'), 7)
  assert.deepEqual((val(engine, 'players()') as Array<{ id: string }>).map((p) => p.id), ['a', 'b'])
  const shuffled = val(engine, 'shuffled(range(10))') as number[]
  assert.deepEqual([...shuffled].sort((x, y) => x - y), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
})

test('costs: spend fizzles whole when unaffordable, pays when affordable', () => {
  const { engine } = engineFor(HEX_YAML)
  assert.equal(val(engine, 'afford(typeProp(road, cost))'), false)
  engine.runEffect('gain(a, gold, 2)', 'a')
  engine.runEffect('gain(a, wood, 1)', 'a')
  assert.equal(val(engine, 'afford(typeProp(road, cost))'), true)
  engine.runEffect('spend(typeProp(road, cost))', 'a')
  assert.equal(engine.getStat('a', 'gold'), 1)
  assert.equal(engine.getStat('a', 'wood'), 0)
  const r = engine.runEffect('spend(typeProp(road, cost))', 'a')
  assert.equal(r.fizzled, true)
  assert.equal(engine.getStat('a', 'gold'), 1, 'nothing taken on a failed spend')
})

test('placement is validated against the hex topology', () => {
  const { engine } = engineFor(HEX_YAML)
  const vertices = val(engine, 'boardVertices()') as string[]
  assert.equal(vertices.length, 24) // radius(1): 7 tiles
  assert.equal((val(engine, 'legalSpots(hut)') as string[]).length, 24)

  const v = vertices[0]!
  engine.runEffect(`place(hut, '${v}')`, 'a')
  assert.equal(val(engine, `occupied('${v}', hut)`), true)
  assert.equal(val(engine, `ownerAt('${v}', hut)`), 'a')
  // distance rule: neighbours of a hut are no longer legal, nor is the hut's own vertex
  const legal = val(engine, 'legalSpots(hut)') as string[]
  assert.ok(!legal.includes(v))
  for (const n of val(engine, `adjacentVertices('${v}')`) as string[]) assert.ok(!legal.includes(n))
  assert.throws(() => engine.runEffect(`place(hut, '${v}')`, 'b'), /Illegal placement/)
  assert.throws(() => engine.runEffect(`place(hut, '${(val(engine, 'boardEdges()') as string[])[0]}')`, 'a'), /Illegal placement/)

  // a road must connect to the owner's hut (or road); anchor pins it to a vertex
  const roads = val(engine, 'legalSpots(road)') as string[]
  assert.ok(roads.length > 0 && roads.length < 30)
  assert.equal((val(engine, 'legalSpots(road, owner: b)') as string[]).length, 0)
  const free = val(engine, `legalSpots(road, owner: b, free: true, anchor: '${vertices[5]}')`) as string[]
  assert.deepEqual(free, val(engine, `adjacentEdges('${vertices[5]}')`), 'anchor limits roads to the anchor vertex')
  engine.runEffect(`place(road, '${roads[0]}')`, 'a')
  assert.equal(engine.getStat('a', 'huts'), 1, 'derived stat counts owned entities')
  assert.equal(engine.getStat('a', 'reach'), 1, 'derived stat uses longestPath over road entities')
  assert.equal(engine.getStat('b', 'reach'), 0)
})

test('supply caps how many pieces one owner can place', () => {
  const { engine } = engineFor(HEX_YAML)
  const vertices = val(engine, 'boardVertices()') as string[]
  engine.runEffect(`place(hut, '${vertices[0]}')`, 'a')
  for (let i = 0; i < 3; i++) {
    const spots = val(engine, 'legalSpots(road, owner: a)') as string[]
    engine.runEffect(`place(road, '${spots[0]}')`, 'a')
  }
  assert.deepEqual(val(engine, 'legalSpots(road, owner: a)'), [])
})

test('create / destroy / populate / templates', () => {
  const yaml = `
game: T
entities:
  token:
    props: { on: tile }
  coin:
    tags: [money]
    props: { face: { type: string } }
`
  const { engine } = engineFor(yaml)
  engine.runEffect('create(token, loose, a)', 'a')
  engine.runEffect('create(token, loose, b)', 'a')
  assert.deepEqual((val(engine, 'entitiesAt(loose, token)') as Array<{ id: string }>).map((e) => e.id), ['token#1', 'token#2'])
  engine.runEffect("destroy('token#1')", 'a')
  engine.runEffect('create(token, loose)', 'a')
  assert.deepEqual((val(engine, 'entities(token)') as Array<{ id: string }>).map((e) => e.id), ['token#2', 'token#3'], 'ids are never reused')
})

test('rule(id) reads rules: constants and rejects unknown ids', () => {
  const { engine } = engineFor(HEX_YAML)
  assert.equal(val(engine, 'rule(target)'), 2)
  assert.throws(() => engine.runEffect('rule(missing)', 'a'), /Unknown rule/)
})

const LOOP_YAML = `
game: Loop
players: { min: 2, max: 2 }
rules: { cap: 3 }
stats:
  pts: 0
flow:
  - phase: setup
    do:
      - forEach: seat in concat(players(), reversed(players()))
        do:
          bind: pick
          from: "choose(range(3), prompt: 'pick', player: seat)"
          then: "gain(seat, pts, pick)"
  - phase: main
    order: clockwise
    turn:
      - step: roll
        do: "start(subflow, bonus)"
      - step: actions
        repeat_until: stop
        options:
          - bump:
              when: "lt(getStat(current_player, pts), 100)"
              do: "gain(current_player, pts, 10)"
          - stop:
subflows:
  bonus:
    steps:
      - step: one
        do: "gain(current_player, pts, 1)"
      - step: two
        do:
          bind: extra
          from: "choose(range(2), player: current_player)"
          then: "gain(current_player, pts, extra)"
end:
  when: "any(players(), p => gte(getStat(p, pts), 25))"
  winner: "max_by(players(), p => getStat(p, pts))"
`

test('flow: setup effect may ask, subflow steps advance, repeat_until loops a step', () => {
  const { definition } = loadGameYamlText(LOOP_YAML, 'loop.yaml')
  assert.equal(definition.flow.phases[1]!.steps[1]!.repeatUntil, 'stop')
  const game = new FlowGame({ definition, seed: 's', players: SEATS })
  let picks = 0
  let bumps = 0
  const result = driveSync(
    game,
    Object.fromEntries(
      SEATS.map((p) => [
        p.id,
        {
          decide: (_v: unknown, req: { options?: Array<{ value: unknown; disabled?: boolean }>; prompt: string }) => {
            const legal = (req.options ?? []).filter((o) => !o.disabled)
            if (req.prompt === 'pick') picks++
            // bump twice per turn, then stop
            if (legal.some((o) => o.value === 'bump') && bumps++ % 3 < 2) return 'bump'
            if (legal.some((o) => o.value === 'stop')) return 'stop'
            return legalActionBot(_v, req as never)
          },
        },
      ]),
    ),
    { maxDecisions: 500 },
  )
  assert.equal(picks, 4, 'each of the four opening placements is asked exactly once')
  assert.equal(result.ended, true)
  assert.match(result.log.join(String.fromCharCode(10)), /chooses bump/)
  assert.ok(game.flowState.turn > 1)
})

test('yaml forEach desugars to a forEach call with a lambda body', () => {
  const { engine } = engineFor(HEX_YAML)
  const { definition } = loadGameYamlText(
    `
game: F
flow:
  - phase: setup
    do:
      forEach: n in range(3)
      do: "gain(a, gold, n)"
`,
    'f.yaml',
  )
  const setup = definition.flow.phases[0]!.do!
  assert.equal(setup.kind, 'call')
  engine.runEffect(setup, 'a')
  assert.equal(engine.getStat('a', 'gold'), 3)
})
