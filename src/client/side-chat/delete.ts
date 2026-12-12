/**
 * Closing a side-chat tab, which means deleting its Session after a
 * confirmation.
 *
 * The platform's close hook is SYNCHRONOUS and runs before the tab is removed;
 * a handler that throws keeps the tab open and logs `Sidebar tab close failed`.
 * So this file never asks for anything during the close itself: it parks the
 * closed tab in a request store, the tab closes as usual, and the confirmation
 * dialog — the plugin's existing destructive dialog — answers afterwards. That
 * ordering is the feature's one deliberate compromise: cancelling has to reopen
 * the tab, which is visible as a short disappearance.
 *
 * Collapsing the Sidebar runs no close hook at all (the platform only fires it
 * for explicit closes), so "收起侧边栏不删除" needs no code here — it is a fact
 * of the hook, pinned by the acceptance probe.
 */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionActivity } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { deleteSessionOnce } from '../addon/chat-runtime.ts'
import { parseSideChatAddress } from './address.ts'
import {
  consumeSideChatCloseSuppression, dropSideChatPrefill, notifySideChat, reopenSideChatTab, sideChatTranslate,
  suppressSideChatClose,
} from './state.ts'

/** One tab that was closed and is waiting for its confirmation. */
export interface SideChatDeleteTarget {
  /** The Session whose Sidebar held the tab (needed to reopen it there). */
  readonly sessionId: SessionId
  /** The side chat's own Session. */
  readonly childSessionId: SessionId
  /** The address the tab is reopened at. */
  readonly address: string
}

/** The pending close, or the stop-and-delete step that follows a refusal. */
export interface SideChatDeleteRequest {
  readonly targets: readonly SideChatDeleteTarget[]
  /**
   * The work the Host reported for these side chats. Present only on the second
   * step: the first confirmation's targets all come back here when the Host
   * refuses them for running work.
   */
  readonly busy?: readonly SessionActivity[]
}

/** The pending close. Module-level: the tab that raised it unmounts first. */
export const sideChatDeleteSource = createSnapshotStore<SideChatDeleteRequest | null>(null)

/** Close hooks fire per tab; a batch ("close others", "close right") is one confirmation. */
const pending: SideChatDeleteTarget[] = []
let flushScheduled = false

/**
 * Park one closed side-chat tab for confirmation. Called from the platform's
 * close hook, so it must never throw and must never await.
 * @param sessionId - the Session whose Sidebar the tab belonged to.
 * @param contentId - the tab's address.
 */
export function queueSideChatClose(sessionId: SessionId, contentId: string): void {
  const parsed = parseSideChatAddress(contentId)
  if (parsed === undefined) return
  // A parked prefill belongs to a composer that will never mount now; dropping
  // it on close is what keeps the one-shot handoff one-shot.
  dropSideChatPrefill(parsed.childSessionId)
  // A close the plugin performed itself (a cascade delete already removed this
  // Session) never asks for confirmation: the side chat is already gone.
  if (consumeSideChatCloseSuppression(contentId)) return
  pending.push({ sessionId, childSessionId: parsed.childSessionId as SessionId, address: contentId })
  if (flushScheduled) return
  flushScheduled = true
  // A microtask merges every hook of one batch: the platform closes a "close
  // others" set in one synchronous loop, so a per-hook dialog would stack.
  queueMicrotask(flushClosedTabs)
}

/** Turn the parked tabs into one request, merging into a confirmation still on screen. */
function flushClosedTabs(): void {
  flushScheduled = false
  const batch = pending.splice(0, pending.length)
  if (batch.length === 0) return
  const current = sideChatDeleteSource.getSnapshot()
  if (current !== null && current.busy === undefined) {
    // A confirmation is already up — "close others" can close its tabs one at a
    // time, with a render between them. The batch joins the open request instead
    // of replacing it, so the dialog ends up naming every side chat that was
    // closed and one cancel brings them all back.
    const known = new Set(current.targets.map(target => target.address))
    const added = batch.filter(target => !known.has(target.address))
    if (added.length === 0) return
    sideChatDeleteSource.set({ targets: [...current.targets, ...added] })
    return
  }
  sideChatDeleteSource.set({ targets: batch })
}

/**
 * The dialog's dismissal: reopen what is still only closed, then clear.
 *
 * It is also what ConfirmDeleteDialog calls after a successful delete, which is
 * why a completed delete clears the store BEFORE resolving — then this finds
 * nothing to reopen. On the stop-and-delete step it does nothing at all: that
 * step's own dialog owns the targets now.
 */
