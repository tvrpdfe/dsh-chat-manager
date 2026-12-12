/**
 * Side-chat runtime: the module state the tab bodies, the row-menu entry, and
 * the selection surface share, plus the one creation flow they all call.
 *
 * Why module state instead of props: the right Sidebar's tab bodies are
 * rendered from a slot far from the plugin's client entry, and the selection
 * surface is rendered by the platform's chat view. Both need the same two
 * services (the Session Controller for the fork, the Sidebar for the open) and
 * neither receives them from its registration. Wiring them once here is what
 * keeps every entry on one behavior — a second entry that re-implemented
 * "fork then register then open" is exactly how two entries drift apart.
 */
import type { ISessions } from '@deepseek-ai/dsh-api-session-controller/client'
import type { ISidebarRight } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import {
  beginSideChatFork, chatStateSource, clearPendingSideChat, deleteSessionOnce, endSideChatFork,
  markPendingSideChat, refreshChatState, rpcPost,
} from '../addon/chat-runtime.ts'
import type { RowToast } from '../contract/slots.ts'
import type { WorkspaceKey } from '../locales.ts'
import { sideChatAddress, parseSideChatAddress } from './address.ts'

/** The two fields of one committed right-Sidebar tab this module reads. */
export interface SidebarTabRef {
  /** The tab's stable id (the address the plugin closes it by). */
  readonly id: string
  /** The persisted address (`contentId`) that names the side chat. */
  readonly contentId: string
}

/**
 * The Sidebar face this plugin uses.
 *
 * `ISidebarRight` is the published navigation surface; the same object also
 * carries the tab inventory, which the platform's own packages read through
 * `ctx.sidebarRight` (typed as the controller there). Reading a Session's tabs is
 * how a cascade delete finds the tabs to close by address, so the wider shape is
 * declared structurally here instead of importing a class the package does not
 * export.
 */
export interface SideChatSidebarFace extends ISidebarRight {
  /**
   * The committed tabs of one Session's Sidebar.
   * @param sessionId - the Session whose layout is read.
   * @returns its open records, or an empty list before the layout is adopted.
   */
  tabsIn(sessionId: SessionId): readonly SidebarTabRef[]
}

/** What one successful creation answers with. */
export interface SideChatCreated {
  /** The forked Session that carries the conversation. */
  readonly childSessionId: SessionId
  /** Its number within the parent's series ("侧边聊天 3"). */
  readonly seq: number
  /** The address its tab is opened at, and the only identity a restart keeps. */
  readonly address: string
}

/** The services every entry needs. Set once, by the plugin's client entry. */
interface SideChatRuntime {
  readonly sessions: ISessions
  readonly sidebarRight: SideChatSidebarFace
  readonly notify: (toast: RowToast) => void
  /** Bring one Session into the main view (the Sidebar acts on the on-screen Session). */
  readonly openSession: (sessionId: SessionId) => void
  /** The Session the main view shows, as far as the Session Controller knows. */
  readonly currentSessionId: () => SessionId | undefined
}

/**
 * How long an entry waits for the window to switch Sessions before giving up.
 *
 * Opening a side chat into another Session's Sidebar needs that Session on
 * screen first: the Sidebar's navigation methods act on the on-screen Session,
 * so an open that beat the switch would land in the previous one. The switch is
 * synchronous in this plugin's own navigation, but the Sidebar learns about it
 * through the platform's frames — hence a bounded wait rather than an assumed
 * one, measured in frames (50ms each) like the chat opener's waits.
 */
const SCREEN_SWITCH_ATTEMPTS = 40
const SCREEN_SWITCH_INTERVAL_MS = 50

let runtime: SideChatRuntime | null = null

/**
 * Wire the services the side-chat flows need.
 * @param next - the Session Controller, the right Sidebar face, and the notice channel.
 */
export function setSideChatRuntime(next: SideChatRuntime): void {
  runtime = next
}

/**
 * The wired runtime.
 * @returns the services.
 * @throws when called before the client entry wired them (a composition error,
 *   not a user-facing state — the entries only exist once they are wired).
 */
function sideChatRuntime(): SideChatRuntime {
  if (runtime === null) throw new Error('dsh-chat-manager: the side-chat runtime is not wired')
  return runtime
}

/** Show one notice through the plugin's row-notice channel. */
export function notifySideChat(toast: RowToast): void {
  sideChatRuntime().notify(toast)
}

/**
 * The dictionary seat for messages raised outside a component (a failed delete,
 * a fork that could not be cleaned up). Kept as one late-bound function so the
 * copy is read in the current language at the moment it is shown.
 */
