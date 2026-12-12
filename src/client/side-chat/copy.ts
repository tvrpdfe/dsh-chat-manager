/**
 * Copy shared by the two locale namespaces that name a side-chat cascade.
 *
 * The session row's delete dialog lives in the `workspace` dictionary and the
 * archived-session page in the `chatManager` one; both must say the same thing,
 * so the sentence is defined once and each dictionary points at it.
 */

/** Chinese cascade sentence, with `{n}` for the number of side chats. */
export const SIDE_CHAT_CASCADE_NOTE_ZH = '同时会删除该会话的 {n} 个侧边聊天。'

/** English cascade sentence, with `{n}` for the number of side chats. */
export const SIDE_CHAT_CASCADE_NOTE_EN = 'It also deletes this session’s {n} side chats.'
