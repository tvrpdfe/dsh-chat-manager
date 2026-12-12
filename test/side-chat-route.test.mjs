/**
 * Route-level tests for the side-chat registry.
 *
 * The registry is Host state behind `/api/chat-manager/*`, so its contract is
 * only observable through the routes that write and read it — and through the
 * delete route that must clean it up. This file drives the built bundle with a
 * fake ctx, the same way `delete-route.test.mjs` does, over throwaway
 * `DSH_CHAT_MANAGER_ROOT` / `DSH_HOME` directories so nothing touches the real
 * home.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { apply } from '../lib/index.js'

/** A fake `res` that records the status and JSON body the route answered. */
function fakeRes() {
  const out = { status: 0, body: undefined }
  return {
    writeHead(status) { out.status = status },
    end(text) { out.body = text === undefined ? undefined : JSON.parse(text) },
    out,
  }
}

/** A fake `req` whose async iteration yields one JSON body. */
function fakeReq(body) {
  return {
    async *[Symbol.asyncIterator]() {
      yield Buffer.from(JSON.stringify(body ?? {}))
    },
  }
}

/** One stored-session snapshot with an artifact path under the throwaway root. */
function snapshotOf(sessionId, root, withArtifact = true) {
  if (!withArtifact) {
    // A stored Session the Host cannot map to a log: the artifact-resolution
    // stage fails for it, which is how the cascade's fail-closed rule is driven.
    return { header: { id: sessionId, cwd: 'C:/workspace' }, revision: 1 }
  }
  const dir = path.join(root, 'logs', sessionId)
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, 'session.v4.jsonl.zstd')
  fs.writeFileSync(file, 'log-bytes')
  return { header: { id: sessionId, cwd: 'C:/workspace' }, revision: 1, location: { kind: 'jsonl', path: file } }
}

/**
 * Boot one Host (one `apply`) over the throwaway chat root and home.
 * @param options - the stored Sessions this Host reports and its chat sessions.
 * @returns the route table, the recorded calls, and a restore hook.
 */
function boot(options) {
  const routes = new Map()
  const calls = { detach: [], unpin: [], unarchive: [], parallel: [] }
  const snapshots = options.snapshots ?? []
  const ctx = {
    get: () => undefined,
    webServer: { register: (route) => { routes.set(route.path, route) } },
    effect: (fn) => { fn(); return () => {} },
    on: () => () => {},
    systemPrompt: { section: () => ({}) },
    workspaceRegistry: {
      list: () => [],
      resolveByPath: async () => undefined,
      create: async () => { throw new Error('unused') },
      unarchiveSession: async (sessionId) => { calls.unarchive.push(sessionId) },
      unpinSession: async (sessionId) => { calls.unpin.push(sessionId) },
    },
    storageDomain: { get: () => undefined },
    sessionPersistence: {
      list: async () => snapshots,
      stat: async (id) => snapshots.find(entry => entry.header.id === id),
      flush: async () => {},
      locate: () => undefined,
    },
    sessionQuery: {
      listSessions: async () => options.chatSessions ?? [],
      readTitleSnapshots: async (ids) => ids.map(sessionId => ({
        sessionId,
        status: 'fulfilled',
        value: { title: { title: options.titles?.[sessionId] ?? '', updatedAt: 1 } },
      })),
      searchSessions: async () => ({ items: [] }),
    },
    llm: { stream: async function* () {} },
    agentDefaultModel: { currentSelection: () => null },
  }
  if (options.waterfall !== undefined) ctx.waterfall = options.waterfall
  ctx.parallel = options.parallel ?? (async (_name, request) => { calls.parallel.push(request.sessionId) })
  apply(ctx)
  return {
    calls,
    async call(routePath, body) {
      const route = routes.get(routePath)
      assert.ok(route !== undefined, `${routePath} must be registered`)
      const res = fakeRes()
      await route.handler(fakeReq(body), res)
      return res.out
    },
  }
}

