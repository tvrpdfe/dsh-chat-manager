/**
 * dsh-chat-manager — host half.
 * Chat-session folders (Documents/DSH/YYYY-MM-DD/xxxx), chat search,
 * session delete, and archived-session restore for the Web GUI.
 * Runs as a row of the user's profile composition.
 *
 * TS port of the original hand-maintained JS half; behavior is unchanged.
 * Service faces are typed loosely at the ctx boundary (the platform packages
 * provide their own real types when the host type-checking context includes
 * them).
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import crypto from 'node:crypto'
import { spawnSync } from 'node:child_process'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { isUnderChatRoot, normalizePathLower } from './shared/paths.ts'
import { collisionSlug, cleanSlug } from './shared/slug.ts'
import { planSessionArtifactRemoval } from './shared/removal-plan.ts'
import { pickSessionArtifactPath, planActivityGate, planDeleteAccounting } from './shared/delete-plan.ts'
import type { AccountingRegistry, SessionActivity } from './shared/delete-plan.ts'
import { ensureWindowsFolderAccess } from './win-folder-access.ts'
import type { ArchivedChatRow, ChatFolderEntry, ChatSearchHit } from './shared/chat.ts'
import { chatFolderSectionText, chatFolderStateFor, chatPromptTrigger, SUBAGENT_ORIGIN } from './shared/prompt-section.ts'
import type { ChatFolderSectionContext, ChatSessionHeader, DeliveredMessage } from './shared/prompt-section.ts'
import {
  isSideChat, planSideChatRegistration, readSideChatFileState, sideChatChildIds, sideChatFolderOf,
  sideChatParentOf, SIDE_CHAT_REGISTRY_VERSION,
} from './shared/side-chat.ts'
import type { SideChatFileState, SideChatRegisterRefusal, SideChatRegistry } from './shared/side-chat.ts'

const name = 'dsh-chat-manager'

/**
 * 500 text for the POSIX-only delete refusal: the session's lease is a
 * `flock` on `<sessionDir>/session.lock`, and that file is inside the very
 * directory the delete must remove to stop a live write handle from
 * recreating the log. Windows holds a path-derived kernel semaphore instead,
 * so the same delete is safe there and never reaches this text.
 */
export const POSIX_LIVE_DELETE_REFUSAL = 'the Host still holds this session live and its POSIX write lease'
  + ' (session.lock) lives in the session directory, so removing it would forfeit cross-process write'
  + ' exclusion: restart the Host and retry.'

/** Suffix naming a live Session whose log the Host can no longer name. */
const LIVE_DELETE_WARNING = ' the Host still holds it live, so a later flush could write it back:'
  + ' restart the Host and retry.'

/** One-line message for an unknown failure (Error instance or anything else). */
function errorMessage(err: unknown): string {
  return err instanceof Error && err.message ? err.message : String(err)
}

/**
 * A registration the side-chat rules refused, carrying the reason the route
 * answers with. It exists so a refusal discovered inside the registry's
 * read-modify-write (the fresh read is the authoritative one) reaches the route
 * as a 400 instead of the generic 500 a plain throw would become.
 */
class SideChatRefusal extends Error {
  override readonly name = 'SideChatRefusal'

  /** @param reason - the rule that refused it. @param message - one line naming the ids. */
  constructor(readonly reason: SideChatRegisterRefusal, message: string) {
    super(message)
  }
}

/**
 * The words a refused registration is answered in.
 * @param reason - the rule that refused it.
 * @param childId - the forked Session named in the request.
 * @param parentId - the Session it was forked from.
 * @returns one line a person can act on.
 */
function sideChatRefusalText(reason: SideChatRegisterRefusal, childId: string, parentId: string): string {
  switch (reason) {
    case 'missing-parent': return `the parent session ${parentId} does not exist`
    case 'missing-child': return `the side-chat session ${childId} does not exist`
    case 'parent-is-side-chat': return `${parentId} is itself a side chat: side chats do not nest`
    case 'child-registered-elsewhere': return `${childId} is already a side chat of another session`
    case 'child-is-parent': return `${childId} cannot be a side chat of itself`
  }
}

const inject = [
  'webServer',
  'workspaceRegistry',
  'storageDomain',
  'sessionPersistence',
  'sessionQuery',
  'systemPrompt',
  'llm',
  'agentDefaultModel',
]

const CHAT_ROOT_NAME = 'DSH'

/**
 * Environment variable naming the chat root outright. Supported, not a test
 * hook only: it is the escape hatch for a Documents folder the platform cannot
 * report (headless Linux), for putting the chat area on another volume, and for
 * a verification Host whose chat folders must stay off the real tree.
 */
const CHAT_ROOT_OVERRIDE_ENV = 'DSH_CHAT_MANAGER_ROOT'

/**
 * Wall-clock budget for the startup sweep that makes existing date folders
 * provisionable. The deadline is handed to `ensureWindowsFolderAccess`, which
 * starts no further `icacls` call once it is inside its own floor — so the pass
 * is bounded by this budget plus that floor, not by one call's cap multiplied
 * by the calls one folder needs. The sweep runs synchronously on the startup
 * path, so a dead or very slow volume must stop it rather than hold the Host's
 * start indefinitely; a skipped folder is healed later by the chat route when
 * that day is used.
 */
const CHAT_FOLDER_SWEEP_BUDGET_MS = 30_000

/**
 * Wall-clock budget for the same check on the `ensure-date-folder` route. It is
 * reached by a user action (opening a new chat), and the check is synchronous,
 * so a slow volume must not block that one request through all of the calls a
 * check can make: one call's cap is the whole budget here. A folder that cannot
 * be checked in time still gets the ACE on a later start or chat.
 */
const CHAT_FOLDER_ROUTE_BUDGET_MS = 10_000

/**
 * Bounded settlement wait after `workspace/session-stop` on the delete route:
 * how many times the activity gate is re-asked, and the pause between asks.
 * The platform issues stops without waiting for running work to settle, so a
 * short wait keeps a winding-down turn from writing into the directory the
 * delete removes. It is a best-effort narrowing, not a guarantee — see the
 * known leftover in `spec.md`.
 */
const DELETE_STOP_SETTLE_ATTEMPTS = 4
const DELETE_STOP_SETTLE_MS = 250

/**
 * Wall-clock budget for the platform lookup that names the Documents folder
 * (`powershell` on Windows, `xdg-user-dir` on Linux). It runs on the startup
 * path — BEFORE the folder sweep and its budget — so a wedged helper must fall
 * back to `~/Documents` instead of holding the Host's start forever. A lookup
 * that answers nothing at all already takes that same fallback.
 */
const DOCUMENTS_LOOKUP_TIMEOUT_MS = 10_000

/** Workspace-item shape read from the registry (leaf fields only). */
interface WorkspaceView {
  id: string
  title: string
  path: string
  sessionIds: string[]
  detachSession: (sessionId: string) => Promise<void>
}

/**
 * Loosely-typed ctx face: the services this plugin consumes. Record<string,
 * any> keeps the platform's runtime contracts open while the documented
 * members carry the shapes this plugin actually touches.
 */
interface HostCtx extends Record<string, any> {
  /** Optional-peer lookup (`sessions` is the platform's live Session store). */
  get: (name: string) => { get?: (id: string) => unknown } | undefined
  webServer: {
    register: (route: object, ...rest: unknown[]) => unknown
  }
  workspaceRegistry: {
    list: () => WorkspaceView[]
    resolveByPath: (p: string) => Promise<WorkspaceView | undefined>
    create: (p: string) => Promise<WorkspaceView>
    /**
     * The platform's own un-archive: drops the id from the registry-global
     * archive set on the registry's operation chain. It is idempotent (an id
     * that is not archived resolves without a write), so the caller needs no
     * precondition read.
     */
    unarchiveSession: (sessionId: string) => Promise<void>
    /**
     * The platform's own unpin: drops the id on the registry write chain and,
     * unlike `pinSession`, runs no session-existence check — removing an id
     * cannot introduce an unknown one. Also idempotent.
     */
    unpinSession: (sessionId: string) => Promise<void>
  }
  storageDomain: {
    get: (name: string) => {
      global: { get: () => { archivedSessionIds?: string[] } }
      table: (name: string) => { delete: (key: string) => Promise<void> }
    } | undefined
  }
  sessionPersistence: {
    /**
     * Stored-session snapshots. A snapshot is `{ header, revision, ... }`:
     * the id and cwd live on `header`, NEVER on the snapshot itself — reading
     * `snapshot.id` silently matches nothing.
     */
    list: () => Promise<Array<{
      header: { id: string; cwd: string }
      revision: unknown
      eventCount?: number
      sizeBytes?: number
      /** Backend-resolved artifact location (public since 0.2.2; absent on older builds). */
      location?: { kind?: string; path?: string }
    }>>
    /** Direct lookup for one stored Session by id (absent when it does not exist). */
    stat: (id: string) => Promise<{
      header: { id: string; cwd: string }
      revision: unknown
      /** `undefined` for a pending session the backend has not materialized yet. */
      location?: { kind?: string; path?: string }
    } | undefined>
    /**
     * Backend artifact mapping (`{ kind, path }`) from a stored header. Not
     * part of the abstract service API — it is the JSONL backend's own
     * refusal-diagnostics hook, so callers must treat it as optional and
     * prefer `snapshot.location`.
     */
    locate?: (meta: { id: string; cwd: string }) => { kind?: string; path?: string } | undefined
    /** Durability barrier: every active write handle drains and materializes. */
    flush: () => Promise<void>
  }
  /**
   * Cordis event dispatch, used for the platform's archive-admission gates.
   * Optional: a Host build without them cannot report a session's running
   * work, and the delete route degrades instead of refusing every delete.
   */
  waterfall?: (
    name: 'workspace/session-activity',
    request: { sessionId: string },
    next: () => Promise<readonly SessionActivity[]>,
  ) => Promise<readonly SessionActivity[]>
  /** Ask every provider to stop the session's work (`workspace/session-stop`). */
  parallel?: (name: 'workspace/session-stop', request: { sessionId: string }) => Promise<void>
  sessionQuery: {
    listSessions: () => Promise<Array<{ header: { id: string; cwd?: string; origin?: string } }>>
    readTitleSnapshots: (ids: string[]) => Promise<Array<{
      sessionId: string
      status: 'fulfilled' | 'rejected'
      value?: { title?: { title?: string; updatedAt?: number }; session?: { createdAt?: number } }
    }>>
    searchSessions: (request: { query: string; limit?: number }) => Promise<{ items?: unknown[] }>
  }
  systemPrompt: { section: (section: unknown) => unknown }
  llm: { stream: (request: object) => AsyncIterable<{ type: string; text?: string; reason?: { kind?: string } }> }
  agentDefaultModel: { currentSelection: () => { provider?: string; model?: string; reasoningEffort?: unknown } | null }
}

