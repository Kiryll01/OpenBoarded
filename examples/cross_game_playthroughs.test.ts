import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runSurvey } from './cross_game_playthroughs.js'

test('all five survey packs plus dungeon finish a seeded bot playthrough', () => {
  const rows = runSurvey()
  for (const row of rows) {
    assert.equal(row.ended, true, `${row.pack} did not end`)
    assert.ok(row.decisions > 0, `${row.pack} made no decisions`)
    assert.ok(row.beats.length >= 1, `${row.pack} missed all beats: ${row.beats.join(',')}`)
  }
})
