/**
 * The selection popover, with the built-in quote action plus this plugin's
 * "侧边聊天中引用文本".
 *
 * Why one component renders both buttons. The platform's selection surface is a
 * keyed slot that renders exactly ONE component — the entry whose interaction id
 * opened it — and the built-in quote action (`message-quotes`) opens it on every
 * valid selection. So a second action cannot be appended beside it: it has to
 * take over the same cell. This plugin registers a component under the SAME key
 * at a lower priority (lowest priority renders), which is the platform's
 * documented way to shadow an extension seat, and renders the built-in action
 * first, byte-for-byte in behavior (same `insertQuote` call, same clear and
 * dismiss), so replacing the cell changes nothing about it.
 *
 * The second registration exists for the composition where `message-quotes` is
 * disabled: its own interaction id never opens the surface then, so this plugin
 * registers an interaction too. Whichever interaction wins the dispatch, this
 * component is what the surface shows.
 *
 * A side chat's own conversation does not offer the second action: one level of
 * "temporary" is the contract, and a side chat of a side chat has no parent chat
 * folder to inherit.
 */
import { useEffect } from 'react'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import css from './SideChat.module.css'
import {
  builtinQuoteLabel, isSideChatSession, notifySideChat, openSideChat, sideChatFailureText,
} from './state.ts'

/**
 * This plugin's own selection-interaction id: the fallback for a composition
 * without `message-quotes`. It is also the key its second keyed entry registers
 * under, because the surface dispatches on the id that opened it.
 */
export const SIDE_CHAT_QUOTE_INTERACTION = 'chat-manager.side-chat-quote'

/** The popover component's props: the surface's actions and the session kit. */
export type SideChatQuoteActionProps =
  PropsRuntime<'conversation.chat.text-interaction'>
  & PropsLocale<'workspace'>

/**
 * Render the two selection actions.
 * @param props - the surface's read/dismiss/clear actions, the composer actions, the session snapshot, and the dictionary.
 * @returns the popover row, or null when the Session cannot take input.
 */
export function SideChatQuoteActions({
  sessionId, dismiss, readText, clearSelection, inputActions, useSession, t,
}: SideChatQuoteActionProps) {
  // The admission rule the built-in action applies too: a Session that was
  // removed, or a one-shot subagent conversation, has no composer to quote into.
  const enabled = useSession(state => !state.removed
    && (state.subagent === null || state.subagent.address.mode === 'continuable'))
  useEffect(() => {
    if (!enabled) dismiss()
  }, [enabled, dismiss])
  if (!enabled) return null
  const builtinLabel = builtinQuoteLabel() ?? t('sideChat.quote.builtin')
  return (
    <div className={css.quoteActions} data-side-chat-quote="">
      <button
        type="button"
        className={css.quoteAction}
        aria-label={builtinLabel}
        data-side-chat-quote-builtin=""
        onPointerDown={(event) => { event.preventDefault() }}
        onClick={() => {
          const text = readText()
          if (text === null) {
            dismiss()
            return
          }
          // The platform transforms the text into a quote block itself (one
          // `> ` per line); passing it raw is what the shipped button does.
          if (!inputActions.insertQuote(text)) return
          clearSelection()
          dismiss()
        }}
      >
        {builtinLabel}
      </button>
      {!isSideChatSession(sessionId) && (
        <button
          type="button"
          className={css.quoteAction}
          aria-label={t('sideChat.quote.action')}
          data-side-chat-quote-action=""
          onPointerDown={(event) => { event.preventDefault() }}
          onClick={() => {
            const text = readText()
            if (text === null) {
              dismiss()
              return
            }
            // The popover closes before the fork starts: the side chat's own
            // composer is where the quote is going, and leaving the selection
            // highlighted would suggest it stayed here.
            clearSelection()
            dismiss()
            void openSideChat(sessionId, { prefill: text }).catch((reason: unknown) => {
              notifySideChat({ kind: 'sideChatFailed', message: sideChatFailureText(reason, t) })
            })
          }}
        >
          {t('sideChat.quote.action')}
        </button>
      )}
    </div>
  )
}