let translate: ((key: WorkspaceKey, params?: Record<string, unknown>) => string) | null = null

/** Wire the workspace dictionary translator (called once by the client entry). */
export function setSideChatTranslate(next: (key: WorkspaceKey, params?: Record<string, unknown>) => string): void {
  translate = next
}

/** The copy keys a non-component failure resolves to. */
export type SideChatMessageKey = Extract<
  WorkspaceKey,
  'sideChat.failed.noCompletedTurn' | 'sideChat.failed.generic' | 'sideChat.failed.orphan' | 'sideChat.delete.failed'
>

/**
 * One localized line for a failure raised outside a component.
 * @param key - the copy key.
 * @param params - the Host's message, when the key names one.
 * @returns the line, or the message itself when no dictionary was wired.
 */
export function sideChatTranslate(key: SideChatMessageKey, params: { message: string } = { message: '' }): string {
  return translate === null ? params.message : translate(key, params)
}

/**
 * The label the built-in 引用文本 button had before this plugin shadowed its
 * cell: the platform's own `messageQuotes` dictionary when that plugin is
 * loaded, so every language keeps its wording. `undefined` when it is not —
 * the composition where this plugin's fallback entry is the only one.
 */
let builtinLabel: (() => string | undefined) | null = null

/** Wire the built-in quote label lookup (called once by the client entry). */
export function setBuiltinQuoteLabel(next: (() => string | undefined) | null): void {
  builtinLabel = next
}

/**
 * The built-in quote action's label in the current language.
 * @returns the platform's label, or `undefined` when its dictionary is absent.
 */
export function builtinQuoteLabel(): string | undefined {
  try {
    return builtinLabel === null ? undefined : builtinLabel()
  } catch {
    return undefined
  }
}

/**
 * Text prefilled into a side chat, parked until its tab mounts.
 *
 * The quote entry creates the side chat and THEN opens the tab, and the tab's
 * composer exists only once its body mounts. A one-shot handoff keyed by the
 * child Session id is what carries the quote across that gap without keeping a
 * reference to a component that does not exist yet. An entry is consumed once by
 * the mounting composer; a tab that is closed first drops it
 * ({@link dropSideChatPrefill}), because closing the tab means deleting the
 * side chat it belonged to.
 */
const pendingPrefill = new Map<string, string>()

/** Park the text one side chat's composer should receive when it mounts. */
export function queueSideChatPrefill(childSessionId: string, text: string): void {
  if (text.trim() === '') return
  pendingPrefill.set(childSessionId, text)
}

/** Take (and clear) the parked text for one side chat. */
export function takeSideChatPrefill(childSessionId: string): string | undefined {
  const text = pendingPrefill.get(childSessionId)
  if (text === undefined) return undefined
  pendingPrefill.delete(childSessionId)
  return text
}

/**
 * Drop a parked prefill whose tab was closed before it mounted.
 *
 * The handoff is one-shot: the text belongs to the composer of a tab that no
 * longer exists, and the child Session id is never reused, so keeping it would
 * only leak the selection. Closing a tab (including a batch close) drops it.
 * @param childSessionId - the side chat whose tab is gone.
 */
export function dropSideChatPrefill(childSessionId: string): void {
  pendingPrefill.delete(childSessionId)
}

/** Whether a Session is a registered side chat (the registry is the only source). */
export function isSideChatSession(sessionId: string): boolean {
  return Object.hasOwn(chatStateSource.getSnapshot().sideChats, sessionId)
}

/** The number a registered side chat is known by, or `undefined` while unknown. */
export function sideChatSeqOf(childSessionId: string): number | undefined {
  const entry = chatStateSource.getSnapshot().sideChats[childSessionId]
  return entry === undefined ? undefined : entry.seq
}

/**
 * Remove one side chat's Session, and say so only in the console when that
 * fails. Used where the caller has already reported (or cannot report) the
 * outcome: the cleanup after a failed registration, and a tab that vanished
 * mid-creation.
 * @param childSessionId - the fresh fork to remove.
 * @returns whether the Session is gone (the caller may need to say otherwise).
 */
export async function discardSideChat(childSessionId: SessionId): Promise<boolean> {
  try {
    const outcome = await deleteSessionOnce(childSessionId)
    // A 409 means running work refused the delete; the fork is still there, so
    // the caller must not claim it was cleaned up.
    return outcome.status === 'deleted'
  } catch (err) {
    console.warn('dsh-chat-manager: the side chat could not be removed:', err)
    return false
  }
}