/** Two throwaway directories (chat root, DSH home) plus their cleanup and env restore. */
function fixture(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-cm-sidechat-'))
  const root = path.join(base, 'chat-root')
  const home = path.join(base, 'home')
  fs.mkdirSync(root, { recursive: true })
  fs.mkdirSync(home, { recursive: true })
  const previousRoot = process.env.DSH_CHAT_MANAGER_ROOT
  const previousHome = process.env.DSH_HOME
  process.env.DSH_CHAT_MANAGER_ROOT = root
  process.env.DSH_HOME = home
  t.after(() => {
    if (previousRoot === undefined) delete process.env.DSH_CHAT_MANAGER_ROOT
    else process.env.DSH_CHAT_MANAGER_ROOT = previousRoot
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    fs.rmSync(base, { recursive: true, force: true })
  })
  const file = path.join(home, 'dsh-chat-manager', 'side-chats.json')
  return { root, home, file, read: () => JSON.parse(fs.readFileSync(file, 'utf8')).sideChats }
}

/** The stored Sessions a registration needs: a parent and two forked children. */
function forkFixture(t) {
  const paths = fixture(t)
  const snapshots = [
    snapshotOf('sess-parent', paths.root),
    snapshotOf('sess-child', paths.root),
    snapshotOf('sess-child-2', paths.root),
  ]
  return { ...paths, snapshots }
}

test('a fresh fork is registered, numbered, and reported by /state', async (t) => {
  const { snapshots, read, file } = forkFixture(t)
  const host = boot({ snapshots })
  const registered = await host.call('/api/chat-manager/register-side-chat', {
    childSessionId: 'sess-child', parentSessionId: 'sess-parent',
  })
  assert.equal(registered.status, 200)
  assert.equal(registered.body.seq, 1)
  assert.equal(registered.body.alreadyRegistered, false)
  assert.deepEqual(read(), { 'sess-child': { parentSessionId: 'sess-parent', seq: 1, createdAt: read()['sess-child'].createdAt } })
  assert.ok(fs.existsSync(file))

  const state = await host.call('/api/chat-manager/state', {})
  assert.equal(state.status, 200)
  assert.equal(state.body.sideChats['sess-child'].parentSessionId, 'sess-parent')
  assert.equal(state.body.sideChats['sess-child'].seq, 1)
})

test('registering twice is idempotent, and a second child continues the numbering', async (t) => {
  const { snapshots, read } = forkFixture(t)
  const host = boot({ snapshots })
  await host.call('/api/chat-manager/register-side-chat', { childSessionId: 'sess-child', parentSessionId: 'sess-parent' })
  const again = await host.call('/api/chat-manager/register-side-chat', {
    childSessionId: 'sess-child', parentSessionId: 'sess-parent',
  })
  assert.equal(again.status, 200)
  assert.equal(again.body.seq, 1)
  assert.equal(again.body.alreadyRegistered, true)

  const second = await host.call('/api/chat-manager/register-side-chat', {
    childSessionId: 'sess-child-2', parentSessionId: 'sess-parent',
  })
  assert.equal(second.body.seq, 2)
  assert.deepEqual(Object.keys(read()).sort(), ['sess-child', 'sess-child-2'])
})

test('the route refuses a parent or a child the Host does not store', async (t) => {
  const { snapshots } = forkFixture(t)
  const host = boot({ snapshots })
  const missingParent = await host.call('/api/chat-manager/register-side-chat', {
    childSessionId: 'sess-child', parentSessionId: 'sess-nope',
  })
  assert.equal(missingParent.status, 400)
  assert.equal(missingParent.body.reason, 'missing-parent')

  const missingChild = await host.call('/api/chat-manager/register-side-chat', {
    childSessionId: 'sess-nope', parentSessionId: 'sess-parent',
  })
  assert.equal(missingChild.status, 400)
  assert.equal(missingChild.body.reason, 'missing-child')

  const missingIds = await host.call('/api/chat-manager/register-side-chat', {})
  assert.equal(missingIds.status, 400)
})

