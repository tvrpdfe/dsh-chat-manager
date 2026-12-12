/**
 * Declaration merges the side-chat surfaces need.
 *
 * Three separate registries are extended here, and each one is a type-only
 * contract with a runtime owner elsewhere:
 * - `SessionReferenceSourceMap` labels the retain this plugin holds on a side
 *   chat's Session while its tab is open (the Session Controller requires every
 *   reference to name its consumer).
 * - `ResourceProtocolMap` types the `useResource` value behind a side-chat
 *   address. `reference: undefined` is the "no such session" answer — a tab
 *   whose Session was deleted out of band reports it through a successful frame
 *   rather than a failure, because a provider that throws would surface as an
 *   unhandled rejection in the resource registry.
 * - `SlotMap` declares the session-scoped conversation seat the tab body hosts,
 *   which is what gives the body a `SessionProvider` for the child Session.
 */
import type { SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  interface SessionReferenceSourceMap {
    /** One side-chat tab holding its child Session open for as long as it is mounted. */
    sideChatView: unknown
  }
}

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface ResourceProtocolMap {
    /** One side chat, keyed by its child Session id. */
    sidechat: { readonly reference: SessionReference | undefined }
  }

  interface SlotMap {
    /** The Conversation occurrence hosted inside one side-chat tab. */
    'chatManager.sideChat.conversation': { kind: 'single'; scope: 'session' }
  }
}

export {}