/** A registration that failed AND whose fresh fork could not be removed either. */
export class SideChatOrphanError extends Error {
  override readonly name = 'SideChatOrphanError'

  /** @param message - one line for the console; the user-facing copy is the orphan key. */
  constructor(message = 'the side chat could not be registered or removed') {
    super(message)
  }
}

/**
 * Create one side chat for a Session: fork it, then register the child Host-side.
 *
 * The fork is the platform's own (`sessions.fork`) with no title change: the tab
 * title is this plugin's ("侧边聊天 N"), the child is marked `isSeeded` by the
 * Host so no automatic title pass runs, and an extra rename RPC would only add a
 * failure mode. Registration is what turns the child into a side chat — without
 * it the child is an ordinary forked session that the session pane would list —
 * so a failed registration deletes the fresh fork again instead of leaving a
 * half-created row behind. That cleanup is best-effort: if it fails too, the
 * error still reaches the caller, which reports the failure.
 *
 * The child is hidden optimistically from the moment the platform catalogues it
 * (`onCreated`), because the Session list updates before the registration write
 * does; the pending hide is released by the next `/state` snapshot that carries
 * the registration, or by the failure path when the child stays ordinary.
 * @param parentSessionId - the Session the side chat belongs to.
 * @returns the child id, its number, and its tab address.
 * @throws SessionForkError when the parent has no completed turn (or the Host refuses), RpcError when registration fails, SideChatOrphanError when that failure's cleanup failed too.
 */
export async function createSideChat(parentSessionId: SessionId): Promise<SideChatCreated> {
  const { sessions } = sideChatRuntime()
  // The child is projected into the Session list inside `sessions.fork`, before
  // `onCreated` runs. Hide anything new for the duration of that call so a
  // render landing in between cannot draw the child's row at all.
  beginSideChatFork(Object.keys(sessions.list.getSnapshot().byId))
  let childSessionId: SessionId
  try {
    childSessionId = await sessions.fork({
      sessionId: parentSessionId,
      // Called while the platform catalogues the child, before the list render
      // that would otherwise flash its row in the chat area.
      onCreated: (childId: SessionId) => { markPendingSideChat(childId) },
    })
  } finally {
    endSideChatFork()
  }
  // A Host build that does not call `onCreated` still gets the hide; the two
  // calls are idempotent.
  markPendingSideChat(childSessionId)
  let seq = 0
  try {
    const data = await rpcPost('/api/chat-manager/register-side-chat', {
      childSessionId,
      parentSessionId,
    }) as { seq?: unknown }
    seq = typeof data.seq === 'number' && Number.isFinite(data.seq) ? data.seq : 0
    // Before the tab opens: the tab title and the hidden-id set both come from
    // the registry snapshot, and an open that beat the snapshot would show a
    // generic title and (briefly) list the child. The pending hide is released
    // only once that snapshot carries the registration.
    await refreshChatState()
      .then(() => { clearPendingSideChat(childSessionId) })
      .catch(() => {})
    return { childSessionId, seq, address: sideChatAddress(childSessionId) }
  } catch (err) {
    // The failed registration must not leave the fork behind: it is an ordinary
    // Session to the platform, so it would show up in the session pane. When the
    // cleanup fails too, the person is told that plainly instead of being left
    // to wonder why a hidden-looking side chat is now a visible session.
    if (!(await discardSideChat(childSessionId))) {
      // Released so the survivor is visible, matching the copy: it will appear
      // as an ordinary session.
      clearPendingSideChat(childSessionId)
      throw new SideChatOrphanError()
    }
    clearPendingSideChat(childSessionId)
    throw err
  }
}

/**
 * Create a side chat and open it as a tab of the on-screen Session's Sidebar.
 *
 * Every entry that is NOT already inside a side-chat tab goes through here, so
 * they all behave the same: the target Session comes on screen first when it is
 * not there yet (a row menu on another Session), then one side chat is created,
 * then its tab opens. The guide card is the one exception — it creates from
 * inside a tab of the current Session's Sidebar and replaces that tab, which
 * `SideChatLauncher` owns.
 * @param parentSessionId - the Session the side chat belongs to.
 * @param options - text to prefill into the new side chat's composer.
 * @returns what was created.
 * @throws whatever {@link createSideChat} throws, or when the window would not switch Sessions.
 */