test('a fresh child of a side chat is refused because side chats do not nest', async (t) => {
  const paths = fixture(t)
  const snapshots = [
    snapshotOf('sess-parent', paths.root),
    snapshotOf('sess-child', paths.root),
    snapshotOf('sess-grandchild', paths.root),
  ]
  const host = boot({ snapshots })
  await host.call('/api/chat-manager/register-side-chat', { childSessionId: 'sess-child', parentSessionId: 'sess-parent' })
  const nested = await host.call('/api/chat-manager/register-side-chat', {
    childSessionId: 'sess-grandchild', parentSessionId: 'sess-child',
  })
  assert.equal(nested.status, 400)
  assert.equal(nested.body.reason, 'parent-is-side-chat')
  assert.deepEqual(Object.keys(paths.read()), ['sess-child'])
})

test('a child already registered under another parent is refused', async (t) => {
  const paths = fixture(t)
  const snapshots = [
    snapshotOf('sess-parent', paths.root),
    snapshotOf('sess-other-parent', paths.root),
    snapshotOf('sess-child', paths.root),
  ]
  const host = boot({ snapshots })
  await host.call('/api/chat-manager/register-side-chat', { childSessionId: 'sess-child', parentSessionId: 'sess-parent' })
  const moved = await host.call('/api/chat-manager/register-side-chat', {
    childSessionId: 'sess-child', parentSessionId: 'sess-other-parent',
  })
  assert.equal(moved.status, 400)
  assert.equal(moved.body.reason, 'child-registered-elsewhere')
  assert.equal(paths.read()['sess-child'].parentSessionId, 'sess-parent')
})

test('a Session cannot be registered as its own side chat', async (t) => {
  const { snapshots, file } = forkFixture(t)
  const host = boot({ snapshots })
  const self = await host.call('/api/chat-manager/register-side-chat', {
    childSessionId: 'sess-parent', parentSessionId: 'sess-parent',
  })
  assert.equal(self.status, 400)
  assert.equal(self.body.reason, 'child-is-parent')
  assert.equal(fs.existsSync(file), false, 'a refused registration must not create the registry')
})

test('two Hosts over one home keep both registrations', async (t) => {
  const { snapshots, read } = forkFixture(t)
  const web = boot({ snapshots })
  const desktop = boot({ snapshots })
  // The desktop Host booted first and read nothing; both Hosts then write at
  // the same time, and each write's fresh read must merge rather than replace
  // (the file stamp check retries a write whose basis went stale).
  const [first, second] = await Promise.all([
    web.call('/api/chat-manager/register-side-chat', { childSessionId: 'sess-child', parentSessionId: 'sess-parent' }),
    desktop.call('/api/chat-manager/register-side-chat', { childSessionId: 'sess-child-2', parentSessionId: 'sess-parent' }),
  ])
  assert.equal(first.status, 200)
  assert.equal(second.status, 200)
  assert.deepEqual([first.body.seq, second.body.seq].sort(), [1, 2], 'each Host must get a distinct number')
  assert.deepEqual(Object.keys(read()).sort(), ['sess-child', 'sess-child-2'])
})

test('deleting a Session removes its registration, and an unregistered delete writes nothing', async (t) => {
  const paths = fixture(t)
  const snapshots = [
    snapshotOf('sess-parent', paths.root),
    snapshotOf('sess-child', paths.root),
    snapshotOf('sess-plain', paths.root),
  ]
  const host = boot({ snapshots })
  await host.call('/api/chat-manager/register-side-chat', { childSessionId: 'sess-child', parentSessionId: 'sess-parent' })
  const before = fs.readFileSync(paths.file, 'utf8')
  const deletedPlain = await host.call('/api/chat-manager/delete-session', { sessionId: 'sess-plain' })
  assert.equal(deletedPlain.status, 200)
  assert.equal(fs.readFileSync(paths.file, 'utf8'), before, 'an unrelated delete must not rewrite the registry')

  const deletedChild = await host.call('/api/chat-manager/delete-session', { sessionId: 'sess-child' })
  assert.equal(deletedChild.status, 200)
  assert.deepEqual(paths.read(), {})
})

