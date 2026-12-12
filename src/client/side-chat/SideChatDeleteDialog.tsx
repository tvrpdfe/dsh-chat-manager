/**
 * The confirmation a closed side-chat tab raises, and the stop-and-delete step
 * that follows a Host refusal.
 *
 * It reuses the plugin's one destructive dialog, so a side chat's delete looks
 * and behaves like every other delete here — the difference is only the copy
 * (the main Session is untouched) and that cancelling reopens the tab. Both
 * steps read their targets from the module store the close hook parked them in,
 * because the tab that raised them is already gone.
 */
import { useSyncExternalStore } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import css from '../rows/WorkspaceBrowser.module.css'
import { ConfirmDeleteDialog } from '../addon/ConfirmDeleteDialog.tsx'
import { sideChatDeleteSource } from './delete.ts'
import type { SideChatDeleteRequest } from './delete.ts'
import { sideChatTitleText } from './state.ts'

/** The dialog's actions, wired by the client entry so the view stays a view. */
export interface SideChatDeleteInjected {
  /** Dismiss the first step (reopens the tabs when nothing was deleted). */
  settleSideChatDelete: () => void
  /** Dismiss the stop-and-delete step (always reopens). */
  cancelSideChatDelete: () => void
  /** Delete the targets; a refusal for running work moves to the second step. */
  confirmSideChatDelete: (request: SideChatDeleteRequest) => Promise<void>
  /** Delete the second step's targets, stopping their work first. */
  stopAndDeleteSideChat: (request: SideChatDeleteRequest) => Promise<void>
}

/** The overlay entry's props. */
export type SideChatDeleteDialogProps =
  PropsRuntime<'shell.overlay'>
  & PropsLocale<'workspace'>
  & InjectFace<SideChatDeleteInjected>

/**
 * Render whichever step the store is on.
 * @param props - the three actions and the dictionary.
 * @returns the open dialog, or null.
 */
export function SideChatDeleteDialog({
  settleSideChatDelete, cancelSideChatDelete, confirmSideChatDelete, stopAndDeleteSideChat, t,
}: SideChatDeleteDialogProps) {
  const request = useSyncExternalStore(sideChatDeleteSource.subscribe, sideChatDeleteSource.getSnapshot)
  if (request === null) return null
  const names = request.targets.map(target => sideChatTitleText(target.address, t)).join(t('archive.confirm.listSeparator'))
  const busy = request.busy !== undefined
  return (
    <ConfirmDeleteDialog
      key={`${busy ? 'stop' : 'confirm'}-${request.targets.map(target => target.childSessionId).join(',')}`}
      title={busy
        ? t('delete.busy.title')
        : request.targets.length === 1
          ? t('sideChat.delete.title')
          : t('sideChat.deleteMany.title', { n: request.targets.length })}
      description={busy
        ? t('delete.busy.desc', { name: names })
        : request.targets.length === 1
          ? t('sideChat.delete.desc')
          : t('sideChat.deleteMany.desc', { n: request.targets.length, names })}
      confirmLabel={busy ? t('delete.busy.action') : t('sideChat.delete.action')}
      pendingLabel={busy ? t('delete.busy.pending') : t('sideChat.delete.pending')}
      cancelLabel={t('cancel')}
      closeLabel={t('close')}
      onConfirm={busy
        ? () => stopAndDeleteSideChat(request)
        : () => confirmSideChatDelete(request)}
      onClose={busy ? cancelSideChatDelete : settleSideChatDelete}
    >
      {busy && request.busy !== undefined && (
        <ul className={css.archiveActivity} aria-label={t('delete.busy.activity')}>
          {request.busy.map(entry => (
            <li key={entry.kind}>{entry.kind === 'turn' ? t('archive.confirm.turn') : entry.kind}</li>
          ))}
        </ul>
      )}
    </ConfirmDeleteDialog>
  )
}