export async function openSideChat(
  parentSessionId: SessionId,
  options: { readonly prefill?: string } = {},
): Promise<SideChatCreated> {
  await ensureOnScreen(parentSessionId)
  const created = await createSideChat(parentSessionId)
  if (options.prefill !== undefined) queueSideChatPrefill(created.childSessionId, options.prefill)
  sideChatRuntime().sidebarRight.openResource(created.address, { kind: SIDE_CHAT_KIND })
  return created
}

/**
 * Reopen one side-chat tab at its stored address — the undo of a cancelled
 * close. The Sidebar navigates the on-screen Session, so a tab belonging to
 * another Session brings that Session on screen first, exactly as opening one
 * does.
 * @param sessionId - the Session whose Sidebar the tab belongs to.
 * @param address - the tab's address.
 * @throws when the window would not switch Sessions.
 */
export async function reopenSideChatTab(sessionId: SessionId, address: string): Promise<void> {
  await ensureOnScreen(sessionId)
  sideChatRuntime().sidebarRight.openResource(address, { kind: SIDE_CHAT_KIND })
}

/**
 * Make one Session the one on screen, and wait until the Sidebar agrees.
 * @param sessionId - the Session the next Sidebar command must act on.
 * @throws when the switch did not happen within the frame budget.
 */
async function ensureOnScreen(sessionId: SessionId): Promise<void> {
  const runtime = sideChatRuntime()
  if (runtime.currentSessionId() === sessionId) return
  runtime.openSession(sessionId)
  if (await waitUntil(() => runtime.sidebarRight.mounted.getSnapshot() === sessionId)) return
  throw new Error('the session did not reach the main view in time')
}

/**
 * Poll one synchronous probe until it answers or the frame budget runs out.
 * @param probe - returns true once the awaited state is observed.
 * @returns whether it was observed.
 */
async function waitUntil(probe: () => boolean): Promise<boolean> {
  for (let attempt = 0; attempt < SCREEN_SWITCH_ATTEMPTS; attempt += 1) {
    if (probe()) return true
    await new Promise<void>(resolve => { window.setTimeout(resolve, SCREEN_SWITCH_INTERVAL_MS) })
  }
  return probe()
}

/** The tab kind this plugin registers; also what `openResource` names explicitly. */
export const SIDE_CHAT_KIND = 'side-chat'

/** The two copy keys a tab title resolves to. */
export type SideChatTitleKey = Extract<WorkspaceKey, 'sideChat.title' | 'sideChat.title.numbered'>

/**
 * The chip title of one side-chat address: "侧边聊天 N" when the registry knows
 * the number, the title captured at open time before that (a launcher page, or a
 * tab restored ahead of the registry snapshot), and the generic name when even
 * that is unknown.
 * @param address - the tab's `contentId`.
 * @param t - the workspace namespace translator.
 * @param captured - the title the platform recorded when the tab opened.
 * @returns the title text.
 */
export function sideChatTitleText(
  address: string,
  t: (key: SideChatTitleKey, params?: { n: string }) => string,
  captured?: string,
): string {
  const parsed = parseSideChatAddress(address)
  const seq = parsed === undefined ? undefined : sideChatSeqOf(parsed.childSessionId)
  if (seq !== undefined) return t('sideChat.title.numbered', { n: String(seq) })
  return captured !== undefined && captured !== '' ? captured : t('sideChat.title')
}

/** The copy keys a failed creation resolves to. */
export type SideChatFailureKey = Extract<
  WorkspaceKey,
  'sideChat.failed.noCompletedTurn' | 'sideChat.failed.generic' | 'sideChat.failed.orphan'
>

/**
 * The copy key for a failed creation, and whether it carries the Host's message.
 *
 * The one failure a user can act on is "this conversation has no finished turn
 * yet", which the Host reports as `session/fork-unavailable`. Client plugin
 * bundles do not share error-class identity, so the class is matched by name.
 * @param err - the failure the creation threw.
 * @returns the copy key to render.
 */
export function sideChatFailureKey(err: unknown): SideChatFailureKey {
  const name = err !== null && typeof err === 'object' ? (err as { name?: unknown }).name : undefined
  if (name === 'SideChatOrphanError') return 'sideChat.failed.orphan'
  const refused = name === 'SessionForkError'
  const code = refused ? (err as { rpcError?: { code?: unknown } }).rpcError?.code : undefined
  return code === 'session/fork-unavailable' ? 'sideChat.failed.noCompletedTurn' : 'sideChat.failed.generic'
}

/**
 * The words for a failed creation, through the caller's own dictionary seat.
 * @param err - the failure the creation threw.
 * @param t - the workspace namespace translator the calling surface holds.
 * @returns one local line naming the reason.
 */
