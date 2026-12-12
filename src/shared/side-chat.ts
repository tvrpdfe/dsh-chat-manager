/**
 * The side-chat registry — the Host-side record that turns one forked Session
 * into a side chat — plus the pure rules its routes, the prompt section, and the
 * browser half decide from.
 *
 * Why a registry and not a Session field. DSH's fork API copies the parent's
 * prefix into a child Session and stamps no lineage on it: the child has no
 * `parentSession`, no origin marker, and no hidden flag (verified against the
 * 0.2.2-rc.5 fork implementation). Nothing on the platform side can name the
 * parent a fork came from, and nothing can hide it. The registry is the one
 * place that remembers both facts, so the browser half can filter the child out
 * of the session pane and the Host can point the child's file I/O at the parent
 * chat's folder.
 *
 * The shape is deliberately additive: a Session may be registered only once, a
 * registration never moves to another parent, and `seq` is per parent. The next
 * number is the smallest one no live side chat of that parent holds, so closing
 * every side chat and opening another starts again at 1 — the number is a tab
 * label, not a durable identity.
 */

/** One registered side chat: which Session it is, whose it is, and its number. */
export interface SideChatEntry {
  /** The Session this side chat was forked for. */
  parentSessionId: string
  /** Per-parent number, held while this side chat lives. */
  seq: number
  /** Epoch ms the browser half registered it (diagnostics only). */
  createdAt: number
}

/** The registry as stored: child Session id → its entry. */
export type SideChatRegistry = Record<string, SideChatEntry>

/** One parsed registry file. */
export interface SideChatFileState {
  readonly sideChats: SideChatRegistry
}

/** File format version, so a future shape can be recognized instead of guessed. */
export const SIDE_CHAT_REGISTRY_VERSION = 1

/**
 * Read the registry out of a parsed file (or a route payload).
 *
 * The file is written by another Host process as well as this one, so a
 * malformed entry is dropped rather than trusted: an entry names a Session that
 * is hidden from the session pane, and hiding the wrong Session — or hiding one
 * with a `seq` that is not a number — would leave a row nobody can open.
 * @param value - the parsed `sideChats` record (or anything a caller has).
 * @returns the entries that are usable as they stand.
 */
export function readSideChatRegistry(value: unknown): SideChatRegistry {
  const registry: SideChatRegistry = {}
  if (typeof value !== 'object' || value === null) return registry
  for (const [childId, raw] of Object.entries(value as Record<string, unknown>)) {
    if (childId === '' || typeof raw !== 'object' || raw === null) continue
    const record = raw as Record<string, unknown>
    const parentSessionId = record.parentSessionId
    const seq = record.seq
    if (typeof parentSessionId !== 'string' || parentSessionId === '') continue
    if (typeof seq !== 'number' || !Number.isSafeInteger(seq) || seq < 1) continue
    const createdAt = typeof record.createdAt === 'number' && Number.isFinite(record.createdAt) ? record.createdAt : 0
    registry[childId] = { parentSessionId, seq, createdAt }
  }
  return registry
}

/**
 * Read a whole registry file.
 *
 * A file written by an older build may carry a `counters` map (the numbers are
 * no longer allocated from a high-water mark); it is ignored here, and the next
 * write drops it.
 * @param value - the parsed file object.
 * @returns the usable entries.
 */
export function readSideChatFileState(value: unknown): SideChatFileState {
  if (typeof value !== 'object' || value === null) return { sideChats: {} }
  const record = value as { sideChats?: unknown }
  return { sideChats: readSideChatRegistry(record.sideChats) }
}

/**
 * The parent a Session is registered under, or `undefined` when it is not a
 * side chat. This is the one lookup every other rule goes through.
 * @param registry - the current registry.
 * @param sessionId - the Session to test.
 * @returns the parent Session id.
 */
export function sideChatParentOf(registry: SideChatRegistry, sessionId: string): string | undefined {
  return Object.hasOwn(registry, sessionId) ? registry[sessionId]?.parentSessionId : undefined
}

/** Whether a Session is a registered side chat. */
export function isSideChat(registry: SideChatRegistry, sessionId: string): boolean {
  return sideChatParentOf(registry, sessionId) !== undefined
}

/**
 * The next number for a parent's side chats: the smallest positive integer no
 * live side chat of that parent holds.
 *
 * A closed side chat's entry is deleted, so its number becomes free again. The
 * number is a label ("侧边聊天 3") for the tabs that are open, not a durable
 * identity for a temporary conversation; the durable identity is the child
 * Session id in the entry key.
 * @param state - the current entries.
 * @param parentSessionId - the parent whose number series is read.
 * @returns the smallest free number, at least 1.
 */
export function nextSideChatSeq(state: SideChatFileState, parentSessionId: string): number {
  const taken = new Set<number>()
  for (const entry of Object.values(state.sideChats)) {
    if (entry.parentSessionId === parentSessionId) taken.add(entry.seq)
  }
  let seq = 1
  while (taken.has(seq)) seq += 1
  return seq
}

