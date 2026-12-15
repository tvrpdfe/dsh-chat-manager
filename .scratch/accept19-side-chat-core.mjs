// Side chat, core acceptance: the guide card creates a fork, opens its tab, the
// panel hosts the inherited transcript plus a working composer, one side-chat
// turn leaves the parent's log untouched, and the child stays out of the session
// pane and its search.
// Usage: node .scratch/accept19-side-chat-core.mjs <url>
import fs from 'node:fs';
import path from 'node:path';
import { check, finish, openApp, printEvents, sleep } from './accept2-lib.mjs';

const URL = process.argv[2];
const PARENT = process.env.ACCEPT_SESSION_ID;
// The fixture's last user prompt; its transcript is what the side chat inherits.
const PARENT_TEXT = process.env.ACCEPT_PARENT_TEXT ?? '只回复数字';
// The side-chat prompt asks for a computed result that is not in the prompt, so
// seeing that result on screen proves the reply body rendered (not just a
// completion marker or the echoed question).
const SIDE_CHAT_QUESTION = '111111 加 222222';
const SIDE_CHAT_PROMPT = `只回复 ${SIDE_CHAT_QUESTION} 的结果，不要解释。`;
const EXPECTED_REPLY = '333333';
if (!URL) { console.error('usage: node accept19-side-chat-core.mjs <url>'); process.exit(2); }
if (!PARENT) { console.error('set ACCEPT_SESSION_ID to the fixture session id'); process.exit(2); }
const HOME = process.env.DSH_HOME;
if (!HOME) { console.error('refusing to run without DSH_HOME'); process.exit(2); }
const REGISTRY = path.join(HOME, 'dsh-chat-manager', 'side-chats.json');
const PORT = Number(process.env.ACCEPT_CDP_PORT ?? 9378);

/** Every file under one directory, with its size and mtime: a directory identity. */
function fingerprint(dir) {
  const out = [];
  const walk = (current) => {
    let entries;
    try { entries = fs.readdirSync(current, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) { walk(full); continue; }
      const stat = fs.statSync(full);
      out.push(`${path.relative(dir, full)}:${stat.size}:${stat.mtimeMs}`);
    }
  };
  walk(dir);
  return out.sort().join('\n');
}