/** One `agent/inbox/inserted` payload, as this plugin reads it. */
interface AgentInboxInserted {
  agent?: { id?: string; session?: { id?: string; header?: ChatSessionHeader } }
  message?: DeliveredMessage
}

function apply(ctx: HostCtx): void {
  const chatState: {
    documentsRoot: string | null
    root: string | null
    folders: Map<string, ChatFolderEntry>
    /** Epoch ms this Host process started, for the routes' `hostStartedAt` fact. */
    hostStartedAt: number
  } = {
    documentsRoot: null,
    root: null,
    folders: new Map(),
    hostStartedAt: Date.now() - Math.round(process.uptime() * 1000),
  }

  /** Session ids whose slug generation is in flight (first-message dedup). */
  const pendingSlugFor = new Set<string>()

  /**
   * The side-chat registry cache: the file stamp it was read at and the entries.
   * Refreshed whenever the stamp moves, so an entry another Host wrote (Web and
   * desktop are separate processes over one home) is seen without a restart.
   */
  const sideChatState: { stamp: string; entries: SideChatRegistry } = { stamp: '', entries: {} }

  /**
   * The chat root named by {@link CHAT_ROOT_OVERRIDE_ENV}, or null when the
   * environment names none. A relative value is refused with a warning rather
   * than resolved against the Host's working directory — a bare join would
   * scatter chat folders wherever the Host happened to start.
   * @returns the absolute chat root, or null to fall back to the platform Documents folder.
   */
  function chatRootOverride(): string | null {
    const raw = process.env[CHAT_ROOT_OVERRIDE_ENV]
    if (raw === undefined || raw.trim() === '') return null
    const value = raw.trim()
    if (!path.isAbsolute(value)) {
      console.warn(`[dsh-chat-manager] ignoring relative ${CHAT_ROOT_OVERRIDE_ENV}: ${value}`)
      return null
    }
    return path.normalize(value)
  }

  /**
   * Windows PowerShell by absolute path. PATH is not trusted for a program the
   * Host runs on its startup path — the same rule the ACL tools follow.
   * @returns the absolute path of `powershell.exe`.
   */
  function windowsPowerShell(): string {
    const systemRoot = process.env.SystemRoot ?? process.env.windir ?? 'C:\\Windows'
    return path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  }

  function resolveDocuments(): string {
    if (chatState.documentsRoot) return chatState.documentsRoot
    if (process.platform === 'win32') {
      const r = spawnSync(windowsPowerShell(), ['-NoProfile', '-Command', '[Environment]::GetFolderPath("MyDocuments")'], {
        encoding: 'utf8',
        windowsHide: true,
        timeout: DOCUMENTS_LOOKUP_TIMEOUT_MS,
      })
      const out = (r.stdout || '').trim()
      if (r.status === 0 && out) {
        chatState.documentsRoot = out
        return out
      }
    } else if (process.platform === 'linux') {
      const r = spawnSync('xdg-user-dir', ['DOCUMENTS'], { encoding: 'utf8', timeout: DOCUMENTS_LOOKUP_TIMEOUT_MS })
      const out = (r.stdout || '').trim()
      // `xdg-user-dir` answers `$HOME` when the XDG user dirs are unconfigured,
      // and `$HOME` is not a Documents folder: only an absolute path that is
      // not the home directory itself is taken. Both sides are normalized so a
      // trailing separator or a differently-spelled home cannot slip through.
      // macOS needs no branch — its default Documents folder IS the
      // `~/Documents` fallback below.
      if (r.status === 0 && out && path.isAbsolute(out) && path.normalize(out) !== path.normalize(os.homedir())) {
        chatState.documentsRoot = out
        return out
      }
    }
    chatState.documentsRoot = path.join(os.homedir(), 'Documents')
    // The fallback is silent no longer: a Host whose platform lookup failed (or
    // timed out within DOCUMENTS_LOOKUP_TIMEOUT_MS) chats under `~/Documents`
    // instead of the user's real Documents folder, and that must be visible in
    // the log rather than inferred from where the folders appeared.
    console.warn(`[dsh-chat-manager] the platform named no Documents folder; using ${chatState.documentsRoot}`)
    return chatState.documentsRoot
  }

  function todayString(now: Date = new Date()): string {
    const y = now.getFullYear()
    const m = String(now.getMonth() + 1).padStart(2, '0')
    const d = String(now.getDate()).padStart(2, '0')
    return `${y}-${m}-${d}`
  }

  // ---- chat-folder registry: one .dsh-chat.json per date folder ----
  function registryFile(dateFolder: string): string {
    return path.join(dateFolder, '.dsh-chat.json')
  }

  /**
   * How a registry read ended, which is what decides whether a write may follow.
   *  - `ok`: parsed.
   *  - `absent`: no file — an empty registry, safe to create.
   *  - `unreadable`: the file is there but could not be READ (permissions, a
   *    transient lock, IO). Its content is unknown, so a merge into it must not
   *    happen: writing would replace whatever it holds with the caller's one
   *    entry.
   *  - `corrupt`: read fine, parsed not. The bytes are quarantined before the
   *    file is rebuilt (see {@link editRegistry}).
   */
  type RegistryRead =
    | { status: 'ok'; sessions: Record<string, ChatFolderEntry> }
    | { status: 'absent' }
    | { status: 'unreadable'; detail: string }
    | { status: 'corrupt' }

  /**
   * Read one date folder's registry, keeping the failure kinds apart.
   * @param dateFolder - the dated folder to read.
   * @returns how the read ended, with the entries when it parsed.
   */
  function readRegistryFile(dateFolder: string): RegistryRead {
    const file = registryFile(dateFolder)
    let raw: string
    try {
      raw = fs.readFileSync(file, 'utf8')
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      if (code === 'ENOENT') return { status: 'absent' }
      return { status: 'unreadable', detail: errorMessage(err) }
    }
    try {
      const parsed = JSON.parse(raw) as { sessions?: Record<string, ChatFolderEntry> }
      const sessions = parsed && typeof parsed.sessions === 'object' && parsed.sessions !== null ? parsed.sessions : {}
      return { status: 'ok', sessions }
    } catch {
      return { status: 'corrupt' }
    }
  }

  /** Entries of one date folder's registry (anything but a clean parse reads as empty). */
  function readRegistry(dateFolder: string): Record<string, ChatFolderEntry> {
    const read = readRegistryFile(dateFolder)
    return read.status === 'ok' ? read.sessions : {}
  }

  /** Size and mtime of the registry file, as one comparable stamp (`'absent'` when missing). */
  function registryStamp(file: string): string {
    try {
      const stat = fs.statSync(file)
      return `${stat.size}:${stat.mtimeMs}`
    } catch {
      return 'absent'
    }
  }

  /**
   * Replace one date folder's registry with `sessions`, atomically.
   *
   * Atomicity is not decoration: the file is shared by every Host on this chat
   * root (Web and desktop are separate processes, see AGENTS.md), and a reader
   * that catches a half-written file parses nothing — it would then merge its
   * own entries into an empty set and drop the other Host's. Writing a sibling
   * temp file and renaming it over the target means a reader sees either the
   * old file or the new one, never a torn one. The temp file's name is fixed by
   * the boot sweep (`scanChatFolders` removes leftovers) and ignored by the
   * window probe's stray-file check.
   * @param file - the registry path.
   * @param sessions - the complete entry set to publish.
   */
  function writeRegistryAtomically(file: string, sessions: Record<string, ChatFolderEntry>): void {
    const temp = `${file}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`
    try {
      fs.writeFileSync(temp, JSON.stringify({ sessions }, null, 2), 'utf8')
      fs.renameSync(temp, file)
    } catch (err) {
      try { fs.rmSync(temp, { force: true }) } catch { /* the temp file is inert anyway */ }
      console.warn('[dsh-chat-manager] registry write failed:', err)
    }
  }

  /** Age above which a registry temp file can only be an interrupted write. */
  const REGISTRY_TEMP_STALE_MS = 60_000

  /**
   * Remove stale registry temp files from one date folder.
   *
   * `writeRegistryAtomically` writes `<registry>.tmp-…` and renames it away, so
   * anything left is the residue of a process that died in between (or of a
   * rename that failed). Nothing reads those bytes, and they sit in a folder the
   * chat probe watches for stray files, so the boot sweep clears the old ones;
   * a young temp file is left alone because another Host may be writing it right
   * now (deleting that one would fail its rename).
   * @param dateFolder - the dated folder to sweep.
   */
  function sweepRegistryTemps(dateFolder: string): void {
    let names: string[]
    try {
      names = fs.readdirSync(dateFolder)
    } catch {
      return
    }
    for (const name of names) {
      if (!/^\.dsh-chat\.json\.tmp-/.test(name)) continue
      const file = path.join(dateFolder, name)
      try {
        if (Date.now() - fs.statSync(file).mtimeMs < REGISTRY_TEMP_STALE_MS) continue
        fs.rmSync(file, { force: true })
        console.warn(`[dsh-chat-manager] removed a leftover registry temp file: ${file}`)
      } catch { /* a concurrent removal is the swept answer */ }
    }
  }

  /**
   * Apply ONE change to a date folder's registry file, as a read-modify-write.
   *
   * The file is shared by every Host running this plugin: the Web profile and
   * the desktop profile are separate processes over one chat root (same code,
   * different profile), and each only knows the chats IT has registered since
   * its own start. Rebuilding the file from this process's map alone therefore
   * erased the other Host's entries — and an entry that vanishes puts its
   * folder back in reach of `uniqueSlug`'s adoption rule, i.e. two chats sharing
   * one folder. Only the entries the caller names are touched, and the write is
   * atomic (see {@link writeRegistryAtomically}).
   *
   * Four endings, four behaviours: a clean read is edited; a MISSING file is
   * created (or, with `onAbsent: 'leave'`, left absent — a caller that planned
   * against a registry another Host has since removed must not publish an empty
   * one); a file that could not be READ is left completely alone (its content
   * is unknown, so merging into it would destroy it — a warning is the honest
   * answer); a file that parsed badly is quarantined as
   * `.dsh-chat.json.corrupt-<ts>` first (or, with `onCorrupt: 'leave'`, left
   * untouched: a delete is not a repair), so the bytes survive even though the
   * entries they described do not come back from anywhere.
   *
   * The stamp check is optimistic concurrency: if the other Host wrote between
   * our read and our replace, this write would drop its entry, so the read is
   * redone on the newer content instead. Three attempts, then it warns — a
   * registry entry that loses this race costs a chat its folder hint (and its
   * folder becomes adoptable), which is worth a warning but not a crash.
   * @param dateFolder - the dated folder whose registry is written.
   * @param edit - the one change to apply to the entries read from disk.
   * @param options - the failure policy. `onCorrupt` (`'quarantine'` by default)
   *   and `onAbsent` (`'create'` by default) exist for the delete route, whose
   *   reads are a plan: it must neither quarantine nor recreate a shared file
   *   that changed between the plan and this write.
   */
  function editRegistry(
    dateFolder: string,
    edit: (sessions: Record<string, ChatFolderEntry>) => void,
    options: {
      readonly onCorrupt?: 'quarantine' | 'leave'
      readonly onAbsent?: 'create' | 'leave'
    } = {},
  ): void {
    const file = registryFile(dateFolder)
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const stamp = registryStamp(file)
      const read = readRegistryFile(dateFolder)
      if (read.status === 'unreadable') {
        console.warn(`[dsh-chat-manager] chat registry could not be read (${read.detail}); leaving it untouched: ${file}`)
        return
      }
      if (read.status === 'absent' && options.onAbsent === 'leave') {
        // A caller that plans against a registry it read moments ago must not
        // recreate a file another Host removed in between: writing `{ sessions:
        // {} }` would publish an empty registry nobody wrote, and the missing
        // file is the other Host's answer (its entries are gone with it).
        console.warn(`[dsh-chat-manager] chat registry disappeared before cleanup; leaving it absent: ${file}`)
        return
      }
      let sessions: Record<string, ChatFolderEntry> = {}
      if (read.status === 'ok') {
        sessions = read.sessions
      } else if (read.status === 'corrupt') {
        // A caller that is not repairing the registry must leave the file
        // alone: the delete route read this registry moments ago and decided
        // from THAT answer, so a file that turned unreadable in between is not
        // evidence that rebuilding it from an empty set is safe.
        if (options.onCorrupt === 'leave') {
          console.warn(`[dsh-chat-manager] chat registry became unreadable; leaving it untouched: ${file}`)
          return
        }
        // Quarantine the unreadable bytes before rebuilding: the entries in them
        // are lost either way (nothing else knows which chat a folder belongs
        // to), and keeping the file is what lets a person recover them by hand.
        const quarantine = `${file}.corrupt-${Date.now()}`
        try {
          fs.renameSync(file, quarantine)
          console.warn(`[dsh-chat-manager] chat registry was unreadable; kept it as ${quarantine} and rebuilding`)
        } catch (err) {
          console.warn('[dsh-chat-manager] chat registry was unreadable and could not be set aside; leaving it untouched:', errorMessage(err))
          return
        }
      }
      edit(sessions)
      if (registryStamp(file) !== stamp) continue
      writeRegistryAtomically(file, sessions)
      return
    }
    console.warn('[dsh-chat-manager] chat registry kept changing while writing; gave up after 3 attempts:', file)
  }

  /** Whether another chat this process knows about already registered this folder. */
  function registeredFolder(folder: string): boolean {
    for (const entry of chatState.folders.values()) {
      if (normalizePathLower(entry.folder) === normalizePathLower(folder)) return true
    }
    return false
  }

  /** Whether some registry entry — in this process or on disk — already owns `folder`. */
  function folderIsRegistered(folder: string, diskSessions: Record<string, ChatFolderEntry>): boolean {
    if (registeredFolder(folder)) return true
    for (const entry of Object.values(diskSessions)) {
      if (entry && typeof entry.folder === 'string' && normalizePathLower(entry.folder) === normalizePathLower(folder)) return true
    }
    return false
  }

  /**
   * List the date folders under the chat root, in listing order.
   *
   * The listing is separated from the boot scan because the delete route needs
   * the same set WITHOUT the scan's side effects: the boot scan loads entries
   * into this process's map, and a delete that only trusted that map missed an
   * entry another Host registered after this process started.
   * @returns the absolute path of every `YYYY-MM-DD` directory. An unknown or
   *   absent chat root is a normal empty answer (the root is created on the
   *   first chat); a root that exists but cannot be listed warns, because the
   *   delete route's registry sweep silently degrades to "nothing to clean".
   */
  function listDateFolders(): string[] {
    const dateFolders: string[] = []
    if (!chatState.root || !fs.existsSync(chatState.root)) return dateFolders
    let names
    try {
      names = fs.readdirSync(chatState.root, { withFileTypes: true })
    } catch (err) {
      console.warn('[dsh-chat-manager] chat root could not be listed;'
        + ' chat registry cleanup is skipped:', errorMessage(err))
      return dateFolders
    }
    for (const d of names) {
      if (!d.isDirectory()) continue
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d.name)) continue
      dateFolders.push(path.join(chatState.root, d.name))
    }
    return dateFolders
  }

  /**
   * Read every date folder under the chat root and load its registry into this
   * process's map (the boot pass; the delete route uses the bare listing).
   * @returns the date folders found, in listing order (the boot pass also uses
   *   them to make each one provisionable for DSH's Windows sandbox).
   */
  function scanChatFolders(): string[] {
    const dateFolders = listDateFolders()
    for (const dateFolder of dateFolders) {
      // Leftover registry temp files (an interrupted write: this process's
      // `writeRegistryAtomically` or a previous Host's) are dead weight in a
      // folder the probe's stray-file check watches. Only old ones go: a file
      // younger than a minute may belong to a Host that is writing right now,
      // and removing that one would fail its rename.
      sweepRegistryTemps(dateFolder)
      const sessions = readRegistry(dateFolder)
      for (const [sid, entry] of Object.entries(sessions)) {
        if (entry && typeof entry.slug === 'string' && typeof entry.folder === 'string' && !chatState.folders.has(sid)) {
          chatState.folders.set(sid, { slug: entry.slug, folder: entry.folder })
        }
      }
    }
    return dateFolders
  }

  // ---- side-chat registry: one plugin-owned file under the DSH home ----
  // The registry is what makes a plain forked Session a side chat: DSH stamps no
  // lineage on a fork, so this file is the only place that remembers "this child
  // belongs to that parent, as number N". The browser half hides every id in it,
  // and the prompt section points those ids at the parent chat's folder.
  const SIDE_CHAT_DIR_NAME = 'dsh-chat-manager'
  const SIDE_CHAT_FILE_NAME = 'side-chats.json'

  /**
   * The registry file: `<DSH_HOME>/dsh-chat-manager/side-chats.json`.
   *
   * `DSH_HOME` follows the platform's own precedence (`$DSH_HOME`, else
   * `~/.dsh`); a home configured in the profile rather than the environment is
   * invisible from here, which is the one case where this file could land beside
   * a different home than the session storage. Nothing in it is a path, though —
   * it is keyed by Session id — so a profile-local mismatch costs an empty
   * registry, not a wrong answer about somebody else's Session.
   * @returns the absolute registry path.
   */
  function sideChatFile(): string {
    const raw = process.env.DSH_HOME
    const home = raw !== undefined && raw.trim() !== '' ? path.resolve(raw.trim()) : path.join(os.homedir(), '.dsh')
    return path.join(home, SIDE_CHAT_DIR_NAME, SIDE_CHAT_FILE_NAME)
  }

  /** How a side-chat registry read ended; the same four endings the chat registry has. */
  type SideChatRead =
    | { status: 'ok'; state: SideChatFileState }
    | { status: 'absent' }
    | { status: 'unreadable'; detail: string }
    | { status: 'corrupt' }

  /**
   * Read the registry file, keeping the failure kinds apart.
   * @returns how the read ended, with the entries when it parsed.
   */
  function readSideChatFile(): SideChatRead {
    const file = sideChatFile()
    let raw: string
    try {
      raw = fs.readFileSync(file, 'utf8')
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      if (code === 'ENOENT') return { status: 'absent' }
      return { status: 'unreadable', detail: errorMessage(err) }
    }
    try {
      return { status: 'ok', state: readSideChatFileState(JSON.parse(raw)) }
    } catch {
      return { status: 'corrupt' }
    }
  }

  /**
   * The registry, refreshed when the file moved since the last look.
   *
   * A stamp check on every caller is what keeps the Web and desktop Hosts in
   * step: each writes only entries it is asked to write, and the other sees them
   * on its next read instead of hiding nothing until a restart. A file that
   * cannot be read or parsed reads as empty here — the honest consequence is
   * that its side chats surface as ordinary sessions, which is what they are to
   * the platform.
   * @returns the entries currently on disk (or the last good read).
   */
  function sideChatFileState(): SideChatFileState {
    const file = sideChatFile()
    const stamp = registryStamp(file)
    if (stamp !== sideChatState.stamp) {
      const read = readSideChatFile()
      if (read.status === 'unreadable' || read.status === 'corrupt') {
        // Honest degradation, and loud: without the registry nobody knows which
        // Sessions are side chats, so they show up as ordinary sessions again.
        // The stamp guard keeps this to one warning per change of the file.
        console.warn(`[dsh-chat-manager] the side-chat registry is ${read.status}; its side chats are hidden no longer: ${file}`)
      }
      sideChatState.entries = read.status === 'ok' ? read.state.sideChats : {}
      sideChatState.stamp = stamp
    }
    return { sideChats: sideChatState.entries }
  }

  /** The live entries alone. */
  function sideChats(): SideChatRegistry {
    return sideChatFileState().sideChats
  }

  /**
   * Replace the registry file atomically, then publish the new state.
   *
   * Unlike the chat-folder registry this write FAILS LOUDLY: the browser half
   * only learns that a fork became a side chat from this call's answer, so a
   * write that silently did nothing would leave a session that the user was told
   * is hidden out in the list. The route turns the throw into a 500 and the
   * client deletes the fresh fork.
   * @param state - the complete entry set to publish.
   */
  function writeSideChatFile(state: SideChatFileState): void {
    const file = sideChatFile()
    const temp = `${file}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(temp, JSON.stringify({
        version: SIDE_CHAT_REGISTRY_VERSION,
        sideChats: state.sideChats,
      }, null, 2), 'utf8')
      fs.renameSync(temp, file)
    } catch (err) {
      try { fs.rmSync(temp, { force: true }) } catch { /* the temp file is inert anyway */ }
      throw new Error(`the side-chat registry could not be written: ${errorMessage(err)}`)
    }
    sideChatState.entries = state.sideChats
    sideChatState.stamp = registryStamp(file)
  }

  /** The mutable shape one registry edit works on. */
  interface SideChatEditState { sideChats: SideChatRegistry }

  /**
   * Apply one change to the side-chat registry, as a read-modify-write.
   *
   * The file is shared by every Host running this plugin, so only the entries
   * the caller names may be touched, the replace is atomic, and the stamp is
   * re-checked before it: a read that raced another Host's write is redone on the
   * newer content instead of dropping that Host's entry. A read that FAILS is not
   * merged into (its content is unknown) and a parse failure is quarantined as
   * `.corrupt-<ts>` first, exactly like the chat-folder registry; an edit that
   * changes nothing writes nothing, so deleting a ghost id never creates a file.
   * @param edit - the one change to apply to the state read from disk.
   * @throws when the file cannot be read, quarantined, or settled in three tries.
   */
  function editSideChatRegistry(edit: (state: SideChatEditState) => void): void {
    const file = sideChatFile()
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const stamp = registryStamp(file)
      const read = readSideChatFile()
      let settledByUs = false
      if (read.status === 'unreadable') {
        throw new Error(`the side-chat registry could not be read (${read.detail})`)
      }
      let state: SideChatEditState = { sideChats: {} }
      if (read.status === 'ok') {
        state = { sideChats: { ...read.state.sideChats } }
      } else if (read.status === 'corrupt') {
        const quarantine = `${file}.corrupt-${Date.now()}`
        try {
          fs.renameSync(file, quarantine)
          console.warn(`[dsh-chat-manager] side-chat registry was unreadable; kept it as ${quarantine} and rebuilding`)
          settledByUs = true
        } catch (err) {
          throw new Error(`the side-chat registry is unreadable and could not be set aside: ${errorMessage(err)}`)
        }
      }
      const before = JSON.stringify(state)
      edit(state)
      if (JSON.stringify(state) === before) return
      if (!settledByUs && registryStamp(file) !== stamp) continue
      writeSideChatFile(state)
      return
    }
    throw new Error('the side-chat registry kept changing while writing; retry the request')
  }

  // ---- slug generation (LLM first, local fallback) ----
  // Both paths run through the shared `cleanSlug`, which guarantees the
  // spec's 2–4 lowercase hyphenated word range (short sources pad with the
  // stable filler `session`; an empty source starts from `chat`).

  /**
   * Reserve the first free folder name under the date folder.
   *
   * The name is claimed by CREATING the folder in the same synchronous step that
   * found it free. The earlier existsSync-then-mkdir shape left the whole `await`
   * of `generateSlug` as a window in which two chats naming folders in one date
   * folder could choose the same name and both end up registered to one folder;
   * `mkdirSync` without `recursive` reports the loser's collision as EEXIST, and
   * the loop sends that chat on to the next candidate (`-2`, `-3`, …, ADR 0001).
   * @param dateFolder - the dated folder the chat folder belongs in (it exists).
   * @param slug - the slug to claim, before collisions are resolved.
   * @returns the slug and the folder this chat now owns.
   */
  function uniqueSlug(dateFolder: string, slug: string): ChatFolderEntry {
    const words = slug.split('-')
    // Names that were already there when this naming started. Only those are
    // orphans a chat may adopt (the leftover of a deleted chat, or a folder a
    // person made). A directory that APPEARS during the search was claimed by
    // another Host — or by this one, a moment ago — and adopting that is exactly
    // the "two chats share one folder" case ADR 0001's revision 3 closes.
    let preexisting: ReadonlySet<string>
    try {
      preexisting = new Set(fs.readdirSync(dateFolder))
    } catch {
      preexisting = new Set()
    }
    for (let n = 0; ; n += 1) {
      const candidate = collisionSlug(words, n)
      const folder = path.join(dateFolder, candidate)
      // The registry is re-read per candidate: it is the shared file of every
      // Host on this chat root, and a name another Host claimed since the last
      // look must not be adopted just because this process never heard of it.
      // (One small read per candidate — usually the first one wins.)
      if (folderIsRegistered(folder, readRegistry(dateFolder))) continue
      if (preexisting.has(candidate)) return { slug: candidate, folder }
      try {
        fs.mkdirSync(folder)
        return { slug: candidate, folder }
      } catch (err) {
        // Lost the claim to a chat that got here in the same instant: the
        // folder is theirs, so this one moves on to the next name.
        if ((err as NodeJS.ErrnoException).code === 'EEXIST') continue
        throw err
      }
    }
  }

  async function generateSlug(text: string): Promise<string> {
    const selection = ctx.agentDefaultModel.currentSelection()
    if (selection && selection.provider && selection.model) {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 15000)
      try {
        const stream = ctx.llm.stream({
          provider: selection.provider,
          model: selection.model,
          ...(selection.reasoningEffort !== undefined ? { reasoningEffort: selection.reasoningEffort } : {}),
          purpose: 'session-title',
          system: 'You name a chat folder. Return ONLY 2-4 lowercase English words separated by hyphens, with no quotes, punctuation, or explanation.',
          messages: [{
            id: crypto.randomUUID(),
            role: 'user',
            content: [{ type: 'text', text: `Name a chat folder from this first message:\n${String(text).slice(0, 800)}` }],
            // Producer-owned source kind, the shape 0.2.x writes for its own
            // helper calls (`session-title-llm` writes `{ kind:
            // 'dsh-session-title-llm' }`). `{ kind: 'plugin', plugin: … }` is the
            // released V2/V3 wrapper, which the format migration has to rewrite.
            source: { kind: 'dsh-chat-manager' },
          }],
          temperature: 0.2,
          maxTokens: 24,
          signal: controller.signal,
        })
        let out = ''
        for await (const chunk of stream) {
          if (chunk.type === 'text-delta') out += chunk.text ?? ''
          else if (chunk.type === 'finish') {
            if (chunk.reason && chunk.reason.kind === 'error') throw new Error('slug model call failed')
          }
        }
        return cleanSlug(out)
      } catch (err) {
        console.warn('[dsh-chat-manager] LLM slug failed, using local fallback:', errorMessage(err))
      } finally {
        clearTimeout(timer)
      }
    }
    return cleanSlug(text)
  }

  // ---- first-message hook: create the slug subfolder ----
  /**
   * Start (or skip) the slug-folder setup for one delivered prompt.
   *
   * "First user message" is enforced per session here rather than by the
   * caller: the in-flight window between the trigger and the registry write
   * must not re-run the generation for a later message (the 15s LLM budget
   * makes that window wide enough to matter), and two triggers watch the same
   * delivery.
   * @param sessionId - the chat session the folder belongs to.
   * @param dateFolder - that session's workspace (the dated folder).
   * @param text - the prompt text the folder is named from.
   */
  function startChatFolderSlug(sessionId: string, dateFolder: string, text: string): void {
    // A side chat is a fork of a chat: it inherits the parent's cwd (the dated
    // folder) and receives its prompts as `source.kind === 'user'`, so it passes
    // every "is this a chat" test there is. It must not mint a folder of its own
    // — the folder is the chat's container, and a temporary conversation is not
    // a chat — so its files belong in the parent's folder (see the section's
    // one-hop lookup below).
    if (isSideChat(sideChats(), sessionId)) return
    if (chatState.folders.has(sessionId) || pendingSlugFor.has(sessionId)) return
    pendingSlugFor.add(sessionId)
    generateSlug(text)
      .then((slug) => {
        // The dated folder is the session's own workspace root and exists by
        // now; creating it here keeps the claim below independent of that. The
        // claim itself must stay non-recursive — it needs the EEXIST a
        // `recursive` mkdir swallows.
        fs.mkdirSync(dateFolder, { recursive: true })
        return uniqueSlug(dateFolder, slug)
      })
      .then(({ slug, folder }) => {
        chatState.folders.set(sessionId, { slug, folder })
        editRegistry(dateFolder, (sessions) => { sessions[sessionId] = { slug, folder } })
        console.log(`[dsh-chat-manager] chat folder ready: ${folder}`)
      })
      .catch((err) => console.warn('[dsh-chat-manager] slug folder setup failed:', err))
      .finally(() => { pendingSlugFor.delete(sessionId) })
  }

  /**
   * Delivery trigger. This is the one point DSH reaches before the step's
   * prompt assembly: `Agent.send()` emits `agent/inbox/inserted` inside its
   * splice and wakes the driver afterwards, and the assembling `preStep` runs
   * inside that wake. The durable append is already too late for the step it
   * belongs to — `AgentLoop.step()` commits the `system/message` and then
   * appends the claimed `user/message`, both AFTER the assembly — so the
   * append-time trigger below left the first prompt of the turn with an empty
   * section: the model wrote its file into the date folder and moved it into
   * the chat folder only once the next step's prompt named that folder.
   */
  ctx.on('agent/inbox/inserted', (payload: AgentInboxInserted) => {
    const session = payload?.agent?.session
    const sessionId = session?.id ?? payload?.agent?.id
    if (sessionId === undefined) return
    const trigger = chatPromptTrigger(payload?.message, session?.header, chatState.root)
    if (!trigger) return
    startChatFolderSlug(sessionId, trigger.dateFolder, trigger.text)
  })

  /**
   * Fallback for a delivery that reaches the log without the inbox event (a
   * producer that appends its own `user/message`): it still gets its folder,
   * only without the pre-assembly marker of this round.
   */
  ctx.on('session/event', (session: { id: string; header?: ChatSessionHeader }, event: { type?: string; data?: DeliveredMessage }) => {
    if (event.type !== 'user/message') return
    const trigger = chatPromptTrigger(event.data, session.header, chatState.root)
    if (!trigger) return
    startChatFolderSlug(session.id, trigger.dateFolder, trigger.text)
  })

  // ---- system-prompt section: chat sessions write into their slug folder ----
  // Session-id read, the folder/hold-off decision, and the child rule all live
  // in shared/prompt-section.ts (incidents: `agent.sessionId`; the append-time
  // trigger). The state rule only needs the two lookups below: the registry and
  // this process's in-flight set. A session whose folder setup failed therefore
  // falls through to `none` and keeps the old behavior instead of holding the
  // model off forever.
  ctx.effect(() => ctx.systemPrompt.section({
    name: 'dsh-chat-manager/chat-folder',
    order: 150,
    text: (context: ChatFolderSectionContext) => chatFolderSectionText(context, (session) => chatFolderStateFor(
      session,
      // One hop through the side-chat registry: a registered child names its
      // parent chat's folder, because that is where its files belong. A Session
      // with its own folder keeps it, so nothing else changes.
      (id) => sideChatFolderOf(
        id,
        (childId) => sideChatParentOf(sideChats(), childId),
        (sessionId) => chatState.folders.get(sessionId)?.folder,
      ),
      (id) => pendingSlugFor.has(id),
    )),
  }), 'dsh-chat-manager: system prompt section')

  // ---- HTTP helpers ----
  function sendJson(res: ServerResponse, status: number, payload: unknown): void {
    const body = JSON.stringify(payload)
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': Buffer.byteLength(body),
    })
    res.end(body)
  }

  async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk as Buffer)
    const raw = Buffer.concat(chunks).toString('utf8')
    if (!raw.trim()) return {}
    return JSON.parse(raw) as Record<string, unknown>
  }

  /** Workspace storage domain handle (undefined when the domain is absent). */
  const workspaceDomain = (): ReturnType<HostCtx['storageDomain']['get']> => ctx.storageDomain.get('workspace')

  /**
   * Drop one id from the registry-global archive set through the platform's own
   * un-archive — a real platform write, not a UI mask: the Host's
   * `agent/pre-step` gate and every client snapshot read that same field, and it
   * is durable when the call resolves (the storage domain rewrites
   * `workspace.json` before updating memory and emitting `domain/changed`, which
   * is what pushes the `archived` increment to every client). The platform
   * method is idempotent and serialized on the registry's operation chain, so no
   * precondition read is needed and no concurrent archive can be overwritten.
   */
  async function removeFromArchive(sid: string): Promise<void> {
    await ctx.workspaceRegistry.unarchiveSession(sid)
  }

  /**
   * What still runs for one session, through the platform's own activity gate
   * (`workspace/session-activity`, the waterfall the registry asks before an
   * archive). A Host build without the gate cannot report running work; that
   * is logged and answered as "nothing runs", because refusing every delete on
   * such a build would remove a working feature over a missing improvement.
   * A gate that THROWS is not "no activity": the caller's 500 is the honest
   * answer.
   * @param sessionId - the session the delete route is about to remove.
   * @returns the activity families the composed providers reported.
   */
  async function sessionActivity(sessionId: string): Promise<readonly SessionActivity[]> {
    if (typeof ctx.waterfall !== 'function') {
      console.warn('[dsh-chat-manager] this Host build exposes no workspace/session-activity gate;'
        + ' deleting without an activity check')
      return []
    }
    return await ctx.waterfall('workspace/session-activity', { sessionId }, () => Promise.resolve([]))
  }

  /**
   * Ask every provider to stop the session's work (`workspace/session-stop`,
   * the parallel dispatch the registry uses for `archiveSession` with
   * `stopActivity`). A failure is fatal for the delete: the person confirmed a
   * stop, and removing the log after a silent failure would strand work that
   * can never write again.
   * @param sessionId - the session whose work must stop.
   */
  async function stopSessionActivity(sessionId: string): Promise<void> {
    if (typeof ctx.parallel !== 'function') {
      throw new Error('this Host build exposes no workspace/session-stop: the running work cannot be stopped')
    }
    try {
      await ctx.parallel('workspace/session-stop', { sessionId })
    } catch (err) {
      throw new Error(`failed to stop the session's running work (work already stopped stays stopped): ${errorMessage(err)}`)
    }
  }

  /**
   * Re-ask the activity gate a bounded number of times after a stop. The
   * platform's stop requests are issued without waiting for running work to
   * settle, so a turn or a job can still be winding down when the dispatch
   * resolves. This wait shrinks the window in which that work writes into a
   * directory the delete is about to remove; it is deliberately NOT a hard
   * gate — a job in `stopping` counts as active, so waiting for an empty
   * answer would hang the delete forever. A provider that throws while being
   * re-asked only warns: the stop already landed, so turning that into a failed
   * delete would report the opposite of what happened.
   * @param sessionId - the session that was just asked to stop.
   */
  async function settleStoppedActivity(sessionId: string): Promise<void> {
    for (let attempt = 0; attempt < DELETE_STOP_SETTLE_ATTEMPTS; attempt += 1) {
      let remaining: readonly SessionActivity[]
      try {
        remaining = await sessionActivity(sessionId)
      } catch (err) {
        // The stop already landed (its own failure would have thrown above), so
        // a provider that dies while being re-asked cannot undo it. Failing the
        // request here would report "stop and delete" as failed while the work
        // is in fact stopped; the wait is best-effort by design.
        console.warn(`[dsh-chat-manager] delete-session: re-asking activity for ${sessionId} failed;`
          + ' deleting after the confirmed stop:', errorMessage(err))
        return
      }
      if (remaining.length === 0) return
      await new Promise<void>((resolve) => { setTimeout(resolve, DELETE_STOP_SETTLE_MS) })
    }
    console.warn(`[dsh-chat-manager] delete-session: ${sessionId} still reports running work after a stop;`
      + ' deleting anyway (the stopped work cannot write after the log is gone)')
  }

  /**
   * The 409 text for a delete refused because work still runs.
   * @param activity - the reported families, named in the message.
   * @returns one line a person can act on.
   */
  function activeDeleteRefusal(activity: readonly SessionActivity[]): string {
    const kinds = [...new Set(activity.map(entry => entry.kind))].join(', ')
    return `the session still has running work (${kinds || 'unknown'}): confirm stopping it to delete the session`
  }

  /**
   * Report one failed artifact stage and fail the request. Resolution and
   * removal answer with the same 500 text (the client shows one
   * "failed to remove session log" line), so both the prefix and the log shape
   * live here rather than in two identical catch blocks.
   * @param stage - which stage failed, for the log line.
   * @param err - the stage's failure.
   */
  function failArtifactStage(stage: string, err: unknown): never {
    console.warn(`[dsh-chat-manager] ${stage}:`, errorMessage(err))
    throw new Error(`failed to remove session log: ${errorMessage(err)}`)
  }

  // ---- routes ----
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/api/chat-manager/state',
    handler: async (req: IncomingMessage, res: ServerResponse) => {
      try {
        const domain = workspaceDomain()
        const archived = domain ? [...(domain.global.get().archivedSessionIds ?? [])] : []
        // Workspace-title prefix per archived session: the accounting slot
        // stays, so the owning workspace(s) still list it (first title wins).
        const workspaceTitleOfSession = new Map<string, string>()
        for (const workspace of ctx.workspaceRegistry.list()) {
          for (const sessionId of workspace.sessionIds) {
            if (!workspaceTitleOfSession.has(sessionId)) workspaceTitleOfSession.set(sessionId, workspace.title)
          }
        }
        // The archive ledger is the list's authority, so the rows exist BEFORE
        // the titles are read: a failed title read then costs the titles, not
        // the rows. (The older shape caught the failure into an empty list, so
        // one bad read showed "no archived sessions" while the ledger listed
        // some — the same "warn + empty 200" this plugin refuses elsewhere.)
        let archivedRows: ArchivedChatRow[] = archived.map((sessionId) => ({
          sessionId,
          title: '',
          workspaceTitle: workspaceTitleOfSession.get(sessionId) ?? '',
          updatedAt: 0,
        }))
        try {
          const results = await ctx.sessionQuery.readTitleSnapshots(archived)
          const titleOfRow = new Map(archivedRows.map((row) => [row.sessionId, row]))
          for (const r of results) {
            const row = titleOfRow.get(r.sessionId)
            if (row === undefined) continue
            const value = r.status === 'fulfilled' ? r.value : undefined
            // Keep rejected rows too: the client falls back to the untitled
            // placeholder instead of dropping the entry (spec: 缺失者回退标题
            // 占位), so a broken snapshot never hides an archived session.
            row.title = (value && value.title && value.title.title) || ''
            row.updatedAt = (value && value.title && value.title.updatedAt)
              ?? (value && value.session ? (value.session.createdAt ?? 0) : 0)
          }
        } catch (err) {
          console.warn('[dsh-chat-manager] title snapshot read failed:', errorMessage(err))
        }
        const folders: Record<string, ChatFolderEntry> = {}
        for (const [sid, entry] of chatState.folders) folders[sid] = entry
        sendJson(res, 200, {
          documentsRoot: chatState.documentsRoot,
          dshRoot: chatState.root,
          folders,
          // The side-chat registry: the browser half hides exactly these ids and
          // numbers its tabs from their `seq`. It is a separate field from
          // `folders` because the two are owned by different files and one may
          // be unreadable while the other is fine.
          sideChats: sideChats(),
          archived: archivedRows,
          // Host identity, not chat state: a probe (or a user) can tell one Host
          // process from the next one, which is what makes "survives a Host
          // restart" an assertable claim instead of a procedure note.
          hostStartedAt: chatState.hostStartedAt,
        })
      } catch (err) {
        sendJson(res, 500, { error: errorMessage(err) })
      }
    },
  }), 'dsh-chat-manager: state route')

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/api/chat-manager/ensure-date-folder',
    handler: async (req: IncomingMessage, res: ServerResponse) => {
      try {
        await readBody(req)
        // Boot failure leaves `root` null: a relative join would mkdir a
        // bare date folder into the DSH process cwd, so reject instead.
        if (chatState.root === null || chatState.root.length === 0) {
          return sendJson(res, 500, { error: 'chat root unavailable' })
        }
        const dateFolder = path.join(chatState.root, todayString())
        fs.mkdirSync(dateFolder, { recursive: true })
        // This folder becomes the new session's workspace root, and DSH's
        // `workspace-write` sandbox provisions that root on the chat's first
        // confined tool call — which needs WRITE_DAC + WRITE_OWNER on it. A
        // fresh folder inherits what its parent grants, and a parent on a
        // volume without a CREATOR OWNER entry grants only "Modify": the tool
        // call then dies with `SetNamedSecurityInfoW failed (Win32 5):
        // grantWrite(<dateFolder>)`. Make the folder provisionable BEFORE any
        // session can start in it. Best-effort: no ACE is needed at all under
        // `danger-full-access`, so a failure reports instead of blocking.
        const folderAccess = ensureWindowsFolderAccess(dateFolder, {
          deadline: Date.now() + CHAT_FOLDER_ROUTE_BUDGET_MS,
        })
        if (!folderAccess.ok) {
          console.warn(`[dsh-chat-manager] chat folder not provisionable: ${dateFolder} (${folderAccess.detail ?? 'unknown'})`)
        }
        let workspace = await ctx.workspaceRegistry.resolveByPath(dateFolder)
        if (workspace === undefined) workspace = await ctx.workspaceRegistry.create(dateFolder)
        sendJson(res, 200, { workspaceId: workspace.id, dateFolder, folderAccess })
      } catch (err) {
        sendJson(res, 500, { error: errorMessage(err) })
      }
    },
  }), 'dsh-chat-manager: ensure-date-folder route')

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/api/chat-manager/search-chats',
    handler: async (req: IncomingMessage, res: ServerResponse) => {
      try {
        const body = await readBody(req)
        const query = String(body.query ?? '').trim().toLowerCase()
        if (!query) return sendJson(res, 200, { items: [] })
        const domain = workspaceDomain()
        const archived = new Set(domain ? domain.global.get().archivedSessionIds ?? [] : [])
        // Chat search answers with chats only. A side chat lives in the chat root
        // and would otherwise match like any other chat, so the registry's ids
        // are dropped here as well as in the browser: the query never leaves this
        // Host, and this is the one answer the session pane cannot re-filter.
        const sideChatIds = new Set(Object.keys(sideChats()))
        const records = await ctx.sessionQuery.listSessions()
        const chatRecords = records.filter(
          (r) => r.header && r.header.cwd && isUnderChatRoot(r.header.cwd, chatState.root)
            && r.header.origin !== SUBAGENT_ORIGIN
            && !archived.has(r.header.id)
            && !sideChatIds.has(r.header.id),
        )
        const byId = new Map(chatRecords.map((r) => [r.header.id, r]))
        const ids = [...byId.keys()]
        const titleOf = new Map<string, string>()
        try {
          const results = await ctx.sessionQuery.readTitleSnapshots(ids)
          for (const r of results) {
            if (r.status !== 'fulfilled') continue
            titleOf.set(r.sessionId, (r.value && r.value.title && r.value.title.title) || '')
          }
        } catch (err) {
          console.warn('[dsh-chat-manager] title read failed:', errorMessage(err))
        }
        const matched = new Set<string>()
        for (const [sid, title] of titleOf) {
          if (title.toLowerCase().includes(query)) matched.add(sid)
        }
        try {
          const page = await ctx.sessionQuery.searchSessions({ query, limit: 20 })
          for (const hit of page.items ?? []) {
            const sid = (hit as { header?: { id?: string }; sessionId?: string }).header
              ? (hit as { header: { id: string } }).header.id
              : (hit as { sessionId?: string }).sessionId
            if (sid != null && byId.has(sid)) matched.add(sid)
          }
        } catch (err) {
          console.warn('[dsh-chat-manager] content search failed:', errorMessage(err))
        }
        const items: ChatSearchHit[] = [...matched].map((sid) => ({ sessionId: sid, title: titleOf.get(sid) || '' }))
        sendJson(res, 200, { items })
      } catch (err) {
        sendJson(res, 500, { error: errorMessage(err) })
      }
    },
  }), 'dsh-chat-manager: search route')

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/api/chat-manager/register-side-chat',
    handler: async (req: IncomingMessage, res: ServerResponse) => {
      try {
        const body = await readBody(req)
        const childSessionId = String(body.childSessionId ?? '')
        const parentSessionId = String(body.parentSessionId ?? '')
        if (!childSessionId) return sendJson(res, 400, { error: 'missing childSessionId' })
        if (!parentSessionId) return sendJson(res, 400, { error: 'missing parentSessionId' })
        // Both ends must be stored Sessions. The registry's whole job is to say
        // "that existing child belongs to that existing parent", and a stale id
        // would hide a row that is not there while leaving the real side chat
        // visible. The browser half forks through the Session Controller, which
        // materializes the child before it calls this route.
        if (await ctx.sessionPersistence.stat(parentSessionId) === undefined) {
          return sendJson(res, 400, {
            error: sideChatRefusalText('missing-parent', childSessionId, parentSessionId),
            reason: 'missing-parent',
          })
        }
        if (await ctx.sessionPersistence.stat(childSessionId) === undefined) {
          return sendJson(res, 400, {
            error: sideChatRefusalText('missing-child', childSessionId, parentSessionId),
            reason: 'missing-child',
          })
        }
        // The decision runs INSIDE the registry edit: its fresh read is the
        // authoritative registry, so the number is allocated against what is on
        // disk rather than against the snapshot this Host happened to have.
        let seq = 0
        let alreadyRegistered = false
        try {
          editSideChatRegistry((state) => {
            const plan = planSideChatRegistration({
              childId: childSessionId,
              parentSessionId,
              state,
              parentExists: true,
              childExists: true,
              now: Date.now(),
            })
            if (!plan.ok) {
              throw new SideChatRefusal(plan.reason, sideChatRefusalText(plan.reason, childSessionId, parentSessionId))
            }
            seq = plan.seq
            alreadyRegistered = plan.alreadyRegistered
            if (!plan.alreadyRegistered) state.sideChats[childSessionId] = plan.entry
          })
        } catch (err) {
          if (err instanceof SideChatRefusal) return sendJson(res, 400, { error: err.message, reason: err.reason })
          throw err
        }
        sendJson(res, 200, { ok: true, childSessionId, parentSessionId, seq, alreadyRegistered })
      } catch (err) {
        sendJson(res, 500, { error: errorMessage(err) })
      }
    },
  }), 'dsh-chat-manager: register side-chat route')

  /** One Session's durable artifact, as the delete route's read-only first phase names it. */
  type DeleteArtifact = {
    readonly path: string
    readonly dir: string
    readonly removal: ReturnType<typeof planSessionArtifactRemoval>
  }

  /**
   * Resolve the durable artifact of one Session, writing nothing.
   *
   * Split out of the delete route so the side-chat cascade can prove every
   * child deletable BEFORE the activity gate stops anything: a cascade that
   * stops a child's running turn and only then meets the child's POSIX lease
   * refusal has cost work for a delete that cannot happen. Each child still
   * runs the whole route below (which resolves again), so this is a read-only
   * preflight, never the authority.
   * @param sid - the Session whose artifact removal is being planned.
   * @returns the artifact (null when only accounting is left to clean) and
   *   whether the Host still holds the Session live.
   */
  async function resolveDeleteArtifact(sid: string): Promise<{ artifact: DeleteArtifact | null; live: boolean }> {
    // The Host's public live lookup (the same call the Workspace registry's
    // own `sessionKnown` uses). Both branches below consult it: a Session the
    // Host still holds live can grow an artifact again, so no branch may
    // report success without one.
    const live = ctx.get('sessions')?.get?.(sid)
    // `list()` returns snapshots, and a snapshot carries its metadata
    // under `.header` — there is no `.id` on the snapshot itself. Reading
    // the id off the snapshot matched nothing, so every delete silently
    // kept its log (the request still answered 200) and the Session
    // returned on the next Host start. `stat` is the direct lookup that
    // closes the same gap for a Session the listing does not carry.
    const snapshots = await ctx.sessionPersistence.list()
    const snapshot = snapshots.find(
      (entry: { header?: { id?: string } }) => entry.header?.id === sid,
    ) ?? await ctx.sessionPersistence.stat(sid)
    if (snapshot === undefined) {
      // The Host names no stored Session. Two very different situations reach
      // here, and only one of them may answer 200:
      //   - a ghost id (an archived row whose log is already gone, or a stale
      //     client request): nothing on disk and nothing live, so the
      //     accounting-only delete below IS the complete answer;
      //   - a Session the Host still holds live (its artifact was removed out
      //     of band, or became unreadable to the persistence layer — `list()`
      //     skips an artifact whose header it cannot parse): a 200 here would
      //     hide the row with a client tombstone while a live write handle can
      //     still write that artifact back, i.e. the exact "deleted row comes
      //     back" disagreement the delete route must never create.
      // NOTE: a merely *unmaterialized* live Session never lands here — the
      // JSONL backend lists its own created-but-unmaterialized Sessions, so it
      // takes the artifact branch below and is refused by that branch's
      // "reported a stored session but no log exists" error. This guard is the
      // defensive half of the same rule for everything the listing cannot see.
      if (live !== undefined) {
        throw new Error(`the Host names no stored log for ${sid} yet${LIVE_DELETE_WARNING}`)
      }
      console.warn(`[dsh-chat-manager] delete-session: the Host reports no stored session for ${sid}; removing accounting only`)
      return { artifact: null, live: false }
    }
    // The public `snapshot.location` is the contract (0.2.2+); the
    // JSONL backend's private `locate` is only the fallback — for an
    // older Host build, and for a pending session whose snapshot
    // carries no location yet. Calling the hook first is what made the
    // route depend on a private API for no reason.
    const locationPath = typeof snapshot.location?.path === 'string' && snapshot.location.path !== ''
      ? snapshot.location.path
      : undefined
    // Called ON the service, never extracted: the backend's hook reads
    // its own state off `this` (a bare `const locate = …` call lost it
    // and answered `Cannot read properties of undefined (reading 'root')`).
    const locateAvailable = typeof ctx.sessionPersistence.locate === 'function'
    let locatedPath: string | undefined
    if (locationPath === undefined && locateAvailable) {
      const located = ctx.sessionPersistence.locate!(snapshot.header)
      if (typeof located?.path === 'string' && located.path !== '') locatedPath = located.path
    }
    const resolved = pickSessionArtifactPath({ locationPath, locateAvailable, locatedPath })
    if ('failure' in resolved) {
      // The two failures need different answers: one is a Host build
      // this plugin cannot work with, the other a session the Host
      // cannot map to an artifact.
      throw new Error(resolved.failure === 'no-public-location-and-no-hook'
        ? 'this Host build exposes neither snapshot.location nor sessionPersistence.locate:'
          + ' the session log cannot be removed'
        : `the Host named no session log for ${sid}`)
    }
    const artifactPath = resolved.path
    // The resolved path names ONE generation of the log, and which one
    // differs by source: `locate` maps the file the current format
    // would write (`session.v4.jsonl.zstd`), while `snapshot.location`
    // carries the backend's selected source, which for a migrated
    // Session can be an older generation (`session.jsonl.zstd`). Either
    // way a migrated Session keeps its other generations beside it
    // (`session.v3.jsonl.zstd`, …), so the durable unit is the
    // Session's own directory, not that one file name: removing only
    // the resolved path deleted nothing at all and left the Session to
    // reappear on the next Host start.
    const dir = path.dirname(artifactPath)
    // Only a directory named after this Session may go wholesale;
    // anything else falls back to the single located file.
    const ownsDir = path.basename(dir) === sid
    // The one platform-split branch of this route. On POSIX the session
    // directory IS the lease holder (its `session.lock`) and the only
    // way to stop a live write handle from recreating the log
    // (`open(path, 'a')` creates), so a live session is refused there
    // rather than deleted; Windows' lease is a path-derived kernel
    // semaphore with no file, so the delete stays safe and unchanged.
    const removal = planSessionArtifactRemoval({
      platform: process.platform,
      live: live !== undefined,
      artifactInSessionDirectory: ownsDir,
    })
    // Refuse BEFORE the activity gate: stopping a live session's work
    // does not release its POSIX lease, so asking the person to stop
    // running work for a delete that would be refused anyway only
    // costs them that work.
    if (removal === 'refuse-live-posix') throw new Error(POSIX_LIVE_DELETE_REFUSAL)
    return { artifact: { path: artifactPath, dir, removal }, live: live !== undefined }
  }

  /**
   * Delete one Session, and the side chats registered to it before it.
   *
   * The cascade exists because a side chat has no other way out: it never
   * appears in the session pane, so deleting its parent without it would strand
   * a hidden Session forever. Children are deleted by running THIS route again
   * for each of them (see `invokeDeleteRoute`), which is what keeps every step —
   * artifact removal, workspace accounting, pins, registries, archive — exactly
   * the same as a standalone delete rather than a second implementation that
   * drifts.
   */
  async function deleteSessionRoute(req: IncomingMessage, res: ServerResponse): Promise<void> {
      try {
        const body = await readBody(req)
        const sid = String(body.sessionId ?? '')
        if (!sid) return sendJson(res, 400, { error: 'missing sessionId' })
        // `stopActivity` is the client's answer to the 409 below, so only the
        // literal `true` confirms stopping work — a stray "true" or a 1 must
        // never stop a turn the person did not agree to stop.
        const stopActivity = body.stopActivity === true
        // Phase 1 — name the durable artifact, read-only. Nothing is written or
        // removed before the activity gate has answered: a delete refused for
        // running work must leave the log, the ledger and the pins as they were.
        // A failure here fails the request, so a broken delete can never
        // resurrect the session into a list.
        let artifact: DeleteArtifact | null = null
        let sessionLive = false
        try {
          ({ artifact, live: sessionLive } = await resolveDeleteArtifact(sid))
        } catch (err) {
          failArtifactStage('artifact resolution failed', err)
        }
        // 2) Activity gate. Both branches pass through it: a session whose log
        //    is already gone can still own a job or a schedule — those
        //    providers read their own registries, not the log. The 409 is a
        //    deliberate answer, so it must stay OUTSIDE the artifact
        //    try/catch above (that catch rewrites every failure into a 500).
        //    The delete unit is the Session PLUS its side chats: the person
        //    confirmed one stop for one confirmation, so the gate reports all of
        //    their work at once. A child's running turn would otherwise surface
        //    only after the parent's own gate had already passed.
        // 1c) Side-chat preflight. Each child is deleted by re-entering this
        //     route below, whose artifact phase refuses a POSIX-leased Session
        //     before its activity gate — but that happens only AFTER this
        //     route's gate has already stopped the child's work. Resolving
        //     every child here, read-only and before the gate, gives the
        //     cascade the same "refuse before stopping anything" rule the
        //     parent's own artifact phase follows. A self-named entry (a
        //     hand-edited registry) is ignored: re-entering this route for the
        //     Session being deleted would recurse without deleting anything.
        const sideChatIds = sideChatChildIds(sideChats(), sid)
          .filter((childId) => childId !== sid)
        for (const childId of sideChatIds) {
          try {
            await resolveDeleteArtifact(childId)
          } catch (err) {
            failArtifactStage('side-chat artifact resolution failed', err)
          }
        }
        const units = [...sideChatIds, sid]
        const activity: SessionActivity[] = []
        for (const unit of units) activity.push(...await sessionActivity(unit))
        const gate = planActivityGate(activity, stopActivity)
        if (gate === 'refuse') {
          return sendJson(res, 409, {
            error: activeDeleteRefusal(activity),
            active: true,
            activity,
          })
        }
        if (gate === 'stop') {
          // Fail closed: if the Host cannot stop that work, deleting the log
          // anyway would promise a stop that never happened. Nothing has been
          // removed yet, so a retry is safe (work already stopped stays so).
          for (const unit of units) {
            await stopSessionActivity(unit)
            await settleStoppedActivity(unit)
          }
        }
        // 2b) Side-chat cascade. The children go first: a failure keeps the
        //     parent (fail-closed) and a retry continues with what is left,
        //     while an already-deleted child cannot come back. Each child runs
        //     this same route, so its artifact, accounting and registry entries
        //     are cleaned by the same steps as the parent's.
        const deletedSideChatIds: string[] = []
        for (const childId of sideChatIds) {
          const outcome = await invokeDeleteRoute(childId, stopActivity)
          if (!outcome.ok) return sendJson(res, outcome.status, outcome.body)
          deletedSideChatIds.push(childId)
        }
        // 3) Remove the artifact. Materialize BEFORE removing, unconditionally:
        //    a Session this process still tracks may hold bytes the backend has
        //    not written, and a later (shutdown) flush would recreate what this
        //    delete just removed — the artifact merely existing on disk does
        //    not prove there is nothing pending. `flush` is the service's
        //    documented durability barrier; a failure only warns, because the
        //    removal and the verification below still have to prove themselves.
        if (artifact !== null) {
          const { path: artifactPath, dir, removal } = artifact
          try {
            try {
              await ctx.sessionPersistence.flush()
            } catch (err) {
              console.warn('[dsh-chat-manager] pre-delete flush failed:', errorMessage(err))
            }
            if (removal === 'remove-directory' && fs.existsSync(dir)) {
              fs.rmSync(dir, { recursive: true, force: true })
              // Verified removal: a locked or undeletable artifact must fail the
              // request instead of leaving a Session that comes back later.
              if (fs.existsSync(dir)) throw new Error(`session log survived removal: ${dir}`)
            } else if (fs.existsSync(artifactPath)) {
              fs.rmSync(artifactPath, { recursive: true, force: true })
              if (fs.existsSync(artifactPath)) throw new Error(`session log survived removal: ${artifactPath}`)
              // This branch ran because the artifact sits outside a directory
              // named after the Session, so the directory cannot be removed
              // wholesale: any sibling generation left behind would resurrect
              // the Session, and guessing is not worth a silent 200.
              const siblings = fs.readdirSync(dir)
              if (siblings.length > 0) {
                throw new Error(`session log left sibling artifacts behind: ${siblings.join(', ')}`)
              }
            } else {
              // The Host names a stored Session, yet no artifact exists even
              // after the flush. Nothing here proves the log is gone, and a 200
              // would tombstone the row while the durable Session survives (or a
              // live handle writes it back).
              throw new Error(
                `the Host reported a stored session but no log exists for ${sid}`
                + (sessionLive ? `;${LIVE_DELETE_WARNING}` : ''),
              )
            }
          } catch (err) {
            failArtifactStage('artifact removal failed', err)
          }
        }
        // 4) Accounting plan. Both steps share one rule: a filtered view is not
        //    evidence. The workspace getter hides ids the persistence layer
        //    cannot resolve, and this process's registry map hides an entry
        //    another Host wrote after this process started.
        const workspaces = ctx.workspaceRegistry.list()
        const registryReads: AccountingRegistry[] = listDateFolders().map((dateFolder) => {
          const read = readRegistryFile(dateFolder)
          return read.status === 'ok'
            // `Object.hasOwn`, not `sid in sessions`: a parsed registry inherits
            // from Object.prototype, so `'constructor' in sessions` (and every
            // other prototype key) would read as "registered here" and rewrite
            // a file that never named it.
            ? { dateFolder, read: 'ok', hasSession: Object.hasOwn(read.sessions, sid) }
            : { dateFolder, read: read.status }
        })
        const accounting = planDeleteAccounting({
          workspaces: workspaces.map(workspace => ({ id: workspace.id })),
          registryFolders: registryReads,
        })
        // 5) Workspace accounting: detach from EVERY workspace, not only the
        //    ones that still list the id. `sessionIds` filters ids the
        //    persistence layer cannot resolve, so a ghost row looks unlisted
        //    while its record still carries the slot; the entity's own write
        //    path makes the no-op case free (a record that does not list the id
        //    is returned verbatim, so nothing is written). A failure here still
        //    fails the request: the archive set must not change over an
        //    accounting error.
        const workspaceById = new Map(workspaces.map(workspace => [workspace.id, workspace]))
        for (const workspaceId of accounting.detachWorkspaceIds) {
          const workspace = workspaceById.get(workspaceId)
          if (workspace !== undefined) await workspace.detachSession(sid)
        }
        // 6) Best-effort pin cleanup. The pin set is registry-global, so a
        //    deleted id would linger there forever; `unpinSession` is the
        //    platform's own write (idempotent, and, unlike `pinSession`, it
        //    checks no session existence — the log is already gone by now). A
        //    dangling pin is inert (pin order derives its membership from the
        //    live lists), so a failure warns instead of turning a completed
        //    delete into a 500.
        try {
          await ctx.workspaceRegistry.unpinSession(sid)
        } catch (err) {
          console.warn('[dsh-chat-manager] pin cleanup failed:', errorMessage(err))
        }
        // 7) Chat-folder registry cleanup (best-effort; the folder itself stays
        //    on disk). Runs before the archive removal below, so an unexpected
        //    failure here also leaves the archive untouched. The plan named
        //    every date folder whose parsed registry carries the id — including
        //    folders this process never scanned into its map, which is how an
        //    entry another Host registered after this process started gets
        //    retired. Registries that cannot be read or parsed are left exactly
        //    as they are: a delete is not the place to quarantine a shared file
        //    and rebuild it from an empty set.
        chatState.folders.delete(sid)
        for (const warning of accounting.warnings) {
          console.warn(`[dsh-chat-manager] chat registry left untouched (${warning.reason}): ${warning.dateFolder}`)
        }
        for (const dateFolder of accounting.clearRegistryFolders) {
          editRegistry(dateFolder, (sessions) => { delete sessions[sid] }, { onCorrupt: 'leave', onAbsent: 'leave' })
        }
        // 7b) Side-chat registry cleanup. Every delete path lands here — the
        //     close-a-side-chat tab, the settings page, and (via the cascade in
        //     step 1c) a deleted parent — so a registration can never outlive
        //     the Session it hides: a surviving entry would keep a dead id out
        //     of the lists forever and leave the browser half trying to restore
        //     a tab on it. Best-effort like the pin and cache cleanups: the log
        //     is already gone, and failing the request now cannot bring it back.
        //     An id nobody registered writes nothing, so an ordinary delete
        //     never touches this file.
        if (isSideChat(sideChats(), sid)) {
          try {
            editSideChatRegistry((state) => { delete state.sideChats[sid] })
          } catch (err) {
            console.warn('[dsh-chat-manager] side-chat registry cleanup failed:', errorMessage(err))
          }
        }
        // 8) Best-effort projection-cache cleanup. The platform's
        //    session_projcache domain has no prune path (rows are written
        //    once per session and never removed), so without this a deleted
        //    session's checkpoint would linger in the cache file forever.
        //    Cache rows are never authoritative and reads are identity-bound,
        //    so this is pure hygiene: a failure is logged, not fatal.
        try {
          const cacheDomain = ctx.storageDomain.get('session_projcache')
          const cacheTable = cacheDomain ? cacheDomain.table('sessions') : undefined
          if (cacheTable !== undefined) await cacheTable.delete(sid)
        } catch (err) {
          console.warn('[dsh-chat-manager] projection cache cleanup failed:', errorMessage(err))
        }
        // 9) Un-archive LAST: every fallible step above has succeeded, so the
        //    archive set only changes on a fully successful delete. A failure
        //    anywhere before this point 500s and leaves the archive intact
        //    (a broken delete can never resurrect the session into a list).
        await removeFromArchive(sid)
        // The child ids go back to the browser half, which closes their tabs:
        // a deleted side chat must not leave a tab pointing at nothing. The
        // field is absent for an ordinary delete, so a Session without side
        // chats keeps exactly the answer it always had.
        sendJson(res, 200, deletedSideChatIds.length === 0
          ? { ok: true }
          : { ok: true, deletedSideChatIds })
      } catch (err) {
        sendJson(res, 500, { error: errorMessage(err) })
      }
  }

  /**
   * Run the delete route for one Session and report what it answered.
   *
   * The cascade needs the route's whole pipeline for a child, not a subset of
   * it, and the pipeline is the route. Calling it through a throwaway request
   * is how one implementation serves both: the alternative — a copy — is the
   * one thing that would make a deleted child leave state behind that a deleted
   * Session does not.
   * @param sessionId - the Session to delete.
   * @param stopActivity - whether the person already confirmed stopping its work.
   * @returns the route's verdict, with its body when it refused.
   */
  async function invokeDeleteRoute(
    sessionId: string,
    stopActivity: boolean,
  ): Promise<{ ok: true } | { ok: false; status: number; body: unknown }> {
    const payload = Buffer.from(JSON.stringify({
      sessionId,
      ...(stopActivity ? { stopActivity: true } : {}),
    }))
    const req = {
      async *[Symbol.asyncIterator]() { yield payload },
    } as unknown as IncomingMessage
    let status = 500
    let body: unknown
    const res = {
      writeHead(code: number) { status = code },
      end(text?: string) { body = text === undefined ? undefined : JSON.parse(text) },
    } as unknown as ServerResponse
    await deleteSessionRoute(req, res)
    return status >= 200 && status < 300 ? { ok: true } : { ok: false, status, body }
  }

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/api/chat-manager/delete-session',
    handler: deleteSessionRoute,
  }), 'dsh-chat-manager: delete route')

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/api/chat-manager/restore-session',
    handler: async (req: IncomingMessage, res: ServerResponse) => {
      try {
        const body = await readBody(req)
        const sid = String(body.sessionId ?? '')
        if (!sid) return sendJson(res, 400, { error: 'missing sessionId' })
        await removeFromArchive(sid)
        sendJson(res, 200, { ok: true })
      } catch (err) {
        sendJson(res, 500, { error: errorMessage(err) })
      }
    },
  }), 'dsh-chat-manager: restore route')

  // ---- boot: resolve documents root and scan existing chat folders ----
  try {
    const override = chatRootOverride()
    if (override !== null) {
      // The override names the chat root itself, so no platform lookup runs and
      // `/state` reports `documentsRoot: null` (the client reads `dshRoot`).
      chatState.root = override
    } else {
      chatState.documentsRoot = resolveDocuments()
      chatState.root = path.join(chatState.documentsRoot, CHAT_ROOT_NAME)
    }
    const dateFolders = scanChatFolders()
    console.log(`[dsh-chat-manager] chat root: ${chatState.root}`)
    // Every existing date folder is some chat's workspace root and needs the
    // same explicit full-control ACE a freshly created one gets: on a volume
    // whose root ACL carries no CREATOR OWNER entry, the inherited "Modify"
    // grants neither WRITE_DAC nor WRITE_OWNER, so DSH's workspace grant fails
    // and that chat's first confined tool call dies with
    // `SetNamedSecurityInfoW failed (Win32 5)`. Read-first, so an
    // already-provisionable folder is never re-ACLed (and no inheritable ACE is
    // re-propagated over a large chat folder); a failure only warns, because
    // the ACE is unnecessary under `danger-full-access`.
    if (process.platform === 'win32' && dateFolders.length > 0) {
      // The pass is synchronous (it runs on the startup path), so the deadline
      // goes into the helper: it starts no further icacls call once its floor is
      // reached, which bounds the pass by this budget plus that floor even when
      // the volume stalls mid-folder. A dead or very slow volume must not hold
      // the Host's startup indefinitely. An exhausted pass warns and stops; the
      // chat route still heals today's folder on demand.
      const deadline = Date.now() + CHAT_FOLDER_SWEEP_BUDGET_MS
      let checked = 0
      let repaired = 0
      let failed = 0
      let exhausted = false
      for (const dateFolder of dateFolders) {
        if (Date.now() > deadline) {
          exhausted = true
          break
        }
        checked += 1
        const access = ensureWindowsFolderAccess(dateFolder, { deadline })
        if (!access.ok) {
          failed += 1
          console.warn(`[dsh-chat-manager] chat folder not provisionable: ${dateFolder} (${access.detail ?? 'unknown'})`)
        } else if (access.changed) {
          repaired += 1
        }
      }
      console.log(
        `[dsh-chat-manager] chat folder access: ${checked}/${dateFolders.length} checked,`
        + ` ${repaired} made provisionable, ${failed} failed${exhausted ? ' (sweep budget exhausted)' : ''}`,
      )
    }
  } catch (err) {
    console.warn('[dsh-chat-manager] boot scan failed:', err)
  }
}

