/**
 * The side-chat row action: one `sidebar.workspaces.session.menu.item` row in
 * both session-pane areas, right after 分叉会话.
 *
 * It exists because the guide card is only reachable from a Sidebar that is
 * already open on the current Session; this row is the entry that does not care
 * where the window is. Both call the same flow (`openSideChat`), including the
 * "bring that Session on screen first" step for a row that is not the current
 * one — a second implementation here is how the two entries would drift.
 */
import { IconNewChatOutlineRegular, MenuItemButton } from '@deepseek-ai/dsh-client-ui-primitives'
import type { SessionMenuItemProps, SideChatMenuItemInjected } from '../contract/slots.ts'

/**
 * Menu row (order 350): between 分叉会话 (300) and 归档 (400).
 * @param props - owner share, menu open state, and the side-chat share.
 * @returns the row.
 */
export function NewSideChatMenuItem({
  sessionId, useMenuOpenState, newSideChat, t,
}: SessionMenuItemProps<SideChatMenuItemInjected>) {
  const [, setMenuOpen] = useMenuOpenState()
  return (
    <MenuItemButton
      icon={<IconNewChatOutlineRegular />}
      onSelect={() => {
        // The menu closes first: the row may unmount when the window switches
        // Sessions, and a menu left open would float over the new Session.
        setMenuOpen(false)
        newSideChat(sessionId)
      }}
    >
      {t('sideChat.menu.new')}
    </MenuItemButton>
  )
}
