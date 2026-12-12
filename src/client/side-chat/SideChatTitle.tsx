/**
 * The tab chip's live title: "侧边聊天 N", with N read from the Host registry.
 *
 * A title registration is optional — without one the chip shows the string the
 * registry captured at open time. Registering it is what keeps the number
 * correct in the two cases the captured string cannot cover: a tab restored
 * before the registry snapshot arrived, and a row-menu entry that opened the
 * side chat of a Session the window had not switched to yet.
 */
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { sideChatTitleText } from './state.ts'

/** The title registration's props. */
export type SideChatTitleProps = PropsRuntime<'sidebar.right.pane.tab.title'> & PropsLocale<'workspace'>

/**
 * Render the chip title for one side-chat tab.
 * @param props - the tab-info seat and the dictionary.
 * @returns the localized title.
 */
export function SideChatTitle({ useTabInfo, t }: SideChatTitleProps) {
  const { tab } = useTabInfo()
  return <>{sideChatTitleText(tab.contentId, t, tab.title)}</>
}
