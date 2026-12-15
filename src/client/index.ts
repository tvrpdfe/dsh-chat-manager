/**
 * Workspace plugin, browser half. Three picker registrations: WorkspaceBrowser
 * fills the sidebar shell's `sidebar.workspaces` hole (the whole browsing
 * region), WorkspacePicker fills the conversation hero's picker hole
 * (`conversation.hero.workspace` — both hero forms), and the `workspace.picker`
 * Component Factory renders the same picker for other plugins. Each declares its
 * own `single` directory-flow child hole, and all three must exist: the composed
 * picker package installs its occupants in one transaction (see AGENTS.md).
 * WorkspaceBrowser additionally declares the two Session row action lists, and
 * this apply registers the shipped actions — pin, rename, fork, archive — into
 * them the way any client plugin would, each with its own behavior, plus the
 * rename dialog and the row-action notice into `shell.overlay` (see the contract
 * module doc). It also declares two
 * Session-row seats: the leading decoration a row renders only while its own
 * primary state is idle, and the section the row's hover card renders between
 * its relative time and its trailing status line. Export discipline:
 * packages/client/AGENTS.md.
 *
 * dsh-chat-manager adds four things to the shipped wiring: the chat pane rides
 * the browser registration, the delete-Session action joins the shipped row
 * menu as its own entry, the no-argument New Session routes to a chat, and the
 * archived-session settings page fills one `settings.section`.
 */
import type {} from '@deepseek-ai/dsh-client-product-analytics/client'
import type { Context } from '@deepseek-ai/cordis'
import type { RemoteHostFacts } from '@deepseek-ai/dsh-api-remotes/client'
import type { ISessions, SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'
import type {
  IWorkspaces, SessionActivity, WorkspaceArchiveError, WorkspaceId, WorkspaceSnapshot,
} from '@deepseek-ai/dsh-api-workspace-controller/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { HostObservable, SnapshotSelectorHook } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
// Type-only: pulls the Controller service merges.
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-api-workspace-controller/client'
// Type-only: pulls the locale plugin's Context merge (ctx.locale).
import type {} from '@deepseek-ai/dsh-client-locale/client'
// Type-only: pulls the conversation service merges (ctx.uiConversation, ctx.conversation).
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
// Type-only: pulls the chat view's slot contract ('conversation.chat.text-interaction').
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
// Type-only: pulls the SlotRegistry service merge (ctx.slots).
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
// Type-only: pulls the Settings section slot merge (ctx.slots 'settings.section').
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
// Type-only: pulls the Session root standard-hook merge.
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
// Type-only: pulls the right Sidebar's service merges (ctx.sidebarRightTabs / ctx.sidebarRight).
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
// Type-only: pulls the resource service merge (ctx.resources).
import type {} from '@deepseek-ai/dsh-client-resources/client'
import {
  type ArchiveSessionInjected, type DeleteSessionInjected, type DirectoryFlowSlotName, type ForkSessionInjected,
  menuOpenStateFactory,
  type PinSessionInjected,
  type SessionArchiveConfirmInjected, type SessionArchiveConfirmRequest,
  type SessionDeleteConfirmInjected, type SessionDeleteConfirmRequest,
  type RenameSessionInjected, type RowToast, type RowToastInjected, type RowToastState, type SessionRenameDialogInjected,
  type SideChatMenuItemInjected,
  type WorkspaceBrowserInjected, type WorkspacePickerInjected,
} from './contract/slots.ts'
import { createWorkspaceShortcutControls, installWorkspaceShortcuts } from './shortcuts.ts'
import { UiWorkspaceService } from './navigation.ts'
import { createWorkspaceViewStore } from './stores.ts'
import { WorkspaceBrowser } from './rows/WorkspaceBrowser.tsx'
import { ArchiveSessionMenuItem, ArchiveSessionRowButton, SessionArchiveConfirmDialog } from './session-actions/ArchiveSession.tsx'
import { DeleteSessionMenuItem, SessionDeleteConfirmDialog } from './session-actions/DeleteSession.tsx'
import { derive } from './session-actions/derived.ts'
import { ForkSessionMenuItem } from './session-actions/ForkSession.tsx'
import { NewSideChatMenuItem } from './session-actions/NewSideChat.tsx'
import { PinSessionMenuItem, PinSessionRowButton } from './session-actions/PinSession.tsx'
import { RenameSessionMenuItem, SessionRenameDialog } from './session-actions/RenameSession.tsx'
import { RowActionToast } from './session-actions/RowActionToast.tsx'
import { WorkspacePicker, WorkspacePickerFactory } from './WorkspacePicker.tsx'
import { ArchivedSessionsPage } from './addon/ArchivedSessionsPage.tsx'
import {
  chatManagerEn, chatManagerZh, chatRuntimeSource, chatStateSource, performSessionDelete,
  refreshChatState, rpcPost, sessionDeleteBusySource, setDeletedSessionsHook, setForgetSession, setRefreshSessions,
} from './addon/chat-runtime.ts'
import type { ChatManagerKey } from './addon/chat-runtime.ts'
import { samePath } from '../shared/paths.ts'
import type { ChatSearchHit } from '../shared/chat.ts'
import { sideChatChildIds } from '../shared/side-chat.ts'
import { en, zh, type WorkspaceKey } from './locales.ts'
import { SIDE_CHAT_PROTOCOL, parseSideChatAddress } from './side-chat/address.ts'
import './side-chat/contract.ts'
import { SIDE_CHAT_TAB_ID, sideChatTabDefinition } from './side-chat/definition.ts'
import { SideChatConversation } from './side-chat/SideChatConversation.tsx'
import { SideChatTab } from './side-chat/SideChatTab.tsx'
import { SideChatTitle } from './side-chat/SideChatTitle.tsx'
import { SideChatQuoteActions, SIDE_CHAT_QUOTE_INTERACTION } from './side-chat/QuoteAction.tsx'
import {
  SideChatDeleteDialog, type SideChatDeleteInjected,
} from './side-chat/SideChatDeleteDialog.tsx'
import {
  cancelSideChatDelete, confirmSideChatDelete, queueSideChatClose,
  settleSideChatDelete, stopAndDeleteSideChat,
} from './side-chat/delete.ts'
import {
  setSideChatRuntime, openSideChat, sideChatFailureText, sideChatTitleText, closeDeletedSideChatTabs,
  pruneStaleSideChatTabs, setBuiltinQuoteLabel, setSideChatTranslate, SIDE_CHAT_KIND,
} from './side-chat/state.ts'

export type { StartSessionOptions, UiWorkspace } from './navigation.ts'
export type {
  DirectoryFlowOwnerProps, DirectoryFlowSlotName, DirectoryPickingHooks, DirectoryPickingInjected,
  MenuOpenState, RowToast, SessionRenameTarget, SessionRowOwnerProps, UseMenuOpenState, WorkspaceBrowserInjected,
  SessionRowScheduleOwnerProps,
  WorkspaceBrowserProps,
  WorkspacePickerInjected, WorkspacePickerProps,
} from './contract/slots.ts'
export type { WorkspaceKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface GlobalStandardProps {
    /** Selector hook over the pure Workspace Controller snapshot. */
    useWorkspaces: SnapshotSelectorHook<WorkspaceSnapshot>
  }

  interface LocaleNamespaceMap {
    /** The workspace browsing region and pick/create flow copy. */
    workspace: WorkspaceKey
    /** The archived-session settings page copy. */
    chatManager: ChatManagerKey
  }
}

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  interface SessionReferenceSourceMap {
    workspaceOperation: unknown
  }
}

