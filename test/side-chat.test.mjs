/**
 * Decision tables for the side-chat registry (`src/shared/side-chat.ts`).
 *
 * The registry is the only thing that tells a side chat from an ordinary forked
 * Session — the platform stamps no lineage on a fork — so these rules are pinned
 * here rather than inferred from a live Host: what a usable entry is, how a
 * number is allocated, which registration a route must refuse, and which chat
 * folder a side chat's prompt names.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  chatFolderStateFor,
  isSideChat, nextSideChatSeq, planSideChatRegistration, readSideChatFileState, readSideChatRegistry,
  sideChatChildIds, sideChatFolderOf, sideChatParentOf,
} from '../lib/index.js'

/** One registry entry. */
function entry(parentSessionId, seq, createdAt = 1000) {
  return { parentSessionId, seq, createdAt }
}

/** A file state from entries. */
function state(sideChats = {}) {
  return { sideChats }
}

/** The request shape `planSideChatRegistration` takes, with sane defaults. */
function request(overrides = {}) {
  return {
    childId: 'sess-child',
    parentSessionId: 'sess-parent',
    state: state(),
    parentExists: true,
    childExists: true,
    now: 4242,
    ...overrides,
  }
}

test('an entry names a child, a parent, and a number; anything else is dropped', () => {
  const registry = readSideChatRegistry({
    'sess-a': entry('sess-parent', 1),
    'sess-b': { parentSessionId: 'sess-parent' },
    'sess-c': { parentSessionId: '', seq: 2 },
    'sess-d': { parentSessionId: 'sess-parent', seq: 0 },
    'sess-e': { parentSessionId: 'sess-parent', seq: 1.5 },
    'sess-f': { parentSessionId: 'sess-parent', seq: 3 },
    '': entry('sess-parent', 4),
    'sess-g': null,
  })
  assert.deepEqual(Object.keys(registry).sort(), ['sess-a', 'sess-f'])
  // A missing createdAt reads as "unknown", never as undefined on the wire.
  assert.deepEqual(registry['sess-f'], { parentSessionId: 'sess-parent', seq: 3, createdAt: 0 })
  assert.deepEqual(readSideChatRegistry(undefined), {})
  assert.deepEqual(readSideChatRegistry('nonsense'), {})
})

test('a number is the smallest its parent does not hold, per parent', () => {
  const registry = {
    'sess-a': entry('sess-parent', 1),
    'sess-b': entry('sess-parent', 7),
    'sess-c': entry('sess-other', 3),
  }
  assert.equal(nextSideChatSeq(state(registry), 'sess-parent'), 2)
  assert.equal(nextSideChatSeq(state(registry), 'sess-other'), 1)
  assert.equal(nextSideChatSeq(state(registry), 'sess-unused'), 1)
  // Closed side chats free their number: the label belongs to the tabs that are
  // open, not to a durable identity. Closing every side chat restarts at 1.
  assert.equal(nextSideChatSeq(state({ 'sess-b': entry('sess-parent', 7) }), 'sess-parent'), 1)
  assert.equal(nextSideChatSeq(state({}), 'sess-parent'), 1)
  // A gap is filled before a larger number is handed out.
  assert.equal(nextSideChatSeq(state({ 'sess-a': entry('sess-parent', 1), 'sess-b': entry('sess-parent', 3) }), 'sess-parent'), 2)
})

test('the file state reads entries and ignores a legacy counters map', () => {
  const parsed = readSideChatFileState({
    version: 1,
    sideChats: { 'sess-a': entry('sess-parent', 2) },
    counters: { 'sess-parent': 5 },
  })
  assert.deepEqual(Object.keys(parsed.sideChats), ['sess-a'])
  assert.equal(parsed.counters, undefined)
  assert.deepEqual(readSideChatFileState(undefined), { sideChats: {} })
})

test('the parent lookup is the one identity every other rule reads', () => {
  const registry = { 'sess-a': entry('sess-parent', 1) }
  assert.equal(sideChatParentOf(registry, 'sess-a'), 'sess-parent')
  assert.equal(sideChatParentOf(registry, 'sess-parent'), undefined)
  assert.equal(isSideChat(registry, 'sess-a'), true)
  assert.equal(isSideChat(registry, 'sess-parent'), false)
  // A registry key that collides with Object.prototype is not a registration.
  assert.equal(sideChatParentOf({}, 'constructor'), undefined)
})

test('a registration of two sessions exists and is refused none of them', () => {
  const plan = planSideChatRegistration(request())
  assert.deepEqual(plan, {
    ok: true,
    seq: 1,
    entry: { parentSessionId: 'sess-parent', seq: 1, createdAt: 4242 },
    alreadyRegistered: false,
  })
  const second = planSideChatRegistration(request({ childId: 'sess-child-2', state: state({ 'sess-child': entry('sess-parent', 1) }) }))
  assert.equal(second.ok, true)
  assert.equal(second.seq, 2)
})

