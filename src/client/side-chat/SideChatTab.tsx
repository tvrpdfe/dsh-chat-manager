/**
 * The right-Sidebar tab body of one side chat.
 *
 * One registration serves two addresses, intentionally:
 * - `sidebar://side-chat` — the page the guide card opens (a page type
 *   opened by kind). Its body creates the fork and replaces itself with the
 *   real tab in one step, so the extra page never outlives its own creation.
 * - `dsh-resource://sidechat/session/<childSessionId>` — the real tab. The
 *   address carries the Session id because the layout persists `contentId` and
 *   nothing else, so this is what makes a restart restore its side chats.
 *
 * The conversation is the platform's own content component rendered for the
 * child Session (see `SideChatConversation`), inside a `SessionProvider` bound
 * to the reference this tab holds. The tab does not touch the main view: the
 * on-screen Session stays the parent, which is what "side chat" means.
 */
import { useEffect, useRef, useState } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { SidebarRightTabInfo } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import css from './SideChat.module.css'
import './contract.ts'
import { parseSideChatAddress } from './address.ts'
import { closeGoneSideChat } from './delete.ts'
import { createSideChat, discardSideChat, sideChatFailureText, sideChatTitleText } from './state.ts'

/** One tab's live record, as the tab-info seat hands it to a body. */
type SideChatTabRecord = SidebarRightTabInfo['tab']

/**
 * The tab body's props: the tab-info seat, the child conversation seat, and the
 * plugin's dictionary.
 */
export type SideChatTabProps =
  PropsRuntime<'sidebar.right.pane.tab'>
  & PropsRenderSlots<'chatManager.sideChat.conversation'>
  & PropsLocale<'workspace'>

/**
 * Render the tab for the address it was opened at.
 * @param props - the tab hook, the resource hook, the Session provider, the child seat, and the dictionary.
 * @returns the side-chat tab body.
 */
export function SideChatTab({ sessionId, useTabInfo, useResource, SessionProvider, renderSlot, t }: SideChatTabProps) {
  const { tab } = useTabInfo()
  // Always requested, whatever the address is: the platform's rules of hooks
  // apply to the resource seat like any other hook, and a page address simply
  // resolves to a protocol nothing serves (`status: 'none'`).
  const resource = useResource<'sidechat'>(tab.contentId)
  const parsed = parseSideChatAddress(tab.contentId)
  if (parsed === undefined) return <SideChatLauncher tab={tab} sessionId={sessionId} t={t} />
  const reference = resource.value === undefined ? undefined : resource.value.reference
  if (reference !== undefined) {
    return (
      <div className={css.root} data-side-chat-tab={parsed.childSessionId}>
        <div className={css.banner} data-side-chat-banner="">
          <strong>{sideChatTitleText(tab.contentId, t, tab.title)}</strong>
          {` · ${t('sideChat.banner')}`}
        </div>
        <div className={css.conversation}>
          <SessionProvider session={reference}>
            {renderSlot('chatManager.sideChat.conversation', {})}
          </SessionProvider>
        </div>
      </div>
    )
  }
  // Two endings without a reference: the Session is gone (the resource answered
  // with no reference), or the tab failed to open. Only the first is proof of a
  // missing Session, so only the first cleans up its registration on close; the
  // second keeps the normal close path and says so in its copy.
  const gone = resource.value !== undefined
  const failed = !gone && resource.status === 'failed'
  return (
    <div className={css.root} data-side-chat-tab={parsed.childSessionId}>
      <SideChatStatePage
        title={gone ? t('sideChat.dead.title') : failed ? t('sideChat.openFailed.title') : t('sideChat.opening')}
        description={gone ? t('sideChat.dead.desc') : failed ? t('sideChat.openFailed.desc') : undefined}
        actionLabel={t('sideChat.closeTab')}
        onAction={() => {
          if (gone) closeGoneSideChat(tab.contentId)
          tab.actions.close()
        }}
      />
    </div>
  )
}

/**
 * The page the guide card opens: create the side chat, then become its tab.
 *
 * The replacement is what keeps the guide's own behavior intact — the card
 * "opens a page in the guide's place" — without teaching the guide about side
 * chats. A tab closed before the fork settles deletes what it just created, so
 * a user who changes their mind leaves no hidden Session behind.
 * @param props - the live tab record, the parent Session, and the dictionary.
 * @returns the creating page, or the failure page with the reason.
 */
function SideChatLauncher({ tab, sessionId, t }: {
  tab: SideChatTabRecord
  sessionId: SideChatTabProps['sessionId']
  t: SideChatTabProps['t']
}) {
  const [failure, setFailure] = useState<string | null>(null)
  // One creation per tab record. A ref, not a dependency: a re-render between
  // the effect and the fork's answer must not start a second fork.
  const started = useRef(false)
  useEffect(() => {
    if (started.current) return
    started.current = true
    createSideChat(sessionId).then((created) => {
      if (tab.signal.aborted) {
        // The tab went away while its fork was being created: the child is a
        // hidden Session with no tab, i.e. exactly the orphan the registry
        // exists to prevent. Best-effort, like every cleanup on this path.
        void discardSideChat(created.childSessionId)
        return
      }
      tab.actions.openResource(created.address, { replaceTab: true })
    }).catch((reason: unknown) => {
      setFailure(sideChatFailureText(reason, t))
    })
  }, [sessionId, t, tab])
  if (failure !== null) {
    return (
      <SideChatStatePage
        title={t('sideChat.failed.title')}
        description={failure}
        actionLabel={t('sideChat.closeTab')}
        onAction={() => { tab.actions.close() }}
      />
    )
  }
  return <SideChatStatePage title={t('sideChat.creating')} />
}

/**
 * The tab's empty/notice page: a title, an optional explanation, and one action.
 * @param props - the copy, and whether the page offers a button.
 * @returns the page.
 */
function SideChatStatePage({ title, description, actionLabel, onAction }: {
  title: string
  description?: string | undefined
  actionLabel?: string | undefined
  onAction?: (() => void) | undefined
}) {
  return (
    <div className={css.state} data-side-chat-state="">
      <div className={css.stateTitle}>{title}</div>
      {description !== undefined && <div className={css.stateText}>{description}</div>}
      {actionLabel !== undefined && onAction !== undefined && (
        <Button variant="outline" className={css.stateAction} onClick={onAction}>{actionLabel}</Button>
      )}
    </div>
  )
}