export function sideChatFailureText(
  err: unknown,
  t: (key: SideChatFailureKey, params: { message: string }) => string,
): string {
  const message = err instanceof Error && err.message ? err.message : String(err)
  return t(sideChatFailureKey(err), { message })
}

// ---- tabs closed by the plugin itself, not by the user ---------------------
/**
 * Addresses whose tab the plugin is closing on purpose.
 *
 * Closing a side-chat tab normally raises the delete confirmation. When the
 * plugin closes one itself — a cascade delete already removed its Session — a
 * confirmation for it would be wrong, so the address is marked here, the mark is
 * consumed by the close hook, and no request is raised.
 */
const closingOnPurpose = new Set<string>()

/**
 * Mark one side-chat address as being closed by the plugin.
 * @param address - the tab's address.
 */
export function suppressSideChatClose(address: string): void {
  closingOnPurpose.add(address)
}

/**
 * Consume the mark for one closing tab.
 * @param address - the tab's address.
 * @returns whether this close is the plugin's own.
 */
export function consumeSideChatCloseSuppression(address: string): boolean {
  return closingOnPurpose.delete(address)
}

/**
 * Close the tabs of side chats that a cascade delete removed with their parent.
 *
 * The delete route answers with the child ids it removed; their tabs are now
 * pointing at Sessions that are gone. The parent's Sidebar is the only place
 * those tabs exist, and its layout is only live here while that Session is on
 * screen — otherwise nothing is closed, and a restored tab shows the "no longer
 * exists" page instead. Closing is suppressed so it does not raise the delete
 * confirmation for something already deleted.
 * @param parentSessionId - the Session whose Sidebar held the tabs.
 * @param childSessionIds - the side chats the Host just deleted.
 */
export function closeDeletedSideChatTabs(parentSessionId: SessionId, childSessionIds: readonly string[]): void {
  if (childSessionIds.length === 0) return
  const runtime = sideChatRuntime()
  if (runtime.currentSessionId() !== parentSessionId) return
  const addresses = new Set(childSessionIds.map(childSessionId => sideChatAddress(childSessionId)))
  let tabs: readonly SidebarTabRef[]
  try {
    tabs = runtime.sidebarRight.tabsIn(parentSessionId)
  } catch (err) {
    console.warn('dsh-chat-manager: the Sidebar tabs of the deleted Session could not be read:', err)
    return
  }
  for (const tab of tabs) {
    if (!addresses.has(tab.contentId)) continue
    suppressSideChatClose(tab.contentId)
    try {
      runtime.sidebarRight.close(tab.id)
    } catch (err) {
      console.warn('dsh-chat-manager: a deleted side chat’s tab could not be closed:', err)
    }
  }
}

/**
 * Drop restored tabs whose side chat no longer exists anywhere.
 *
 * A layout restored from localStorage can name a side chat that was deleted
 * while another Session was on screen (a cascade never closes the tabs of a
 * Sidebar nobody is looking at). Both facts are required before a tab closes —
 * the chat registry has loaded, the Session list is ready, the child is in
 * neither, and the tab belongs to the Session on screen — because closing on a
 * half-loaded page would throw away a user's real side chats. A registered side
 * chat whose Session is merely not listed yet therefore stays open, and the
 * panel's own "gone" page remains the fallback for anything this refuses.
 * @param sessionId - the Session whose Sidebar is on screen.
 */
export function pruneStaleSideChatTabs(sessionId: SessionId): void {
  const chat = chatStateSource.getSnapshot()
  if (!chat.loaded) return
  const runtime = sideChatRuntime()
  if (runtime.currentSessionId() !== sessionId) return
  const sessions = runtime.sessions.list.getSnapshot()
  if (sessions.phase !== 'ready') return
  let tabs: readonly SidebarTabRef[]
  try {
    tabs = runtime.sidebarRight.tabsIn(sessionId)
  } catch {
    return
  }
  for (const tab of tabs) {
    const parsed = parseSideChatAddress(tab.contentId)
    if (parsed === undefined) continue
    if (Object.hasOwn(chat.sideChats, parsed.childSessionId)) continue
    if (sessions.byId[parsed.childSessionId as SessionId] !== undefined) continue
    suppressSideChatClose(tab.contentId)
    try {
      runtime.sidebarRight.close(tab.id)
    } catch (err) {
      console.warn('dsh-chat-manager: a stale side-chat tab could not be closed:', err)
    }
  }
}