export function settleSideChatDelete(): void {
  const request = sideChatDeleteSource.getSnapshot()
  if (request === null) return
  if (request.busy !== undefined) return
  sideChatDeleteSource.set(null)
  // Cancelling reopens the tabs. The parked prefill was already dropped when the
  // tab closed (close ends the handoff), so the composer comes back empty.
  void reopenTargets(request.targets)
}

/** The stop-and-delete step's dismissal: the side chats survive, so their tabs come back. */
export function cancelSideChatDelete(): void {
  const request = sideChatDeleteSource.getSnapshot()
  if (request === null) return
  sideChatDeleteSource.set(null)
  void reopenTargets(request.targets)
}

/**
 * Delete every target; on a refusal for running work, carry what remains into
 * the stop-and-delete step instead of closing.
 * @param request - the pending close.
 * @returns nothing; the store reflects what is left.
 */
export async function confirmSideChatDelete(request: SideChatDeleteRequest): Promise<void> {
  const refused: SideChatDeleteTarget[] = []
  const failed: SideChatDeleteTarget[] = []
  const activity: SessionActivity[] = []
  for (const target of request.targets) {
    try {
      const outcome = await deleteSessionOnce(target.childSessionId)
      if (outcome.status === 'busy') {
        refused.push(target)
        activity.push(...outcome.activity)
      }
    } catch (reason) {
      failed.push(target)
      reportDeleteFailure(reason)
    }
  }
  if (refused.length > 0) {
    // Stay open on the second step. The first dialog's onClose then finds
    // `busy` set and leaves the store alone.
    sideChatDeleteSource.set({ targets: refused, busy: activity })
    await reopenTargets(failed)
    return
  }
  sideChatDeleteSource.set(null)
  await reopenTargets(failed)
}

/**
 * The confirmed stop-and-delete: same Host route, this time allowed to stop the
 * running work. A target this still cannot delete is reopened and reported.
 * @param request - the step's targets.
 */
export async function stopAndDeleteSideChat(request: SideChatDeleteRequest): Promise<void> {
  const failed: SideChatDeleteTarget[] = []
  for (const target of request.targets) {
    try {
      await deleteSessionOnce(target.childSessionId, { stopActivity: true })
    } catch (reason) {
      failed.push(target)
      reportDeleteFailure(reason)
    }
  }
  sideChatDeleteStoreReset()
  await reopenTargets(failed)
}

/** Clear the request without reopening anything (the targets are gone). */
function sideChatDeleteStoreReset(): void {
  sideChatDeleteSource.set(null)
}

/**
 * Close the tab of a side chat whose Session is already gone, without asking the
 * user to "delete" it again.
 *
 * The tab body's own close action is not a user-initiated tab close: the page
 * has already said the side chat no longer exists, so raising the usual delete
 * confirmation would be a dialog about nothing (and cancelling it would reopen
 * the same dead page). The close hook is suppressed and the Host registration
 * is cleaned in the background — the delete route treats a ghost id as an
 * accounting-only delete and answers 200.
 * @param address - the dead tab's address.
 */
export function closeGoneSideChat(address: string): void {
  const parsed = parseSideChatAddress(address)
  if (parsed === undefined) return
  suppressSideChatClose(address)
  void deleteSessionOnce(parsed.childSessionId as SessionId).catch((reason: unknown) => {
    console.warn('dsh-chat-manager: the gone side chat’s registration could not be cleaned:', reason)
  })
}

/**
 * Tell the person one delete failed, in the Host's own words.
 *
 * A tab that silently comes back after "删除" reads as a broken dialog: the
 * delete failed, and saying so is the only honest report. The tab still reopens
 * (the conversation is intact), so the notice and the reappearing tab describe
 * the same fact.
 * @param reason - the Host's failure.
 */
function reportDeleteFailure(reason: unknown): void {
  const message = reason instanceof Error && reason.message ? reason.message : String(reason)
  notifySideChat({ kind: 'sideChatFailed', message: sideChatTranslate('sideChat.delete.failed', { message }) })
  console.warn('dsh-chat-manager: a side chat could not be deleted:', reason)
}

/**
 * Reopen tabs, reporting the ones that could not come back.
 * @param targets - the side chats whose tabs must return.
 */
async function reopenTargets(targets: readonly SideChatDeleteTarget[]): Promise<void> {
  for (const target of targets) {
    try {
      await reopenSideChatTab(target.sessionId, target.address)
    } catch (reason: unknown) {
      console.warn('dsh-chat-manager: the side-chat tab could not be reopened:', reason)
      const message = reason instanceof Error && reason.message ? reason.message : String(reason)
      notifySideChat({ kind: 'sideChatFailed', message: sideChatTranslate('sideChat.failed.generic', { message }) })
    }
  }
}
