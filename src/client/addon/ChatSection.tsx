/**
 * The chat pane beside the workspace browser: the same visual language as the
 * workspace header (expandable search, add chat), listing chat Sessions only in
 * recency order with live statuses. Rows come from the same flat derivation as
 * the workspace lists, filtered to the chat root, and carry the same slot-driven
 * row menu — pin, rename, fork, archive, and the plugin's delete.
 */
import { useEffect, useMemo, useRef } from 'react'
import clsx from 'clsx'
import {
  IconCloseFillRegular, IconPlusOutlineRegular, IconSearchOutlineRegular, Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives'
import { SessionNodeItem } from '../rows/Rows.tsx'
import css from '../rows/WorkspaceBrowser.module.css'
import { SEARCH_QUERY_MAX_CODE_UNITS } from '../rows/WorkspaceBrowser.tsx'
import { deriveFlat, visibleSessionIds, type ArchivedFilter, type SessionRowState } from '../tree.ts'
import { isUnderChatRoot } from '../../shared/paths.ts'
import type { ChatSearchHit } from '../../shared/chat.ts'
import type { WorkspaceBrowserProps } from '../contract/slots.ts'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** Content hits bound to the query that produced them (never a newer query's). */
export interface ChatSearchHits {
  /** The normalized query these hits answer. */
  query: string
  items: readonly ChatSearchHit[]
}

interface ChatSectionProps {
  wide: boolean
  /** Global standard hook over the Session list snapshot. */
  useSessions: WorkspaceBrowserProps['useSessions']
  /** Global standard hook over the unified Session status map. */
  useSessionStatus: WorkspaceBrowserProps['useSessionStatus']
  /** Global standard hook over the Workspace Controller snapshot. */
  useWorkspaces: WorkspaceBrowserProps['useWorkspaces']
  /** Plugin-injected hook over the chat-folder state source. */
  useChat: WorkspaceBrowserProps['useChat']
  /** Global standard hook over the sidebar panel state, as the workspace lists read it. */
  usePanelInfo: WorkspaceBrowserProps['usePanelInfo']
  /** Child-seat renderer for the row action lists, shared with the workspace rows. */
  renderSlot: WorkspaceBrowserProps['renderSlot']
  /** The main-view Session (blank rows stay visible only for it). */
  currentId: SessionId | undefined
  /**
   * The archived filter the view menu is set to, read by the workspace pane from
   * the same store. The chat pane must honour the very same choice: hardcoding
   * the default here made the two panes disagree (「显示已归档」 mixed archived
   * rows into the workspace pane only, 「仅显示已归档」 emptied the chat pane).
   */
  archivedFilter: ArchivedFilter
  deletedSessionIds: ReadonlySet<SessionId>
  /**
   * Registered side chats. They live in the chat root like any chat, so the
   * membership test alone would list them here; the Host's registry is the one
   * fact that tells a temporary fork from a chat.
   */
  sideChatIds: ReadonlySet<SessionId>
  open: (sessionId: SessionId) => void
  /** Open the shared rename dialog from a row title double-click. */
  onRenameRequest: (sessionId: SessionId, currentTitle: string) => void
  onNewChat: () => void
  /**
   * Search state owned by the persistent browser body: the pane itself leaves
   * the tree while the rail is collapsed, so its query, expansion, hits and
   * in-flight flag have to outlive it.
   */
  query: string
  /** The sanitized, lower-cased query the pane filters and keys hits by. */
  normalizedQuery: string
  searchExpanded: boolean
  searching: boolean
  hits: ChatSearchHits
  /** Sanitize and store the query (the input's own bounds/escape/clear paths all land here). */
  setQuery: (value: string) => void
  setSearchExpanded: (expanded: boolean) => void
  t: WorkspaceBrowserProps['t']
}

/**
 * The chat pane: header (label + expandable search + add chat), then the chat
 * list. Archived Sessions and plugin tombstones leave through the same
 * visibility rules the workspace lists use, and membership is the chat root.
 * @param props - hook seats, the shared row-action renderer, the hoisted search
 *   state, and the pane copy.
 * @returns the pane, or null while the rail is collapsed.
 */
export function ChatSection({
  wide, useSessions, useSessionStatus, useWorkspaces, useChat, usePanelInfo, renderSlot, currentId,
  archivedFilter, deletedSessionIds, sideChatIds, open, onRenameRequest, onNewChat, query, normalizedQuery,
  searchExpanded, searching, hits, setQuery, setSearchExpanded, t,
}: ChatSectionProps) {
  const list = useSessions(s => s)
  const statuses = useSessionStatus(s => s)
  const archivedSessionIds = useWorkspaces(s => s.archivedSessionIds)
  const pinnedSessionIds = useWorkspaces(s => s.pinnedSessionIds)
  const chat = useChat(s => s)
  const chatRoot: string | null = typeof chat?.root === 'string' ? chat.root : null
  // Row selection drops while a panel is open, exactly as in the workspace
  // lists: with both panes visible they must agree on the selected row.
  const panelActive = usePanelInfo(info => info.activePanelId !== null)
  const rowCurrentId = panelActive ? undefined : currentId
  const searchRootRef = useRef<HTMLDivElement | null>(null)
  const searchInputRef = useRef<HTMLInputElement | null>(null)
  const sectionRef = useRef<HTMLDivElement | null>(null)
  const chatListRef = useRef<HTMLDivElement | null>(null)

  // Chat membership plus the shipped visibility rules: archived rows follow the
  // SAME filter the workspace pane is showing (one control, one answer in both
  // panes), blank rows only survive as the current Session, and the plugin's
  // tombstones stay hidden until the Host drops them.
  const chatNodes = useMemo(() => {
    const rowState: SessionRowState = {
      pinnedSessionIds,
      archivedSessionIds,
      archivedFilter,
    }
    const memberIds = visibleSessionIds(list, rowState.archivedSessionIds, archivedFilter)
    return deriveFlat(list, memberIds, rowState, statuses, deletedSessionIds)
      .filter(row => isUnderChatRoot(list.byId[row.id]?.cwd, chatRoot))
      .filter(row => !sideChatIds.has(row.id))
  }, [list, statuses, archivedSessionIds, pinnedSessionIds, archivedFilter, deletedSessionIds, chatRoot, sideChatIds])

  const shown = useMemo(() => {
    if (normalizedQuery === '') return chatNodes
    const matchedIds = new Set<string>()
    for (const node of chatNodes) {
      if (node.title === '') continue
      if (node.title.toLowerCase().includes(normalizedQuery)) matchedIds.add(node.id)
    }
    // Content hits count only for the query that produced them: while a newer
    // query's search is still in flight, the previous query's rows must not
    // ride along under it.
    if (hits.query === normalizedQuery) {
      for (const hit of hits.items) matchedIds.add(hit.sessionId)
    }
    return chatNodes.filter(node => matchedIds.has(node.id))
  }, [normalizedQuery, chatNodes, hits])

  useEffect(() => {
    if (!wide || !searchExpanded) return
    searchInputRef.current?.focus({ preventScroll: true })
  }, [wide, searchExpanded])

  useEffect(() => {
    const element = sectionRef.current
    if (!wide || element === null) return
    // The shell's scroll hand-off listens for wheel events on the sidebar
    // scroll area in the bubble phase and redirects them to the section
    // scroller it bound (the workspace list). Keep the chat pane's wheel
    // events native: stop the bubble here, never prevent the default. While
    // the shell viewport can still scroll down, `.chatList` is hidden by the
    // container query; the shell must keep that gesture, or the chat list
    // would be stranded with neither container able to move.
    const onWheel = (event: WheelEvent): void => {
      const list = chatListRef.current
      if (list !== null && getComputedStyle(list).overflowY === 'hidden') return
      event.stopPropagation()
    }
    element.addEventListener('wheel', onWheel, { passive: true })
    return () => { element.removeEventListener('wheel', onWheel) }
  }, [wide])

  useEffect(() => {
    if (!wide || !searchExpanded) return
    const onClick = (event: MouseEvent): void => {
      if (!(event.target instanceof Node) || searchRootRef.current?.contains(event.target) === true) return
      searchInputRef.current?.blur()
      if (normalizedQuery !== '') return
      setSearchExpanded(false)
    }
    document.addEventListener('click', onClick)
    return () => { document.removeEventListener('click', onClick) }
  }, [normalizedQuery, wide, searchExpanded])

  if (!wide) return null
  const now = Date.now()
  return (
    <div ref={sectionRef} className={css.chatSection}>
      <div className={css.sectionHeader}>
        <span className={clsx(css.sectionLabel, css.wide, searchExpanded && css.sectionLabelHidden)}>
          {t('chat.section')}
        </span>
        <div className={clsx(css.searchSlot, searchExpanded && css.searchSlotExpanded)}>
          <div
            ref={searchRootRef}
            className={clsx(css.search, searchExpanded && css.searchExpanded)}
            onClick={() => { setSearchExpanded(true); searchInputRef.current?.focus() }}
          >
            <Tooltip label={t('search')} side="bottom" delayMs={500} disabled={searchExpanded}>
              <button
                type="button"
                className={css.searchButton}
                aria-label={t('chat.search.aria')}
                aria-expanded={searchExpanded}
                onClick={() => { setSearchExpanded(true) }}
              >
                <IconSearchOutlineRegular size={searchExpanded ? 11 : 14} />
              </button>
            </Tooltip>
            <input
              ref={searchInputRef}
              className={css.searchInput}
              type="text"
              placeholder={t('chat.search.placeholder')}
              maxLength={SEARCH_QUERY_MAX_CODE_UNITS}
              value={query}
              tabIndex={searchExpanded ? 0 : -1}
              onChange={(e) => { setQuery(e.target.value) }}
              onKeyDown={(e) => {
                if (e.key !== 'Escape') return
                setQuery('')
                setSearchExpanded(false)
              }}
            />
            {searchExpanded && (
              <button
                type="button"
                className={css.clearButton}
                aria-label={t('search.clear')}
                onClick={(e) => {
                  e.stopPropagation()
                  setQuery('')
                  setSearchExpanded(false)
                }}
              >
                <IconCloseFillRegular />
              </button>
            )}
          </div>
        </div>
        <div className={clsx(css.headerActions, searchExpanded && css.headerActionsHidden)}>
          <Tooltip label={t('chat.add')} side="bottom" delayMs={500}>
            <button
              type="button"
              className={css.iconButton}
              aria-label={t('chat.add')}
              onClick={() => { onNewChat() }}
            >
              <IconPlusOutlineRegular />
            </button>
          </Tooltip>
        </div>
      </div>
      <div ref={chatListRef} className={css.chatList} role="tree" aria-label={t('chat.section')}>
        {shown.length === 0 && (
          <div className={css.empty}>
            {normalizedQuery === '' ? t('chat.empty') : searching ? t('search.pending') : t('search.noMatches')}
          </div>
        )}
        {shown.map(node => (
          <SessionNodeItem
            key={node.id}
            node={node}
            currentId={rowCurrentId}
            now={now}
            onOpen={open}
            onRenameRequest={onRenameRequest}
            renderSlot={renderSlot}
            t={t}
          />
        ))}
      </div>
      <span className={css.fade} />
    </div>
  )
}
