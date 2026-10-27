import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseKeys, reduceMenu, renderMenu } from './menu.js'

test('parses TTY arrows, unicode clipboard arrows, and caret paste', () => {
  const keys = parseKeys('\x1b[A\x1b[B\u2191\u2193^[[A^[[B\x1bOA\r3')
  assert.deepEqual(keys.map((k) => k.name), [
    'up', 'down', 'up', 'down', 'up', 'down', 'up', 'enter', 'digit',
  ])
  assert.equal(keys.at(-1)?.digit, 3)
})

test('arrow reduction wraps and enter/digit select', () => {
  let state = { index: 0, selected: false, interrupt: false }
  state = reduceMenu(state, { name: 'down', raw: '' }, 3)
  assert.equal(state.index, 1)
  state = reduceMenu(state, { name: 'up', raw: '' }, 3)
  assert.equal(state.index, 0)
  state = reduceMenu(state, { name: 'up', raw: '' }, 3)
  assert.equal(state.index, 2)
  const picked = reduceMenu(state, { name: 'digit', digit: 1, raw: '1' }, 3)
  assert.equal(picked.index, 0)
  assert.equal(picked.selected, true)
  const enter = reduceMenu({ index: 1, selected: false, interrupt: false }, { name: 'enter', raw: '\r' }, 3)
  assert.equal(enter.selected, true)
  assert.equal(enter.index, 1)
})

test('menu render shows the cursor on the active option', () => {
  const text = renderMenu('Pick one', [
    { value: 'a', label: 'Kick the door' },
    { value: 'b', label: 'Loot the room' },
  ], 1)
  assert.match(text, /▸ 2\. Loot the room/)
  assert.match(text, /paste/)
})