test('registering the same child again answers its number instead of renumbering it', () => {
  const existing = entry('sess-parent', 3)
  const plan = planSideChatRegistration(request({ state: state({ 'sess-child': existing }) }))
  assert.equal(plan.ok, true)
  assert.equal(plan.seq, 3)
  assert.equal(plan.alreadyRegistered, true)
  assert.deepEqual(plan.entry, existing)
})

test('the caller mistakes are refused, with no write planned', () => {
  assert.deepEqual(planSideChatRegistration(request({ parentExists: false })), { ok: false, reason: 'missing-parent' })
  assert.deepEqual(planSideChatRegistration(request({ childExists: false })), { ok: false, reason: 'missing-child' })
  // A side chat has no side chats of its own.
  assert.deepEqual(
    planSideChatRegistration(request({ parentSessionId: 'sess-grandchild', state: state({ 'sess-grandchild': entry('sess-parent', 1) }) })),
    { ok: false, reason: 'parent-is-side-chat' },
  )
  // A registered side chat never moves to another parent.
  assert.deepEqual(
    planSideChatRegistration(request({ state: state({ 'sess-child': entry('sess-elsewhere', 1) }) })),
    { ok: false, reason: 'child-registered-elsewhere' },
  )
  // A Session cannot be its own side chat: the cascade would re-enter the
  // delete route for the same id and never delete anything.
  assert.deepEqual(
    planSideChatRegistration(request({ childId: 'sess-parent' })),
    { ok: false, reason: 'child-is-parent' },
  )
  assert.deepEqual(
    planSideChatRegistration(request({ childId: 'sess-parent', childExists: false })),
    { ok: false, reason: 'child-is-parent' },
  )
})

test("a parent's side chats are listed by number, not by file order", () => {
  const registry = {
    'sess-late': entry('sess-parent', 3),
    'sess-first': entry('sess-parent', 1),
    'sess-other': entry('sess-other', 1),
    'sess-mid': entry('sess-parent', 2),
  }
  assert.deepEqual(sideChatChildIds(registry, 'sess-parent'), ['sess-first', 'sess-mid', 'sess-late'])
  assert.deepEqual(sideChatChildIds(registry, 'sess-nobody'), [])
})

test('a side chat names its parent chat folder, and a folder-less parent names none', () => {
  const parentOf = (id) => (id === 'sess-child' ? 'sess-parent' : undefined)
  const folders = { 'sess-parent': 'C:\\chats\\2026-01-01\\quiet-fox' }
  const folderOf = (id) => folders[id]
  assert.equal(sideChatFolderOf('sess-child', parentOf, folderOf), folders['sess-parent'])
  // One hop only: a parent that is itself unknown names nothing.
  assert.equal(sideChatFolderOf('sess-child', () => 'sess-missing', folderOf), undefined)
  // A Session with its own folder keeps it — the hop never overrides a chat.
  assert.equal(sideChatFolderOf('sess-parent', parentOf, folderOf), folders['sess-parent'])
  // A side chat whose parent has no folder yet falls through to no guidance.
  assert.equal(sideChatFolderOf('sess-child', parentOf, () => undefined), undefined)
  // An ordinary Session is untouched by the side-chat rule.
  assert.equal(sideChatFolderOf('sess-plain', parentOf, folderOf), undefined)
})

test("the prompt section for a side chat is the parent's folder, ready (not pending)", () => {
  const parentOf = (id) => (id === 'sess-child' ? 'sess-parent' : undefined)
  const folders = { 'sess-parent': 'C:\\chats\\2026-01-01\\quiet-fox' }
  const folderOf = (id) => folders[id]
  // The Host wires these three exactly this way before handing the state to
  // `chatFolderSectionText`; a side chat must never report `pending`, because it
  // is not waiting for a slug of its own.
  const stateFor = (sessionId) => chatFolderStateFor(
    { id: sessionId },
    (id) => sideChatFolderOf(id, parentOf, folderOf),
    () => true,
  )
  assert.deepEqual(stateFor('sess-child'), { kind: 'folder', folder: folders['sess-parent'] })
  assert.deepEqual(stateFor('sess-parent'), { kind: 'folder', folder: folders['sess-parent'] })
  // A folder-less parent falls through to no guidance; a side chat never starts
  // its own slug, so nothing is ever pending for it.
  assert.deepEqual(chatFolderStateFor(
    { id: 'sess-child' },
    (id) => sideChatFolderOf(id, () => 'sess-parent', () => undefined),
    () => false,
  ), { kind: 'none' })
})