/** Dictionary namespace owned by this plugin. */
const NS = 'workspace'

/** Plugin-owned dictionary namespace (archived-session page and its dialogs). */
const CHAT_NS = 'chatManager'

/**
 * Required services (cordis fiber inject). The target slots are declared by
 * the ui-sidebar / ui-conversation applies, whose activation order relative
 * to this one is NOT constrained: dsh.client.inject edges are informational
 * (loading/prefetch metadata, never apply sequencing) and neither owner
 * provides a waitable service. apply therefore depends on each slot
 * declaration through `slots.inject()` instead of assuming order.
 */
export const inject = [
  'slots', 'sessions', 'workspaces', 'locale', 'remote', 'remote.directoryPicker', 'layout', 'shortcuts',
]

/**
 * Register the browser and picker once their slot declarations are on the
 * ledger. Inject factories return plain callbacks; data reads use the
 * framework's global hooks.
 * @param ctx - client root context.
 */
export function apply(ctx: Context): void {
  const sessions = ctx.get('sessions') as ISessions
  const workspaces = ctx.get('workspaces') as IWorkspaces
  // One viewing-store instance, created here as ui-layout does for its layout
  // store: the browser declares the handle, and the UiWorkspace service writes
  // view order through the same instance the renderer hands the browser.
  const viewHandle = createWorkspaceViewStore()
  const viewInstance = viewHandle.create()
  const viewStore: typeof viewHandle = { ...viewHandle, create: () => viewInstance }
  const rowToast = createSnapshotStore<RowToastState | null>(null)
  let toastSeq = 0
  const notify = (toast: RowToast): void => { rowToast.set({ ...toast, seq: ++toastSeq }) }
  const uiWorkspace = new UiWorkspaceService(
    ctx, ctx.remote.directoryPicker, workspaces, sessions, viewInstance.actions, notify,
  )
  ctx.slots.provideRoot({ hooks: { workspaces: workspaces.list, chat: chatStateSource } })
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-workspace: dictionaries')
  ctx.effect(
    () => ctx.locale.register(CHAT_NS, { zh: chatManagerZh, en: chatManagerEn }),
    'dsh-chat-manager: dictionaries',
  )
  // The delete and restore choreography repulls the Session baseline, and the
  // archived page plus the chat pane read the plugin's own chat state. The
  // registration is an effect so a disabled or reloaded plugin drops its own
  // callback instead of leaving a stale one holding this instance's `sessions`.
  ctx.effect(() => {
    setRefreshSessions(() => { void sessions.refresh() })
    // A delete is terminal: the conversation panel must not stay on a session
    // the Host can no longer list (an archive, by contrast, can be restored).
    setForgetSession((sessionId) => { uiWorkspace.forgetSession(sessionId) })
    return () => {
      setRefreshSessions(null)
      setForgetSession(null)
    }
  }, 'dsh-chat-manager: session refresh hook')
  void refreshChatState().catch(() => {})
  // `refreshChatState` already retries a few times, but a page whose boot pull
  // failed outright would otherwise keep `root: null` for its whole life: chat
  // Sessions would show up in the workspace area, the chat pane would stay
  // empty, and a no-argument New Session would treat a chat Session as a
  // workspace one. Coming back to such a page re-pulls once, which needs no
  // polling and no timer.
  const recoverChatState = (): void => {
    if (document.visibilityState === 'hidden') return
    if (chatStateSource.getSnapshot().root !== null) return
    void refreshChatState().catch(() => {})
  }
  ctx.effect(() => {
    window.addEventListener('focus', recoverChatState)
    document.addEventListener('visibilitychange', recoverChatState)
    return () => {
      window.removeEventListener('focus', recoverChatState)
      document.removeEventListener('visibilitychange', recoverChatState)
    }
  }, 'dsh-chat-manager: chat state recovery')
  const shortcutControls = createWorkspaceShortcutControls()

  const searchSessions: WorkspaceBrowserInjected['searchSessions'] = async (query, signal) => {
    const result = await sessions.search(query, signal)
    if (!result.ok) throw new Error(result.error.message)
    return result.value
  }

  // Stable per-surface occupancy sources (the renderer's hook cache keys by
  // source identity): true while the surface's directory-flow hole is filled.
  const flowSource = (hole: DirectoryFlowSlotName): HostObservable<boolean> => ({
    getSnapshot: () => ctx.slots.entries(hole).length > 0,
    subscribe: listener => ctx.slots.subscribe(hole, listener),
  })
  const browserFlowSource = flowSource('sidebar.workspaces.directoryFlow')
  const hostInfo: HostObservable<RemoteHostFacts> = {
    getSnapshot: () => ctx.remote.$host,
    subscribe: listener => ctx.on('connection/reset', listener),
  }
  const pickerFlowSource = flowSource('conversation.hero.workspace.directoryFlow')
  const factoryFlowSource = flowSource('workspace.picker.directoryFlow')
  const openSession: WorkspaceBrowserInjected['open'] = (sessionId) => {
    uiWorkspace.openSession(sessionId)
  }
  // Registry-global sets as Sets, rebuilt only when the Workspace snapshot changes.
  const pinnedSet = derive(workspaces.list, snapshot => new Set<SessionId>(snapshot.pinnedSessionIds))
  const archivedSet = derive(workspaces.list, snapshot => new Set<SessionId>(snapshot.archivedSessionIds))
  // Plugin-private facts the row actions and their overlay surfaces share:
  // the pending rename request and the notice on display. Each business
  // writes through its own injected callback and the surface reads through
  // its bound hook.
  const renameRequest = derive(shortcutControls.state, state => state.renameTarget)
  const archiveRequest = createSnapshotStore<SessionArchiveConfirmRequest | null>(null)
  const requestSessionRename = shortcutControls.rename
  const unarchiveSession = (sessionId: SessionId): void => {
    uiWorkspace.unarchiveSession(sessionId).catch((reason: unknown) => {
      console.warn('session unarchive rejected:', reason)
    })
  }
  const renameSession: SessionRenameDialogInjected['renameSession'] = async (sessionId, title) => {
    const result = await sessions.using(
      sessionId,
      { source: 'workspaceOperation' },
      reference => reference.binding.session.rename(title),
    )
    if (!result.ok) throw new Error(result.error.message)
  }
  const pinInjected = (): PinSessionInjected => ({
    hooks: { pinned: pinnedSet, archived: archivedSet },
    // Pin failures surface as a notice: nothing else on the surface moves, so
    // a silent failure would read as a dead action.
    pinSession: (sessionId) => {
      uiWorkspace.pinSession(sessionId).catch(() => { notify({ kind: 'pinFailed' }) })
    },
    unpinSession: (sessionId) => {
      uiWorkspace.unpinSession(sessionId).catch(() => { notify({ kind: 'unpinFailed' }) })
    },
  })
  const archiveInjected = (): ArchiveSessionInjected => ({
    hooks: { archived: archivedSet },
    // Archive preserves the log and the account position, so a quiet Session
    // needs no confirmation; the notice offers undo and the archived filter.
    // The Host's refusal for running work is the one case that asks first:
    // the confirmation names that work and offers to stop it.
    archiveSession: (sessionId) => {
      uiWorkspace.archiveSession(sessionId).then(() => {
        notify({ kind: 'archived', sessionId })
      }).catch((reason: unknown) => {
        const activity = activeSessionRefusal(reason)
        if (activity === undefined) {
          console.warn('session archive rejected:', reason)
          return
        }
        const displayTitle = sessions.list.getSnapshot().byId[sessionId]?.displayTitle ?? sessionId
        archiveRequest.set({ sessionId, displayTitle, activity })
      })
    },
    unarchiveSession,
  })
  installWorkspaceShortcuts(ctx, uiWorkspace, shortcutControls, archiveInjected().archiveSession)
  const archiveConfirmInjected = (): SessionArchiveConfirmInjected => ({
    hooks: { archiveRequest },
    settleSessionArchive: () => { archiveRequest.set(null) },
    stopAndArchiveSession: async (sessionId) => {
      await uiWorkspace.archiveSession(sessionId, { stopActivity: true })
      notify({ kind: 'stoppedAndArchived', sessionId })
    },
  })
  const forkInjected = (): ForkSessionInjected => ({
    forkSession: (sessionId) => {
      uiWorkspace.forkSession(sessionId, (childId) => {
        ctx.get('productAnalytics')?.track('branch_session_click', { session_id: childId, parent_session_id: sessionId, click_position: 'sidebar' })
      }).catch(() => {
        // Fork or child-title failure leaves the list as it was.
      })
    },
  })
  const renameInjected = (): RenameSessionInjected => ({ requestSessionRename })
  const renameDialogInjected = (): SessionRenameDialogInjected => ({
    hooks: { renameRequest },
    settleSessionRename: shortcutControls.closeRename,
    renameSession,
  })
  const rowToastInjected = (): RowToastInjected => ({
    hooks: { toast: rowToast },
    dismissToast: () => { rowToast.set(null) },
    undoArchive: unarchiveSession,
    showArchived: () => { viewInstance.actions.setArchivedFilter('show') },
  })
  // ---- dsh-chat-manager RPC helpers ----
  const chatSearchRpc = (query: string): Promise<ChatSearchHit[]> =>
    rpcPost('/api/chat-manager/search-chats', { query }).then((data) =>
      (data as { items?: ChatSearchHit[] }).items ?? [])
  /** The date-folder Workspace the Host registered, as the client observed it. */
  const waitForChatWorkspace = (dateFolder: string): Promise<string | undefined> =>
    waitFor(() => {
      const found = chatRuntimeSource.getSnapshot().workspaces
        .find(workspace => workspace.path === dateFolder || samePath(workspace.path, dateFolder))
      return found === undefined || found.workspaceId.length === 0 ? undefined : found.workspaceId
    }, 12)
  /** A Host registry write leads the client stream; the start needs the local snapshot. */
  const waitForRegisteredWorkspace = (workspaceId: string): Promise<string | undefined> =>
    waitFor(() => workspaces.list.getSnapshot().items
      .some(item => item.workspaceId === workspaceId) ? workspaceId : undefined, 24)
  const startChatRpc = async (): Promise<void> => {
    const data = await rpcPost('/api/chat-manager/ensure-date-folder', {})
    const payload = data as {
      dateFolder?: unknown
      workspaceId?: unknown
      /** Host fact: whether the chat folder was made provisionable for the sandbox. */
      folderAccess?: { ok?: unknown; detail?: unknown } | null
    }
    // The chat still starts when the folder was not made provisionable, so this
    // is a diagnostic rather than a failure: the Host already logged the detail,
    // and the user-visible symptom (if the sandbox needs the folder) arrives
    // later as a Windows permission error on the first tool call.
    if (payload.folderAccess != null && payload.folderAccess.ok === false) {
      console.warn(
        'dsh-chat-manager: the chat folder could not be made provisionable for the DSH file sandbox'
        + (typeof payload.folderAccess.detail === 'string' ? `: ${payload.folderAccess.detail}` : ''),
      )
    }
    const declared = typeof payload.workspaceId === 'string' && payload.workspaceId.length > 0
      ? payload.workspaceId
      : undefined
    const resolved = declared ?? (typeof payload.dateFolder === 'string'
      ? await waitForChatWorkspace(payload.dateFolder)
      : undefined)
    if (resolved === undefined) throw new Error('chat-manager: the date-folder Workspace is unknown')
    if (await waitForRegisteredWorkspace(resolved) === undefined) {
      throw new Error('chat-manager: the date-folder Workspace did not reach the client')
    }
    uiWorkspace.startSession(resolved as WorkspaceId)
    void refreshChatState().catch(() => {})
  }

  const browserInjected = (): WorkspaceBrowserInjected => ({
    // Explicit group actions keep their target; unscoped New Session inherits
    // the current Session Workspace before the recent-Workspace fallback.
    startSession: (workspaceId) => { uiWorkspace.startSession(workspaceId) },
    open: openSession,
    searchSessions,
    searchResultLimit: sessions.searchResultLimit,
    requestSessionRename,
    notifyArchivedNotOpenable: () => { notify({ kind: 'archivedNotOpenable' }) },
    renameWorkspace: async (workspaceId, title) => { await workspaces.rename(workspaceId, title) },
    deleteWorkspace: async (workspaceId) => { await workspaces.delete(workspaceId) },
    insertWorkspaceBefore: async (workspaceId, beforeWorkspaceId) => {
      await workspaces.insertBefore(workspaceId, beforeWorkspaceId)
    },
    unarchiveSession: async (sessionId) => { await uiWorkspace.unarchiveSession(sessionId) },
    createWorkspace: input => workspaces.create(input),
    requestSearch: shortcutControls.search,
    requestAddWorkspace: shortcutControls.add,
    closeAddWorkspace: shortcutControls.closeAdd,
    setDirectoryBusy: shortcutControls.directoryBusy,
    dismissForkError: shortcutControls.dismissForkError,
    chatSearch: chatSearchRpc,
    startChat: startChatRpc,
    hooks: {
      directoryFlow: browserFlowSource,
      hostInfo,
      workspaceShortcuts: shortcutControls.state,
      shortcuts: ctx.shortcuts.catalog,
      chat: chatStateSource,
    },
  })
  // Two picker surfaces, one owner currency: the hero registration and the
  // `workspace.picker` Factory differ only in which directory-flow hole they
  // occupy, so both take their occupancy source from the caller.
  const pickerInjected = (directoryFlow: HostObservable<boolean>) => (): WorkspacePickerInjected => ({
    createWorkspace: input => workspaces.create(input),
    hooks: { directoryFlow },
  })
  // Plugin action: the delete confirmation. One request store is shared by the
  // row entry that raises it and the overlay dialog that answers it, so the
  // dialog outlives the row menu the action sat in.
  const deleteRequest = createSnapshotStore<SessionDeleteConfirmRequest | null>(null)
  const deleteInjected = (): DeleteSessionInjected => ({
    requestSessionDelete: (sessionId, displayTitle) => {
      // The confirmation names what the delete takes with it: a Session with
      // side chats deletes them too, and saying so afterwards would be too late.
      const sideChatCount = sideChatChildIds(chatStateSource.getSnapshot().sideChats, sessionId).length
      deleteRequest.set({ sessionId, displayTitle, ...(sideChatCount > 0 ? { sideChatCount } : {}) })
    },
  })
  const deleteConfirmInjected = (): SessionDeleteConfirmInjected => ({
    hooks: { deleteRequest, deleteBusyRequest: sessionDeleteBusySource },
    settleSessionDelete: () => { deleteRequest.set(null) },
    settleSessionDeleteBusy: () => { sessionDeleteBusySource.set(null) },
    // The tombstone plus baseline refresh live in the shared choreography, so a
    // delete from the settings page leaves every list in the same state.
    deleteSession: (sessionId, displayTitle) => performSessionDelete(sessionId, { displayTitle }),
    stopAndDeleteSession: (sessionId, displayTitle) =>
      performSessionDelete(sessionId, { displayTitle, stopActivity: true }),
  })
  // Each registration declares its owned children in the same call; slot
  // injection follows both the owner and declaration HMR lifetimes.
  ctx.slots.inject('sidebar.workspaces', () => ctx.slots.register(
    {
      name: 'sidebar.workspaces',
      children: {
        'sidebar.workspaces.directoryFlow': { kind: 'single', scope: 'root' },
        // Every row entry reads the menu's open state through a hook bound
        // from the row's render occurrence (the owner passes the state pair
        // as hookContext).
        'sidebar.workspaces.session.menu.item': {
          kind: 'list', scope: 'root', inject: { hooks: { menuOpenState: menuOpenStateFactory, shortcuts: ctx.shortcuts.catalog } },
        },
        'sidebar.workspaces.session.row.action': { kind: 'list', scope: 'root' },
        'sidebar.session.row.leading': { kind: 'list', scope: 'root' },
        'sidebar.session.row.hover': { kind: 'list', scope: 'root' },
      },
      store: viewStore,
      inject: browserInjected,
      locale: NS,
    },
    WorkspaceBrowser,
  ))
  // The shipped row actions take the same route as a plugin's: `slots.inject`
  // waits for the browser registration above to declare each list, and the
  // entries leave with it. Orders step by 100 so a plugin entry can land
  // between them.
  ctx.slots.inject('sidebar.workspaces.session.menu.item', function* () {
    yield ctx.slots.register({ name: 'sidebar.workspaces.session.menu.item', id: 'pin', order: 100, locale: NS, inject: pinInjected }, PinSessionMenuItem)
    yield ctx.slots.register({ name: 'sidebar.workspaces.session.menu.item', id: 'rename', order: 200, locale: NS, inject: renameInjected }, RenameSessionMenuItem)
    yield ctx.slots.register({ name: 'sidebar.workspaces.session.menu.item', id: 'fork', order: 300, locale: NS, inject: forkInjected }, ForkSessionMenuItem)
    yield ctx.slots.register({ name: 'sidebar.workspaces.session.menu.item', id: 'archive', order: 400, locale: NS, inject: archiveInjected }, ArchiveSessionMenuItem)
    yield ctx.slots.register({ name: 'sidebar.workspaces.session.menu.item', id: 'delete', order: 500, locale: NS, inject: deleteInjected }, DeleteSessionMenuItem)
  })
  ctx.slots.inject('sidebar.workspaces.session.row.action', function* () {
    yield ctx.slots.register({ name: 'sidebar.workspaces.session.row.action', id: 'archive', order: 100, locale: NS, inject: archiveInjected }, ArchiveSessionRowButton)
    yield ctx.slots.register({ name: 'sidebar.workspaces.session.row.action', id: 'pin', order: 200, locale: NS, inject: pinInjected }, PinSessionRowButton)
  })
  // The surfaces the actions raise live in the frame-wide layer: they must
  // outlive the row menu the action sat in.
  ctx.slots.inject('shell.overlay', function* () {
    yield ctx.slots.register({
      name: 'shell.overlay', id: 'workspace.session-rename', locale: NS, inject: renameDialogInjected,
    }, SessionRenameDialog)
    yield ctx.slots.register({
      name: 'shell.overlay', id: 'workspace.session-archive', locale: NS, inject: archiveConfirmInjected,
    }, SessionArchiveConfirmDialog)
    // The toast shares the browser's viewing store: it reads the archived
    // filter to drop the archived notice's filter action once rows are visible.
    yield ctx.slots.register({
      name: 'shell.overlay', id: 'workspace.row-toast', locale: NS, store: viewStore, inject: rowToastInjected,
    }, RowActionToast)
    yield ctx.slots.register({
      name: 'shell.overlay', id: 'workspace.session-delete', locale: NS, inject: deleteConfirmInjected,
    }, SessionDeleteConfirmDialog)
  })
  ctx.slots.inject('conversation.hero.workspace', () => ctx.slots.register(
    {
      name: 'conversation.hero.workspace',
      children: { 'conversation.hero.workspace.directoryFlow': { kind: 'single', scope: 'root' } },
      inject: pickerInjected(pickerFlowSource),
      locale: NS,
    },
    WorkspacePicker,
  ))
  // The reusable picker depends on no other declaration, so the definition and
  // its directory-flow hole live for this plugin's lifetime (third hole of the
  // picker package's one transaction — see AGENTS.md).
  ctx.slots.registerFactory({
    name: 'workspace.picker',
    scope: 'root',
    children: { 'workspace.picker.directoryFlow': { kind: 'single', scope: 'root' } },
    inject: pickerInjected(factoryFlowSource),
    locale: NS,
  }, WorkspacePickerFactory)
  // New Session routing: a workspace-focused Session keeps the shipped
  // inheritance, while a chat-focused Session or no focus opens a new chat. The
  // in-flight gate is shared with the chat pane's add-chat button.
  ctx.effect(() => uiWorkspace.installChatRouting({
    currentId: () => chatRuntimeSource.getSnapshot().currentId,
    chatIds: () => chatRuntimeSource.getSnapshot().chatIds,
    startChat: startChatRpc,
  }), 'dsh-chat-manager: startSession routing')
  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: 'chat-archived',
    order: 25,
    label: () => ctx.locale.bind(CHAT_NS)('settings.archived'),
    locale: CHAT_NS,
    inject: () => ({}),
  }, ArchivedSessionsPage))

  // ---- side chats: forked conversations in the official right Sidebar ------
  // Their services are injected instead of read at apply time: on a cold boot
  // the right-Sidebar plugin can apply after this one, and a `ctx.get` snapshot
  // taken here would silently leave every entry unmounted until the next page
  // reload — the "after a restart all side chats are gone" failure. Waiting in a
  // child fiber also keeps the session pane independent: a composition without a
  // right Sidebar simply never mounts the feature.
  let sideChatsWired = false
  ctx.inject(['sidebarRightTabs', 'sidebarRight', 'resources'], (sideCtx) => {
    sideChatsWired = true
    const sidebarRightTabs = sideCtx.sidebarRightTabs
    const sidebarRight = sideCtx.sidebarRight
    const resources = sideCtx.resources
    // The main view's Session, as the Session Controller records it: exactly one
    // Session is retained by `mainView`, which is what "on screen" means here.
    const mainViewSessionId = (): SessionId | undefined =>
      Object.values(sessions.list.getSnapshot().byId)
        .find(session => (session.retainedBy.mainView ?? 0) > 0)?.id
    setSideChatRuntime({
      sessions,
      sidebarRight,
      notify,
      openSession: sessionId => { uiWorkspace.openSession(sessionId) },
      currentSessionId: mainViewSessionId,
    })
    // Notices raised outside a component (a failed reopen, a failed delete)
    // read the dictionary through this late-bound translator.
    setSideChatTranslate(sideCtx.locale.bind(NS))
    // The built-in quote button's own label, so shadowing its cell keeps every
    // language's wording (and falls back to this plugin's copy when the
    // provider's dictionary is absent).
    setBuiltinQuoteLabel(() => {
      try {
        const label = sideCtx.locale.bind('messageQuotes')('quote.add')
        return label === 'quote.add' ? undefined : label
      } catch {
        return undefined
      }
    })
    // A cascade delete removed these side chats with their parent: close their
    // tabs now, while that parent is still the Session on screen.
    sideCtx.effect(() => {
      setDeletedSessionsHook((sessionId, deletedSideChatIds) => {
        closeDeletedSideChatTabs(sessionId, deletedSideChatIds)
      })
      return () => { setDeletedSessionsHook(null) }
    }, 'dsh-chat-manager: side-chat cascade tabs')
    // A restored layout can name a side chat that was deleted while another
    // Session was on screen. The registry plus the Session list decide; both
    // must be ready, so a half-loaded page can never close a real side chat.
    sideCtx.effect(() => {
      const prune = () => {
        const current = sidebarRight.mounted.getSnapshot()
        if (current !== undefined) pruneStaleSideChatTabs(current)
      }
      const disposers = [
        chatStateSource.subscribe(prune),
        sidebarRight.mounted.subscribe(prune),
        sessions.list.subscribe(prune),
      ]
      prune()
      return () => { for (const dispose of disposers) dispose() }
    }, 'dsh-chat-manager: stale side-chat tabs')
    const sideChatT = sideCtx.locale.bind(NS)
    // One resource protocol serves every side chat: the address names the child
    // Session, and this provider holds that Session retained — which is what
    // makes its transcript live — until the last tab occurrence releases it.
    // A Session that does not exist answers a successful frame with no
    // reference: a tab must be able to say "it is gone", and a throwing provider
    // would surface as an unhandled rejection inside the resource registry.
    sideCtx.effect(() => resources.register({
      protocol: SIDE_CHAT_PROTOCOL,
      async *open(address: string, { signal }: { readonly signal: AbortSignal }) {
        const parsed = parseSideChatAddress(address)
        if (parsed === undefined) {
          yield { ok: true as const, value: { reference: undefined } }
          return
        }
        if (signal.aborted) return
        let reference: SessionReference | undefined
        let lastError: unknown
        // A restored layout mounts before the Host list arrives, so a tab can
        // name a Session the controller does not know yet. Wait while the
        // baseline is still pending; once it is ready, absence is the answer —
        // the Host does not have that Session, and the tab says so.
        for (let attempt = 0; ; attempt += 1) {
          if (signal.aborted) return
          try {
            // 0.3.0 assembles a Conversation only while some reference retains
            // its `conversation` facet; without it the side chat renders an
            // empty transcript. The 0.2.x controller ignores the extra field.
            const retainOptions = { source: 'sideChatView' as const, signal, facets: { conversation: true } }
            reference = sessions.retain(parsed.childSessionId as SessionId, retainOptions)
            break
          } catch (err) {
            lastError = err
            if (sessions.list.getSnapshot().phase === 'ready' || attempt >= 40) break
            await new Promise<void>((resolve) => { window.setTimeout(resolve, 250) })
          }
        }
        if (reference === undefined) {
          console.warn(`dsh-chat-manager: side chat ${parsed.childSessionId} could not be opened:`, lastError)
          yield { ok: true as const, value: { reference: undefined } }
          return
        }
        try {
          yield { ok: true as const, value: { reference } }
          await untilAborted(signal)
        } finally {
          reference.release()
        }
      },
    }), 'dsh-chat-manager: side-chat resource')
    // The tab type: claims the address namespace and contributes the guide card
    // that opens a new side chat from 开始.
    sideCtx.effect(() => sidebarRightTabs.register(sideChatTabDefinition({
      title: () => sideChatT('sideChat.title'),
      description: () => sideChatT('sideChat.guide.description'),
    }, address => sideChatTitleText(address, sideChatT))), 'dsh-chat-manager: side-chat tab type')
    // The body and its child conversation seat, keyed by the definition id —
    // the keyed dispatcher finds the body by the type in force for the kind.
    sideCtx.slots.inject('sidebar.right.pane.tab', () => sideCtx.slots.register({
      name: 'sidebar.right.pane.tab',
      key: SIDE_CHAT_TAB_ID,
      locale: NS,
      children: { 'chatManager.sideChat.conversation': { kind: 'single', scope: 'session' } },
    }, SideChatTab))
    sideCtx.slots.inject('chatManager.sideChat.conversation', () => sideCtx.slots.register({
      name: 'chatManager.sideChat.conversation',
    }, SideChatConversation))
    // Without this registration the chip keeps the title captured at open time,
    // which is the generic name for a tab restored before the registry snapshot.
    sideCtx.slots.inject('sidebar.right.pane.tab.title', () => sideCtx.slots.register({
      name: 'sidebar.right.pane.tab.title', key: SIDE_CHAT_TAB_ID, locale: NS,
    }, SideChatTitle))
    // The second entry: both session-pane areas' row menus, between 分叉会话 and
    // 归档. It is registered here (not beside the other row actions) because it
    // only works with a right Sidebar, and an entry that cannot work must not
    // appear.
    const sideChatInjected = (): SideChatMenuItemInjected => ({
      newSideChat: (sessionId) => {
        void openSideChat(sessionId).catch((reason: unknown) => {
          notify({ kind: 'sideChatFailed', message: sideChatFailureText(reason, sideChatT) })
        })
      },
    })
    sideCtx.slots.inject('sidebar.workspaces.session.menu.item', function* () {
      yield sideCtx.slots.register({
        name: 'sidebar.workspaces.session.menu.item',
        id: 'side-chat',
        order: 350,
        locale: NS,
        inject: sideChatInjected,
      }, NewSideChatMenuItem)
    })
    // ---- the selection popover ------------------------------------------
    // The built-in quote action opens the platform's selection surface on any
    // text selection, and that surface renders exactly one component: the entry
    // keyed by the interaction id that opened it. So the extra action cannot be
    // appended beside it — this plugin registers a component under the SAME key
    // and a LOWER priority (lowest priority renders), which shadows the cell and
    // renders both actions itself. See QuoteAction.tsx.
    sideCtx.slots.inject('conversation.chat.text-interaction', function* () {
      yield sideCtx.slots.register({
        name: 'conversation.chat.text-interaction', key: 'quote', priority: -1, locale: NS,
      }, SideChatQuoteActions)
      // The fallback for a composition where the built-in provider is disabled:
      // its interaction id never opens the surface then, so this plugin offers
      // its own id — and the key under that id — with the same component.
      yield sideCtx.slots.register({
        name: 'conversation.chat.text-interaction', key: SIDE_CHAT_QUOTE_INTERACTION, locale: NS,
      }, SideChatQuoteActions)
    })
    // The interaction id is registered when the conversation service appears,
    // not injected up front: `ui-conversation` waits for the `uiWorkspace` this
    // plugin provides, so requiring it here would deadlock the two. `ctx.inject`
    // runs the registration inside a fiber that owns it, exactly once the
    // service is there.
    sideCtx.inject(['uiConversation'], (conversationCtx) => {
      conversationCtx.effect(() => conversationCtx.uiConversation.interactions.register({
        id: SIDE_CHAT_QUOTE_INTERACTION,
        onInteraction(request) {
          // The built-in action's admission, mirrored: a selection gesture, text
          // present, and a Session whose composer can accept a quote.
          if (request.trigger !== 'selection' || request.readText() === null) return
          const binding = sessions.binding(request.sessionId)
          if (binding === undefined) return
          const session = binding.session.getSnapshot()
          if (session.removed || (session.subagent !== null && session.subagent.address.mode !== 'continuable')) return
          request.open()
        },
      }), 'dsh-chat-manager: side-chat quote interaction')
    })
    // ---- closing a side-chat tab ----------------------------------------
    // The hook is synchronous and runs before the tab is removed; it may not
    // throw (that keeps the tab open and logs `Sidebar tab close failed`) and
    // may not await. So it only parks the tab for the confirmation dialog that
    // answers right after the close. Collapsing the Sidebar fires no close hook
    // at all, which is what makes "收起不删除" true.
    sideCtx.effect(() => sidebarRight.registerCloseHandler(SIDE_CHAT_KIND, (sessionId, tab) => {
      try {
        queueSideChatClose(sessionId, tab.contentId)
      } catch (err) {
        console.warn('dsh-chat-manager: a closed side-chat tab could not be handled:', err)
      }
    }), 'dsh-chat-manager: side-chat close handler')
    const sideChatDeleteInjected = (): SideChatDeleteInjected => ({
      settleSideChatDelete,
      cancelSideChatDelete,
      confirmSideChatDelete,
      stopAndDeleteSideChat,
    })
    sideCtx.slots.inject('shell.overlay', () => sideCtx.slots.register({
      name: 'shell.overlay', id: 'workspace.side-chat-delete', locale: NS, inject: sideChatDeleteInjected,
    }, SideChatDeleteDialog))
  })
  // The entries above mount only once the right-Sidebar services arrive. If the
  // composition never provides them (a build without that Sidebar), say so once
  // instead of leaving the user wondering where the entries went. The check is
  // late and re-reads the services: a slow cold boot must not be reported as a
  // missing Sidebar.
  ctx.effect(() => {
    const timer = window.setTimeout(() => {
      if (sideChatsWired) return
      if (ctx.get('sidebarRightTabs') !== undefined || ctx.get('sidebarRight') !== undefined
        || ctx.get('resources') !== undefined) return
      console.warn('dsh-chat-manager: this composition has no right Sidebar; side chats are off')
    }, 30000)
    return () => { window.clearTimeout(timer) }
  }, 'dsh-chat-manager: side-chat services warning')
}

