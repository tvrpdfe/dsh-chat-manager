/**
 * Decision-table test for the section's fill-height plan.
 *
 * Why this exists: the measurement itself needs a laid-out sidebar, so the
 * arithmetic — rounding, the floor, and the degenerate inputs — is pinned here
 * against the built bundle the client bundle uses.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { planSectionFillHeight } from '../lib/index.js'

const plan = (scrollportHeight, topInContent, minHeight = 160) =>
  planSectionFillHeight({ scrollportHeight, topInContent, minHeight })

test('plans the remaining scrollport space below the section top', () => {
  assert.equal(plan(800, 100), 700)
  assert.equal(plan(1106, 118), 988)
})

test('rounds down so the section never overflows the scrollport', () => {
  assert.equal(plan(800.9, 100.9), 700)
  assert.equal(plan(800, 100.1), 699)
  assert.equal(plan(799.5, 100), 699)
})

test('clamps a degenerate or scrolled-past remainder to the floor', () => {
  assert.equal(plan(100, 500), 160)
  assert.equal(plan(160, 0), 160)
  assert.equal(plan(0, 0), 160)
})

test('honours a caller-supplied floor, including one above the remainder', () => {
  assert.equal(plan(400, 300, 120), 120)
  assert.equal(plan(400, 100, 320), 320)
  assert.equal(plan(400, 100, 0), 300)
})

test('a negative top in content coordinates still plans from the given space', () => {
  assert.equal(plan(600, -50), 650)
  assert.equal(plan(600, -500), 1100)
})