test('a registry naming a Session as its own side chat still deletes it', async (t) => {
  const paths = fixture(t)
  const snapshots = [snapshotOf('sess-parent', paths.root)]
  // A hand-edited file can reach a shape the registration route refuses. The
  // cascade must not treat it as "delete the child first", which would re-enter
  // the route with the same id and recurse until the stack dies.
  fs.mkdirSync(path.dirname(paths.file), { recursive: true })
  fs.writeFileSync(paths.file, JSON.stringify({
    version: 1,
    sideChats: { 'sess-parent': { parentSessionId: 'sess-parent', seq: 1, createdAt: 0 } },
  }), 'utf8')
  const host = boot({ snapshots })
  const deleted = await host.call('/api/chat-manager/delete-session', { sessionId: 'sess-parent' })
  assert.equal(deleted.status, 200)
  assert.equal(deleted.body.deletedSideChatIds, undefined)
  assert.deepEqual(paths.read(), {}, 'the stale self-entry must be cleaned up with the Session')
  assert.equal(fs.existsSync(path.join(paths.root, 'logs', 'sess-parent')), false)
})

test('a corrupt registry is quarantined, then rebuilt from the registration', async (t) => {
  const { snapshots, file, read } = forkFixture(t)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, '{ this is not json', 'utf8')
  const host = boot({ snapshots })
  const registered = await host.call('/api/chat-manager/register-side-chat', {
    childSessionId: 'sess-child', parentSessionId: 'sess-parent',
  })
  assert.equal(registered.status, 200)
  assert.deepEqual(read(), { 'sess-child': { parentSessionId: 'sess-parent', seq: 1, createdAt: read()['sess-child'].createdAt } })
  const quarantined = fs.readdirSync(path.dirname(file)).filter(name => name.startsWith('side-chats.json.corrupt-'))
  assert.equal(quarantined.length, 1)
  assert.equal(fs.readFileSync(path.join(path.dirname(file), quarantined[0]), 'utf8'), '{ this is not json')
})

test('chat search answers with chats only: a registered side chat never matches', async (t) => {
  const paths = fixture(t)
  const chatCwd = path.join(paths.root, '2026-01-01')
  const snapshots = [snapshotOf('sess-parent', paths.root), snapshotOf('sess-child', paths.root)]
  const host = boot({
    snapshots,
    chatSessions: [
      { header: { id: 'sess-parent', cwd: chatCwd } },
      { header: { id: 'sess-child', cwd: chatCwd } },
      { header: { id: 'sess-plain', cwd: chatCwd } },
    ],
    titles: { 'sess-parent': 'quiet fox', 'sess-child': 'quiet fox', 'sess-plain': 'quiet fox' },
  })
  await host.call('/api/chat-manager/register-side-chat', { childSessionId: 'sess-child', parentSessionId: 'sess-parent' })
  const found = await host.call('/api/chat-manager/search-chats', { query: 'quiet' })
  assert.equal(found.status, 200)
  assert.deepEqual(found.body.items.map(item => item.sessionId).sort(), ['sess-parent', 'sess-plain'])
})

test('a closed side chat’s number is handed to the next one', async (t) => {
  const paths = fixture(t)
  const snapshots = [
    snapshotOf('sess-parent', paths.root),
    snapshotOf('sess-child', paths.root),
    snapshotOf('sess-child-2', paths.root),
    snapshotOf('sess-child-3', paths.root),
  ]
  const host = boot({ snapshots })
  await host.call('/api/chat-manager/register-side-chat', { childSessionId: 'sess-child', parentSessionId: 'sess-parent' })
  await host.call('/api/chat-manager/register-side-chat', { childSessionId: 'sess-child-2', parentSessionId: 'sess-parent' })
  assert.equal((await host.call('/api/chat-manager/delete-session', { sessionId: 'sess-child' })).status, 200)

  const reused = await host.call('/api/chat-manager/register-side-chat', {
    childSessionId: 'sess-child-3', parentSessionId: 'sess-parent',
  })
  assert.equal(reused.status, 200)
  assert.equal(reused.body.seq, 1, 'the freed number must be reused, not continued past')
  assert.deepEqual(Object.keys(paths.read()).sort(), ['sess-child-2', 'sess-child-3'])
})

