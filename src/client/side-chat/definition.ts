/**
 * The side chat's tab-type definition: what addresses it owns, what its chip
 * says, and the guide card it offers.
 *
 * Two things are deliberate here.
 *
 * The `patterns` entry makes this a *resource* type: a side chat is opened at
 * `dsh-resource://sidechat/session/<childSessionId>`, and that address is the
 * only identity a restored layout keeps. The type is also opened *by kind* from
 * the guide card (`openTab(kind)`), which records a page address
 * (`sidebar://side-chat` — the platform's `pageAddress(kind)` is `sidebar://<kind>`)
 * instead — so `canOpen` accepts both, and the
 * body tells them apart by parsing. Without that, the guide card would have to
 * know which side chat to open before one exists.
 *
 * The guide entry sits at order 15: after 工作区文件 (10) and before
 * 新建终端 (20), which is the position the feature is specified at. It carries
 * no `commandId`: a shortcut for "one more temporary conversation" is not worth
 * claiming, and every entry that does not claim one shows none.
 */
import { IconBranchOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { SidebarRightTabDefinition } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import { SIDE_CHAT_ADDRESS_PATTERN, parseSideChatAddress } from './address.ts'
import { SIDE_CHAT_KIND } from './state.ts'

/**
 * This implementation's identity in the tab system. It is the key the body and
 * the title register under, so it must be unique among tab types — a package
 * name is the natural value.
 */
export const SIDE_CHAT_TAB_ID = 'dsh-chat-manager.side-chat'

/**
 * Whether this type opens an address.
 *
 * A `dsh-resource://sidechat/…` address is a real side chat; a `sidebar://`
 * address is the page the guide card opens (created once, then replaced by the
 * real tab). Anything else — including another plugin's resource — is not ours,
 * and refusing it here keeps a mis-aimed `openResource` from rendering a tab
 * that can only say "nothing to show".
 * @param address - the address a caller wants opened.
 * @returns whether this type will open it.
 */
export function canOpenSideChatAddress(address: string): boolean {
  // The guide card's page address is exactly `pageAddress(kind)`; a prefix test
  // would also claim a look-alike kind that is not ours.
  return address === 'sidebar://side-chat' || parseSideChatAddress(address) !== undefined
}

/** The copy the definition needs, read again on every use so a language change needs no re-registration. */
export interface SideChatDefinitionCopy {
  /** The tab's fallback title, and the guide card's title. */
  readonly title: () => string
  /** The one line under the guide card's title. */
  readonly description: () => string
}

/**
 * Build the tab-type registration.
 * @param copy - thunked copy (read at each use).
 * @param titleOf - the chip's title for one address.
 * @returns the definition to register.
 */
export function sideChatTabDefinition(
  copy: SideChatDefinitionCopy,
  titleOf: (address: string) => string,
): SidebarRightTabDefinition {
  return {
    id: SIDE_CHAT_TAB_ID,
    kind: SIDE_CHAT_KIND,
    // One tab per side chat, and a new side chat is a new address: several of
    // them can be open at once, which is the whole point.
    multiple: true,
    // A type from outside the product outranks the shipped viewers, which is
    // exactly what a plugin's own address namespace wants.
    priority: 'extension',
    patterns: [SIDE_CHAT_ADDRESS_PATTERN],
    canOpen: canOpenSideChatAddress,
    title: titleOf,
    guide: [{
      // Position inside the guide: between 工作区文件 (10) and 新建终端 (20).
      id: 'new',
      order: 15,
      title: copy.title,
      description: copy.description,
      icon: IconBranchOutlineRegular,
    }],
  }
}
