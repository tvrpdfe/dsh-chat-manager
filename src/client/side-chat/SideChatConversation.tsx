/**
 * The Conversation a side-chat tab hosts: the platform's own content component,
 * rendered for the child Session, with the view fixed to Chat and no main-view
 * header.
 *
 * This is the `ui-subagent` sidebar-chat shape, reproduced locally because that
 * package is not part of this profile: the tab body holds a `SessionProvider`
 * bound to the child's reference, this component sits inside it, and the
 * embedded occurrence inherits the child binding — the factory itself takes no
 * session id. Fixing the view to Chat is what removes the transcript/view tabs;
 * `variant: 'embedded'` removes the standalone hero frame.
 *
 * The quote handoff happens here too, next to the composer it targets: the
 * quote entry parks text before the tab exists, and this is the first moment a
 * composer for that Session is mounted. `insertQuote` builds the same atomic
 * chip the built-in 引用文本 action builds, so the prefilled block behaves
 * exactly like a hand-pasted quote, and nothing is sent.
 */
import { useEffect } from 'react'
import type { PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { ConversationViewsProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { takeSideChatPrefill } from './state.ts'

/** The child-session conversation host's props. */
export type SideChatConversationProps =
  PropsRuntime<'chatManager.sideChat.conversation'>
  & PropsRenderFactories

/**
 * A side chat normally inherits its parent's transcript and stays active; a
 * fork of a blank conversation can still reach the hero, where the Workspace
 * picker calls this callback. 0.3.0 requires it; resolving without adopting
 * keeps that picker from touching the main view.
 * @returns a resolved promise.
 */
function ignoreWorkspacePick(): Promise<void> {
  return Promise.resolve()
}

/**
 * Render one side chat's Conversation.
 * @param props - the session-scoped standard kit plus the factory seat.
 * @returns the embedded Conversation, transcript and composer.
 */
export function SideChatConversation({
  sessionId, useSession, useConversation, useSessions, inputActions, renderFactorySlot,
}: SideChatConversationProps) {
  const session = useSession(value => value)
  const conversation = useConversation(value => value)
  // The phase rule the platform's own embedded host uses: a session with any
  // activity (or any inherited transcript) is active, a session that has not
  // prompted is blank, and a blank one whose summary has not arrived is still
  // settling. A fresh side chat inherits the parent's transcript, so it is
  // active from the first render — except a fork of a blank conversation, which
  // shows the hero.
  const active = conversation.activeTargets.size > 0
    || (!session.blank && !session.awaitingFirstTurn)
    || session.running
  const shellPhase = active ? 'active' : session.promptAttempted ? 'engaging' : 'blank'
  const summaryBlank = useSessions(state => state.byId[sessionId]?.blank)
  const settling = shellPhase === 'blank' && session.openState === 'loading' && summaryBlank !== true
  const hero = shellPhase === 'blank' && (session.openState === 'open' || summaryBlank === true)
  const phase: 'settling' | 'hero' | 'active' = settling ? 'settling' : hero ? 'hero' : 'active'
  useEffect(() => {
    const text = takeSideChatPrefill(sessionId)
    if (text === undefined) return
    // The quote is a handoff, not a submission: no send, and the caret lands
    // after the quote so the next keystroke continues the question.
    if (!inputActions.insertQuote(text)) {
      console.warn('dsh-chat-manager: the side chat composer did not accept the quoted text')
    }
  }, [inputActions, sessionId])
  // 0.3.0's factory requires the Workspace picker's callback; the local
  // variable keeps the extra field type-compatible with the 0.2.x typings.
  const factoryInput = {
    variant: 'embedded' as const,
    phase,
    hero,
    onWorkspaceSelected: ignoreWorkspacePick,
  }
  return renderFactorySlot(
    'conversation.content',
    factoryInput,
    { slots: { views: FixedChatConversationView } },
  )
}

/**
 * The embedded occurrence's only view: the Chat transcript.
 * @param props - the view seat, narrowed to the factory's children.
 * @returns the chat transcript.
 */
export function FixedChatConversationView(props: ConversationViewsProps) {
  return <>{props.renderSlot('conversation.session', { view: 'chat' })}</>
}