test('a side chat whose log cannot be resolved fails the whole delete and keeps the parent', async (t) => {
  const paths = fixture(t)
  const snapshots = [
    snapshotOf('sess-parent', paths.root),
    snapshotOf('sess-child', paths.root, false),
  ]
  const host = boot({ snapshots })
  await host.call('/api/chat-manager/register-side-chat', { childSessionId: 'sess-child', parentSessionId: 'sess-parent' })

  const refused = await host.call('/api/chat-manager/delete-session', { sessionId: 'sess-parent' })
  assert.equal(refused.status, 500, JSON.stringify(refused.body))
  // Fail-closed: the parent's log and both registrations are still there, so a
  // retry after the Host can map the child's log continues where this stopped.
  assert.equal(fs.existsSync(path.join(paths.root, 'logs', 'sess-parent')), true)
  assert.deepEqual(Object.keys(paths.read()), ['sess-child'])
})

test('deleting a parent takes its side chats with it and names them in the answer', async (t) => {
  const { snapshots, root, read } = forkFixture(t)
  const host = boot({ snapshots })
  await host.call('/api/chat-manager/register-side-chat', { childSessionId: 'sess-child', parentSessionId: 'sess-parent' })
  await host.call('/api/chat-manager/register-side-chat', { childSessionId: 'sess-child-2', parentSessionId: 'sess-parent' })

  const res = await host.call('/api/chat-manager/delete-session', { sessionId: 'sess-parent' })
  assert.equal(res.status, 200)
  assert.deepEqual(res.body.deletedSideChatIds.sort(), ['sess-child', 'sess-child-2'])
  // Both artifacts and both registrations are gone: nothing hidden survives the
  // parent that was their only way into the UI.
  for (const id of ['sess-parent', 'sess-child', 'sess-child-2']) {
    assert.equal(fs.existsSync(path.join(root, 'logs', id)), false, `${id} log must be removed`)
  }
  assert.deepEqual(read(), {})
})

test('a side chat’s running work refuses the whole delete, and the parent is untouched', async (t) => {
  const { snapshots, root } = forkFixture(t)
  const host = boot({
    snapshots,
    waterfall: async (_name, request) => (request.sessionId === 'sess-child' ? [{ kind: 'turn' }] : []),
  })
  await host.call('/api/chat-manager/register-side-chat', { childSessionId: 'sess-child', parentSessionId: 'sess-parent' })

  const refused = await host.call('/api/chat-manager/delete-session', { sessionId: 'sess-parent' })
  assert.equal(refused.status, 409)
  assert.deepEqual(refused.body.activity, [{ kind: 'turn' }])
  // Fail-closed: the log, the parent's and the child's, is still there.
  assert.equal(fs.existsSync(path.join(root, 'logs', 'sess-parent')), true)
  assert.equal(fs.existsSync(path.join(root, 'logs', 'sess-child')), true)
  assert.deepEqual(fs.readdirSync(path.join(root, 'logs')).sort(), ['sess-child', 'sess-child-2', 'sess-parent'])
})

test('a confirmed stop covers the parent and its side chats, then deletes them all', async (t) => {
  const { snapshots, root, read } = forkFixture(t)
  const stopped = new Set()
  const stopCalls = []
  const host = boot({
    snapshots,
    waterfall: async (_name, request) => (stopped.has(request.sessionId) ? [] : [{ kind: 'turn' }]),
    parallel: async (_name, request) => { stopped.add(request.sessionId); stopCalls.push(request.sessionId) },
  })
  await host.call('/api/chat-manager/register-side-chat', { childSessionId: 'sess-child', parentSessionId: 'sess-parent' })

  const res = await host.call('/api/chat-manager/delete-session', { sessionId: 'sess-parent', stopActivity: true })
  assert.equal(res.status, 200)
  assert.deepEqual(stopCalls.sort(), ['sess-child', 'sess-parent'])
  assert.deepEqual(res.body.deletedSideChatIds, ['sess-child'])
  assert.equal(fs.existsSync(path.join(root, 'logs', 'sess-parent')), false)
  assert.equal(fs.existsSync(path.join(root, 'logs', 'sess-child')), false)
  assert.deepEqual(read(), {})
})