export { apply, inject, name }
// Re-exported for the decision-table tests and the ACL acceptance probe: this
// host cannot run the POSIX branch (or a real icacls/ACL evaluation) under test,
// so `test/*.test.mjs` pins the pure seams from the built bundle — the
// session-removal plan, the delete route's activity gate, artifact-path pick and
// accounting rules (whose 409/stop wiring `test/delete-route.test.mjs` drives
// through the built `apply`), the chat-folder section text and its delivery
// trigger (whose assembly/delivery context no probe can read without spending a
// model turn), and the DACL reader/decision the Windows folder check is built
// from — while `.scratch/accept11-acl-deny-shapes.mjs` drives
// `ensureWindowsFolderAccess` itself (the same bundle the Host runs) against
// real folders and DSH's own grant.
export { planSessionArtifactRemoval }
export { DEFAULT_SECTION_MIN_HEIGHT, planSectionFillHeight } from './shared/fill-height.ts'
export { pickSessionArtifactPath, planActivityGate, planDeleteAccounting } from './shared/delete-plan.ts'
export { chatFolderSectionText, chatFolderState, chatFolderStateFor, chatPromptTrigger, SUBAGENT_ORIGIN } from './shared/prompt-section.ts'
export {
  isSideChat, nextSideChatSeq, planSideChatRegistration, readSideChatFileState, readSideChatRegistry,
  sideChatChildIds, sideChatFolderOf, sideChatParentOf,
} from './shared/side-chat.ts'
export {
  ensureWindowsFolderAccess, evaluateDacl, hasTokenGroups, parseDaclSddl, parseOwnSid, parseTokenSids,
  pickSddlLine, planFolderAccess,
} from './win-folder-access.ts'