/**
 * Resolve once the signal aborts; an already-aborted signal resolves at once.
 * @param signal - the lifetime to wait on.
 * @returns a promise that never rejects.
 */
function untilAborted(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve()
  return new Promise<void>((resolve) => {
    signal.addEventListener('abort', () => { resolve() }, { once: true })
  })
}

/**
 * The activity a Host `workspace/session-active` refusal reported, or nothing
 * for any other failure. The class identity check goes by name: client plugin
 * bundles do not share error-class identity.
 */
function activeSessionRefusal(reason: unknown): readonly SessionActivity[] | undefined {
  if (!(reason instanceof Error) || reason.name !== 'WorkspaceArchiveError') return undefined
  const { rpcError } = reason as WorkspaceArchiveError
  return rpcError.code === 'workspace/session-active' ? rpcError.details.activity : undefined
}

/**
 * Poll one synchronous probe until it answers or the attempt budget runs out.
 * The chat routes cross two asynchronous boundaries (the Host registry write
 * and the client stream that mirrors it), so the opener waits on observed state
 * rather than on a fixed delay.
 * @param probe - returns the resolved value, or undefined while it is not ready.
 * @param attempts - maximum probes before giving up.
 * @param intervalMs - pause between probes.
 * @returns the first resolved value, or undefined when the budget ran out.
 */
async function waitFor<T>(probe: () => T | undefined, attempts: number, intervalMs = 250): Promise<T | undefined> {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const value = probe()
    if (value !== undefined) return value
    await new Promise<void>(resolve => { window.setTimeout(resolve, intervalMs) })
  }
  return undefined
}
