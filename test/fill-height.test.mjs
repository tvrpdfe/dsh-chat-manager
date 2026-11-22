/**
 * Decision-table test for the section's fill-height plan.
 *
 * Why this exists: the measurement itself needs a laid-out sidebar, so the
 * arithmetic — rounding, the floor, and the degenerate inputs — is pinned here
 * against the built bundle the client bundle uses.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_SECTION_MIN_HEIGHT, planSectionFillHeight } from '../lib/index.js'

const plan = (scrollportHeight, topInContent, minHeight = DEFAULT_SECTION_MIN_HEIGHT) =>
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

// The expected 160s below are intentional literals: they pin the documented
// floor's VALUE, so raising or lowering `DEFAULT_SECTION_MIN_HEIGHT` without
// deciding to will fail this table instead of silently moving every window.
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
