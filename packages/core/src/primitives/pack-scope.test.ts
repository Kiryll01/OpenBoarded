import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkEffect, checkPackFunctions } from '../checker/index.js'
import { createEngine } from '../engine.js'
import { loadGameYamlText } from '../loader.js'
import { parseExpression } from '../parser/index.js'
import { getPrimitive, listPrimitives, type PrimitiveDef } from './registry.js'
import {
  createPackFunctionScope,
  listVisiblePrimitives,
  registerPackFunction,
  resolvePrimitive,
} from './pack-scope.js'
import './builtins.js'

/** A minimal pack function: takes no args, returns a marker value. */
function packFn(name: string, value: unknown): PrimitiveDef {
  return {
    name,
    params: {},
    returns: { kind: 'any' },
    run: () => value,
  }
}

const PACK_YAML = `
id: scopecheck
name: Scope Check
players: { min: 1, max: 2 }
setup: claimable_routes()
`

/** Load the test pack with one pre-registered pack function, as a script host would. */
function loadPackDef(value: unknown) {
  const scope = createPackFunctionScope()
  registerPackFunction(scope, packFn('claimable_routes', value))
  return loadGameYamlText(PACK_YAML, '<pack>', { packFunctions: scope }).definition
}

test('registering the same function twice is a no-op; a different one throws', () => {
  const scope = createPackFunctionScope()
  const def = packFn('claimable_routes', 1)
  registerPackFunction(scope, def)
  registerPackFunction(scope, def)
  assert.equal(scope.size, 1)
  assert.throws(
    () => registerPackFunction(scope, packFn('claimable_routes', 2)),
    /Pack function "claimable_routes" is already defined/,
  )
})

test('name lookup: pack scope first, then the global built-ins', () => {
  const scope = createPackFunctionScope()
  const def = packFn('claimable_routes', 7)
  registerPackFunction(scope, def)
  assert.equal(resolvePrimitive('claimable_routes', scope), def)
  assert.equal(resolvePrimitive('move', scope), getPrimitive('move'))
  assert.equal(resolvePrimitive('move'), getPrimitive('move'))
  assert.equal(resolvePrimitive('no_such_thing', scope), undefined)

  const visible = listVisiblePrimitives(scope)
  assert.ok(visible.includes('claimable_routes'))
  assert.ok(visible.includes('move'))
})

test('two packs define the same function name in one process without collision', () => {
  const defA = loadPackDef('A')
  const defB = loadPackDef('B')
  assert.notEqual(defA.packFunctions, defB.packFunctions)

  const engineA = createEngine(defA)
  engineA.startGame([{ id: 'p1', name: 'Solo' }])
  assert.equal(engineA.runEffect('claimable_routes()', 'p1').value, 'A')

  const engineB = createEngine(defB)
  engineB.startGame([{ id: 'p1', name: 'Solo' }])
  assert.equal(engineB.runEffect('claimable_routes()', 'p1').value, 'B')

  // Nothing leaked into the global registry.
  assert.equal(getPrimitive('claimable_routes'), undefined)
})

test('loading the same pack 1000 times does not error or leak', () => {
  const builtinsBefore = listPrimitives().length
  for (let i = 0; i < 1000; i++) {
    const scope = createPackFunctionScope()
    const def = packFn('claimable_routes', i)
    registerPackFunction(scope, def)
    registerPackFunction(scope, def) // a re-run pack script re-registers the same def
    loadGameYamlText(PACK_YAML, '<pack>', { packFunctions: scope })
  }
  assert.equal(getPrimitive('claimable_routes'), undefined)
  assert.equal(listPrimitives().length, builtinsBefore)
})

test('pack functions are callable from YAML by plain name and checked at load time', () => {
  const scope = createPackFunctionScope()
  registerPackFunction(scope, packFn('claimable_routes', 3))
  const { definition, warnings } = loadGameYamlText(PACK_YAML, '<pack>', {
    packFunctions: scope,
  })
  assert.equal(definition.packFunctions, scope)
  assert.deepEqual(warnings.filter((w) => /claimable_routes/.test(w.message)), [])

  // Unknown names in the same pack are still load-time errors.
  assert.throws(
    () =>
      loadGameYamlText('id: x\nsetup: claimable_route()\n', '<pack>', {
        packFunctions: scope,
      }),
    /Unknown primitive "claimable_route"/,
  )
})

test('a pack function clashing with a built-in is a load-time error', () => {
  const scope = createPackFunctionScope()
  registerPackFunction(scope, packFn('move', 1))

  const diagnostics = checkPackFunctions(scope, '<pack>')
  assert.equal(diagnostics.length, 1)
  assert.equal(
    diagnostics[0]?.message,
    'Pack function "move" collides with the built-in primitive "move".',
  )

  assert.throws(
    () => loadGameYamlText(PACK_YAML, '<pack>', { packFunctions: scope }),
    /Pack function "move" collides with the built-in primitive "move"/,
  )
})

test('pack function names must be plain identifiers', () => {
  const scope = createPackFunctionScope()
  registerPackFunction(scope, packFn('rail:claim', 1))
  const diagnostics = checkPackFunctions(scope, '<pack>')
  assert.ok(diagnostics.some((d) => /not callable from YAML/.test(d.message)))
})

test('"did you mean" suggestions include pack functions', () => {
  const scope = createPackFunctionScope()
  registerPackFunction(scope, packFn('claimable_routes', 1))
  const diagnostics = checkEffect(parseExpression('claimable_route()'), {
    packFunctions: scope,
  })
  assert.equal(diagnostics.length, 1)
  assert.match(diagnostics[0]?.message ?? '', /Unknown primitive "claimable_route"/)
  assert.equal(diagnostics[0]?.suggestion, 'did you mean `claimable_routes`?')
})
