/**
 * The address a side-chat tab is opened at.
 *
 * A side chat is identified by the Session it was forked into, and the address
 * is the ONLY identity that survives a restart: the right Sidebar persists a tab
 * as `{ id, kind, contentId, title }` and drops `navigation.params`, so anything
 * the body needs after a reload must be re-derivable from `contentId`. Encoding
 * the child Session id in the path is what makes restoring a layout restore its
 * side chats (`ui-subagent`'s sidebar chat uses the same shape for the same
 * reason).
 *
 * The protocol segment also matters: the tab type claims `dsh-resource://sidechat/**`
 * so the platform routes such an address to this plugin and no other, and
 * `ctx.resources` serves the retained Session behind it under the same key.
 */

/** Protocol key of a side-chat resource address (the URL host, lower-case). */
export const SIDE_CHAT_PROTOCOL = 'sidechat'

/** The glob pattern the tab type claims. */
export const SIDE_CHAT_ADDRESS_PATTERN = `dsh-resource://${SIDE_CHAT_PROTOCOL}/**`

/** One parsed side-chat address. */
export interface SideChatAddress {
  /** The forked Session this tab shows. */
  readonly childSessionId: string
}

/**
 * Compose the address of one side chat.
 * @param childSessionId - the forked Session.
 * @returns its `dsh-resource://` address.
 */
export function sideChatAddress(childSessionId: string): string {
  return `dsh-resource://${SIDE_CHAT_PROTOCOL}/session/${encodeURIComponent(childSessionId)}`
}

/**
 * Read the Session out of a side-chat address.
 *
 * Parsed with `URL` rather than string prefixes, the way the platform reads the
 * protocol: the host is case-insensitive, and a trailing query or fragment
 * cannot smuggle a different path in. Anything that is not exactly
 * `dsh-resource://sidechat/session/<id>` names no side chat — which is also how
 * a launcher page (`sidebar://side-chat`, the platform's `pageAddress('side-chat')`)
 * is told apart from a real tab.
 * @param address - the tab's `contentId`.
 * @returns the child Session id, or `undefined` when this is not a side chat.
 */
export function parseSideChatAddress(address: string): SideChatAddress | undefined {
  let url: URL
  try {
    url = new URL(address)
  } catch {
    return undefined
  }
  if (url.protocol !== 'dsh-resource:') return undefined
  if (url.hostname.toLowerCase() !== SIDE_CHAT_PROTOCOL) return undefined
  const segments = url.pathname.split('/').filter(segment => segment !== '')
  if (segments.length !== 2 || segments[0] !== 'session') return undefined
  let childSessionId: string
  try {
    childSessionId = decodeURIComponent(segments[1])
  } catch {
    return undefined
  }
  return childSessionId === '' ? undefined : { childSessionId }
}