/** Find the log directory the Host keeps for one Session id. */
function sessionDir(sessionId) {
  const root = path.join(HOME, 'sessions');
  const queue = [root];
  while (queue.length > 0) {
    const current = queue.shift();
    let entries;
    try { entries = fs.readdirSync(current, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const full = path.join(current, entry.name);
      if (entry.name === sessionId) return full;
      queue.push(full);
    }
  }
  return null;
}

const app = await openApp({ url: URL, port: PORT, width: 1680, height: 1000 });
try {
  await app.navigate();
  const booted = await app.waitForApp({ attempts: 60, intervalMs: 2000 });
  check('the shell booted', booted === true);
  check('no console error on boot', app.consoleErrors().length === 0, JSON.stringify(app.consoleErrors().slice(0, 2)));

  // ---- open the fixture Session ------------------------------------------
  const row = await app.rect(`[data-row-key="session:${PARENT}"]`);
  check('the fixture session has a row', row !== null, JSON.stringify(row));
  if (row === null) { finish('accept19'); }
  else {
    await app.mouseClick(row.x, row.y);
    await sleep(3000);
    const parentDir = sessionDir(PARENT);
    check('the fixture session has a log directory', parentDir !== null, String(parentDir));
    const before = parentDir === null ? '' : fingerprint(parentDir);
    check('the parent log is non-empty before the side chat', before.length > 0, `${before.split('\n').length} file(s)`);

    // ---- the guide card --------------------------------------------------
    const expand = await app.rect('[aria-label="打开右侧边栏"]');
    if (expand !== null) await app.mouseClick(expand.x, expand.y);
    await sleep(1500);
    const guide = await app.evaluate(`(() => {
      const card = document.querySelector('[data-sidebar-right-guide-entry="side-chat"]');
      const kinds = [...document.querySelectorAll('[data-sidebar-right-guide-entry]')].map(e => e.getAttribute('data-sidebar-right-guide-entry'));
      return { kinds, cardText: card ? card.innerText.replace(/\\s+/g, ' ').trim() : null };
    })()`);
    console.log('=== GUIDE ===', JSON.stringify(guide));
    const kinds = guide.kinds || [];
    check('the side-chat card is the guide’s second entry', kinds[0] === 'files' && kinds[1] === 'side-chat', JSON.stringify(kinds));
    check('the terminal card still follows it', kinds.indexOf('terminal') > kinds.indexOf('side-chat'), JSON.stringify(kinds));
    check('the card carries its title and description', guide.cardText !== null && guide.cardText.includes('侧边聊天') && guide.cardText.includes('另开一个分叉会话'), String(guide.cardText));
    await app.screenshot('.scratch/accept19-guide.png');

    // Watch the session rows while the card creates the fork. The platform adds
    // the child to the Session list before the registration write lands; a row
    // that appears and then vanishes here is the flash the pending-hide set
    // exists to prevent.
    await app.evaluate(`(() => {
      window.__dcmRowsBefore = new Set([...document.querySelectorAll('[data-row-key^="session:"]')].map(e => e.getAttribute('data-row-key')));
      window.__dcmFlash = [];
      const record = (el) => {
        if (!el || el.nodeType !== 1) return;
        const key = el.getAttribute && el.getAttribute('data-row-key');
        if (key && key.startsWith('session:') && !window.__dcmRowsBefore.has(key)) window.__dcmFlash.push(key);
        if (el.querySelectorAll) {
          for (const row of el.querySelectorAll('[data-row-key^="session:"]')) {
            const rowKey = row.getAttribute('data-row-key');
            if (!window.__dcmRowsBefore.has(rowKey)) window.__dcmFlash.push(rowKey);
          }
        }
      };
      window.__dcmFlashObs = new MutationObserver((mutations) => {
        for (const mutation of mutations) for (const node of mutation.addedNodes) record(node);
      });
      window.__dcmFlashObs.observe(document.body, { subtree: true, childList: true });
    })()`);
    const card = await app.rect('[data-sidebar-right-guide-entry="side-chat"]');
    if (card !== null) await app.mouseClick(card.x, card.y);
    await sleep(6000);
    const flashRows = await app.evaluate(`(() => {
      if (window.__dcmFlashObs) window.__dcmFlashObs.disconnect();
      const rows = window.__dcmFlash || [];
      delete window.__dcmFlashObs;
      delete window.__dcmFlash;
      delete window.__dcmRowsBefore;
      return rows;
    })()`);
    console.log('=== FLASH ROWS ===', JSON.stringify(flashRows));
    check('no new session row flashes while the side chat is created', flashRows.length === 0, JSON.stringify(flashRows));
    const opened = await app.evaluate(`(() => {
      const strip = document.querySelector('[data-dockkit-strip]');
      const tab = document.querySelector('[data-side-chat-tab]');
      const banner = document.querySelector('[data-side-chat-banner]');
      const tabComposer = document.querySelector('[data-side-chat-tab] [contenteditable="true"]');
      const mainComposer = document.querySelector('[data-composer-seat] [contenteditable="true"], [data-composer-dock] [contenteditable="true"]');
      const mainScroller = [...document.querySelectorAll('[data-conversation-scroll]')]
        .find(el => !el.closest('[data-side-chat-tab]'));
      return {
        stripText: strip ? (strip.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 200) : null,
        tabId: tab ? tab.getAttribute('data-side-chat-tab') : null,
        tabText: tab ? (tab.innerText || '').replace(/\\s+/g, ' ').slice(0, 500) : null,
        mainTranscript: mainScroller ? (mainScroller.innerText || '').replace(/\\s+/g, ' ').slice(0, 1000) : null,
        hasBanner: banner !== null,
        hasTabComposer: tabComposer !== null,
        hasMainComposer: mainComposer !== null,
        slotErrors: [...document.querySelectorAll('[data-slot-error]')].map(e => e.getAttribute('data-slot-error')),
      };
    })()`);
    console.log('=== OPENED ===', JSON.stringify(opened, null, 1));
    check('one tab was opened for the side chat', opened.tabId !== null, `tabId=${opened.tabId}`);
    check('the tab is titled 侧边聊天 1', (opened.stripText || '').includes('侧边聊天 1'), opened.stripText);
    check('the panel shows the inheritance banner', opened.hasBanner === true);
    check('the panel hosts a composer', opened.hasTabComposer === true);
    check('the main conversation is still there', opened.hasMainComposer === true);
    check('the main conversation still shows its transcript', (opened.mainTranscript || '').includes(PARENT_TEXT), String(opened.mainTranscript));
    check('the tab shows the inherited transcript', (opened.tabText || '').includes(PARENT_TEXT) && (opened.tabText || '').includes('已完成'), opened.tabText);
    check('the guide page was replaced by the side-chat tab', (opened.stripText || '').includes('侧边聊天 1') && (opened.stripText || '').includes('开始') === false, opened.stripText);
    check('no slot error boundary fired', opened.slotErrors.length === 0, JSON.stringify(opened.slotErrors));

    const registry = fs.existsSync(REGISTRY) ? JSON.parse(fs.readFileSync(REGISTRY, 'utf8')).sideChats || {} : {};
    const childIds = Object.keys(registry);
    check('the registry holds exactly one side chat', childIds.length === 1, JSON.stringify(registry));
    if (childIds.length === 1) {
      check('it is numbered 1', registry[childIds[0]].seq === 1, JSON.stringify(registry[childIds[0]]));
      check('its parent is the opened session', registry[childIds[0]].parentSessionId === PARENT, registry[childIds[0]].parentSessionId);
      check('the tab address carries the child id', (opened.tabId || '') === childIds[0], `tab=${opened.tabId} child=${childIds[0]}`);
    }

    // ---- one side-chat turn ---------------------------------------------
    const tabComposer = await app.rect('[data-side-chat-tab] [contenteditable="true"]');
    if (tabComposer !== null && childIds.length === 1) {
      const childDirBefore = sessionDir(childIds[0]);
      const childBefore = childDirBefore === null ? '' : fingerprint(childDirBefore);
      const tabTextBefore = opened.tabText || '';
      await app.mouseClick(tabComposer.x, tabComposer.y);
      await sleep(400);
      await app.call('Input.insertText', { text: SIDE_CHAT_PROMPT });
      await sleep(500);
      const typed = await app.evaluate(`(() => { const el = document.querySelector('[data-side-chat-tab] [contenteditable="true"]'); return el ? (el.innerText || '').trim() : null; })()`);
      check('the side-chat composer accepted the text', typed !== null && typed.includes(SIDE_CHAT_PROMPT), String(typed));
      const send = await app.rect('[data-side-chat-tab] [aria-label="发送消息"]');
      check('the side-chat composer offers a send action', send !== null);
      if (send !== null) await app.mouseClick(send.x, send.y);
      // The turn is done when the child's own log changes, the question
      // appears, and the reply's computed result appears on screen; the
      // inherited parent transcript is already on screen, so text alone would
      // answer immediately.
      let recorded = false;
      let answered = false;
      let replied = false;
      for (let i = 0; i < 150 && !(recorded && answered && replied); i += 1) {
        await sleep(1000);
        if (!recorded) {
          const dir = sessionDir(childIds[0]);
          recorded = dir !== null && fingerprint(dir) !== childBefore;
        }
        if (!answered || !replied) {
          const seen = await app.evaluate(`(() => { const tab = document.querySelector('[data-side-chat-tab]'); return tab ? (tab.innerText || '') : ''; })()`).catch(() => '');
          answered = answered || (seen.includes(SIDE_CHAT_QUESTION) && seen !== tabTextBefore);
          // Status chrome never contains a six-digit answer; strip separators
          // so a formatted result (333,333) still matches.
          replied = replied || seen.replace(/[\s,]/g, '').includes(EXPECTED_REPLY);
        }
      }
      check('the side chat recorded its own turn', recorded === true);
      check('the side-chat transcript shows the new question', answered === true);
      check('the side-chat transcript shows the new reply', replied === true, `expected ${EXPECTED_REPLY}`);
      const after = parentDir === null ? '' : fingerprint(parentDir);
      check('the parent log is byte-identical after the side-chat turn', after === before, `before=${before.split('\n').length} after=${after.split('\n').length}`);
      const childDir = sessionDir(childIds[0]);
      check('the side chat has its own log directory', childDir !== null && childDir !== parentDir, String(childDir));
      await app.screenshot('.scratch/accept19-turn.png');
    }

    // ---- hidden from the session pane and its search ---------------------
    const hidden = await app.evaluate(`(async () => {
      const state = await (await fetch('/api/chat-manager/state')).json();
      const ids = Object.keys(state.sideChats || {});
      const rows = [...document.querySelectorAll('[data-row-key]')].map(e => e.getAttribute('data-row-key'));
      const listed = ids.filter(id => rows.some(k => k.includes(id)));
      const search = await (await fetch('/api/chat-manager/search-chats', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: 'Reply' }),
      })).json();
      return { ids, listed, searchHits: (search.items || []).map(i => i.sessionId) };
    })()`);
    check('no row in the session pane names the side chat', hidden.listed.length === 0, JSON.stringify(hidden.listed));
    check('chat search does not answer with it', hidden.searchHits.some(id => hidden.ids.includes(id)) === false, JSON.stringify(hidden.searchHits));

    const errs = app.consoleErrors();
    console.log(`=== CONSOLE ERRORS (${errs.length}) ===`);
    for (const e of errs) console.log(`+${e.at}ms [${e.kind}] ${e.text.slice(0, 600)}`);
    check('no console error during the whole path', errs.length === 0, `${errs.length} event(s)`);
    printEvents(app.events, e => e.kind === 'net' && e.text.includes('chat-manager'));
    finish('accept19');
  }
} finally {
  await app.close();
}