/** Why a registration was refused. Every case is a caller mistake, never a user one. */
export type SideChatRegisterRefusal =
  /** No stored Session carries the parent id. */
  | 'missing-parent'
  /** No stored Session carries the child id. */
  | 'missing-child'
  /** The named parent is itself a side chat: side chats do not nest. */
  | 'parent-is-side-chat'
  /** The child is already registered under another parent. */
  | 'child-registered-elsewhere'
  /** The child and the parent are the same Session: a Session cannot fork itself. */
  | 'child-is-parent'

/** What one registration request resolves to. */
export type SideChatRegisterPlan =
  | {
    readonly ok: true
    /** The number this side chat is known by (an existing one when it was already registered). */
    readonly seq: number
    /** The entry to store; identical to the stored one when `alreadyRegistered`. */
    readonly entry: SideChatEntry
    /** The child was already registered under this parent, so nothing needs writing. */
    readonly alreadyRegistered: boolean
  }
  | { readonly ok: false; readonly reason: SideChatRegisterRefusal }

/** One registration request, with the facts the Host resolved before planning. */
export interface SideChatRegisterRequest {
  /** The forked Session. */
  readonly childId: string
  /** The Session it was forked from. */
  readonly parentSessionId: string
  /** The registry as read from disk. */
  readonly state: SideChatFileState
  /** Whether the Host stores a Session with the parent id. */
  readonly parentExists: boolean
  /** Whether the Host stores a Session with the child id. */
  readonly childExists: boolean
  /** Epoch ms for a new entry's `createdAt`. */
  readonly now: number
}

/**
 * Decide one registration.
 *
 * Idempotency is a requirement, not a convenience: a caller may retry the
 * route after a lost response, and a second successful call must answer the
 * same number instead of refusing or renumbering the side chat the user is
 * already looking at.
 * @param request - the ids, the current registry, and what the Host knows exists.
 * @returns the entry to store, or why the request is refused.
 */
export function planSideChatRegistration(request: SideChatRegisterRequest): SideChatRegisterPlan {
  const { childId, parentSessionId, state, parentExists, childExists, now } = request
  // A self-entry is not merely useless: the cascade reads it as "delete this child
  // before the parent", re-enters the delete route for the same id, and recurses
  // until the stack dies, so the Session can never be deleted at all.
  if (childId === parentSessionId) return { ok: false, reason: 'child-is-parent' }
  if (!parentExists) return { ok: false, reason: 'missing-parent' }
  if (!childExists) return { ok: false, reason: 'missing-child' }
  const existing = Object.hasOwn(state.sideChats, childId) ? state.sideChats[childId] : undefined
  if (existing !== undefined) {
    return existing.parentSessionId === parentSessionId
      ? { ok: true, seq: existing.seq, entry: existing, alreadyRegistered: true }
      : { ok: false, reason: 'child-registered-elsewhere' }
  }
  if (isSideChat(state.sideChats, parentSessionId)) return { ok: false, reason: 'parent-is-side-chat' }
  const seq = nextSideChatSeq(state, parentSessionId)
  return { ok: true, seq, entry: { parentSessionId, seq, createdAt: now }, alreadyRegistered: false }
}

/**
 * The ids of one parent's registered side chats, in number order.
 * @param registry - the current registry.
 * @param parentSessionId - the parent Session.
 * @returns the child Session ids, ascending by `seq`.
 */
export function sideChatChildIds(registry: SideChatRegistry, parentSessionId: string): string[] {
  return Object.entries(registry)
    .filter(([, entry]) => entry.parentSessionId === parentSessionId)
    .sort((a, b) => a[1].seq - b[1].seq)
    .map(([childId]) => childId)
}

/**
 * The chat folder that governs one Session's file I/O.
 *
 * A side chat is a fork of a chat: it inherits the parent's `cwd` (the dated
 * folder) and receives prompts as `source.kind === 'user'`, exactly like a chat
 * of its own. It must not mint a chat folder of its own — the folder is the
 * chat's container, and a temporary conversation is not a chat — so its files
 * belong in the parent's folder. The hop is one: a registered parent is a
 * normal Session, and a parent without a folder falls through to the same "no
 * guidance" answer a folder-less chat gets.
 * @param sessionId - the Session whose prompt is being assembled.
 * @param parentOf - the registry lookup.
 * @param folderOf - the chat-folder registry lookup.
 * @returns the folder to name, or `undefined` for none.
 */
export function sideChatFolderOf(
  sessionId: string,
  parentOf: (sessionId: string) => string | undefined,
  folderOf: (sessionId: string) => string | undefined,
): string | undefined {
  const own = folderOf(sessionId)
  if (own !== undefined) return own
  const parentSessionId = parentOf(sessionId)
  return parentSessionId === undefined ? undefined : folderOf(parentSessionId)
}
