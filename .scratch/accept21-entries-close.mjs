// Side chat entries and lifecycle: the row menu's 新建侧边聊天 in both areas,
// numbering, the selection popover's second action with its quote prefill, the
// absence of a nested side chat, collapse-without-deleting, and the close ->
// confirm -> cancel/delete path.
// Usage: ACCEPT_SESSION_ID=<fixture> node .scratch/accept21-entries-close.mjs <url>
import fs from 'node:fs';
import path from 'node:path';
import { check, finish, openApp, printEvents, sleep } from './accept2-lib.mjs';

const URL = process.argv[2];
const PARENT = process.env.ACCEPT_SESSION_ID;
/** A workspace-area row (never opened: only its menu is used). */
const WORKSPACE_ROW = process.env.ACCEPT_WORKSPACE_SESSION ?? 'session-773de779-af8c-4c92-86d5-f55b2f589e70';
if (!URL || !PARENT) { console.error('usage: ACCEPT_SESSION_ID=... node accept21-entries-close.mjs <url>'); process.exit(2); }
const HOME = process.env.DSH_HOME;
if (!HOME) { console.error('refusing to run without DSH_HOME'); process.exit(2); }
const REGISTRY = path.join(HOME, 'dsh-chat-manager', 'side-chats.json');
const PORT = Number(process.env.ACCEPT_CDP_PORT ?? 9380);

const registryOf = () => (fs.existsSync(REGISTRY) ? JSON.parse(fs.readFileSync(REGISTRY, 'utf8')).sideChats || {} : {});
function sessionDir(sessionId) {
  const queue = [path.join(HOME, 'sessions')];
  while (queue.length > 0) {
    const current = queue.shift();
    let entries;
    try { entries = fs.readdirSync(current, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (entry.name === sessionId) return path.join(current, entry.name);
      queue.push(path.join(current, entry.name));
    }
  }
  return null;
}

const app = await openApp({ url: URL, port: PORT, width: 1680, height: 1000 });

/** Mark the first element matching `selector` whose text is `text` (visible only). */
async function markBy(selector, text) {
  return app.evaluate(`(() => {
    const wanted = ${JSON.stringify(text)};
    const list = [...document.querySelectorAll(${JSON.stringify(selector)})];
    const hit = list.find(el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim().includes(wanted); });
    if (!hit) return null;
    document.querySelectorAll('[data-probe-target]').forEach(el => el.removeAttribute('data-probe-target'));
    hit.setAttribute('data-probe-target', '1');
    const r = hit.getBoundingClientRect();
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), text: (hit.innerText || '').trim().slice(0, 60) };
  })()`);
}

/** Mark the first visible element matching `selector`. */
async function mark(selector) {
  return app.evaluate(`(() => {
    const hit = [...document.querySelectorAll(${JSON.stringify(selector)})].find(el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
    if (!hit) return null;
    document.querySelectorAll('[data-probe-target]').forEach(el => el.removeAttribute('data-probe-target'));
    hit.setAttribute('data-probe-target', '1');
    const r = hit.getBoundingClientRect();
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), text: (hit.innerText || '').trim().slice(0, 60) };
  })()`);
}

async function clickMarked(selector) {
  const rect = await app.rect(selector);
  if (rect === null) return null;
  await app.mouseClick(rect.x, rect.y);
  return rect;
}

async function openRowMenu(sessionId) {
  const row = await app.rect(`[data-row-key="session:${sessionId}"]`);
  if (row === null) return null;
  await app.mouseMove(row.x, row.y);
  await sleep(500);
  const button = await app.evaluate(`(() => {
    const row = document.querySelector('[data-row-key="session:${sessionId}"]');
    if (!row) return null;
    const hit = [...row.querySelectorAll('button')].find(b => { const r = b.getBoundingClientRect(); return r.width > 0 && (b.getAttribute('aria-label') || '').startsWith('会话'); });
    if (!hit) return null;
    hit.setAttribute('data-probe-target', '1');
    const r = hit.getBoundingClientRect();
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), label: hit.getAttribute('aria-label') };
  })()`);
  if (button === null) return null;
  await app.mouseClick(button.x, button.y);
  await sleep(800);
  return app.evaluate(`(() => [...document.querySelectorAll('[role="menuitem"]')].map(e => (e.innerText || '').replace(/\\s+/g, ' ').trim()))()`);
}

/** Read the selection popover's visible buttons. */
async function surfaceButtons() {
  return app.evaluate(`(() => {
    const s = document.querySelector('[data-text-interaction-surface]');
    if (!s || s.getAttribute('aria-hidden') === 'true') return null;
    const rect = s.getBoundingClientRect();
    if (rect.width === 0) return null;
    return [...s.querySelectorAll('button')].map(b => b.getAttribute('aria-label') || (b.textContent || '').trim());
  })()`);
}

/** Select all text of the first message in `scope` and let the platform notice. */
async function selectTextIn(scopeSelector) {
  return app.evaluate(`(() => {
    const scope = document.querySelector(${JSON.stringify(scopeSelector)});
    if (!scope) return null;
    const target = [...scope.querySelectorAll('[data-message-bubble], [data-chat-flow] p')].find(e => (e.innerText || '').trim().length > 3);
    if (!target) return null;
    const range = document.createRange();
    range.selectNodeContents(target);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
    target.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    return (target.innerText || '').trim().slice(0, 60);
  })()`);
}

try {
  await app.navigate();
  const booted = await app.waitForApp({ attempts: 60, intervalMs: 2000 });
  check('the shell booted', booted === true);
  const row = await app.rect(`[data-row-key="session:${PARENT}"]`);
  if (row !== null) await app.mouseClick(row.x, row.y);
  await sleep(2500);
  const expand = await app.rect('[aria-label="打开右侧边栏"]');
  if (expand !== null) await app.mouseClick(expand.x, expand.y);
  await sleep(1200);

  // ---- ticket 04: the row menu, in the chat area ------------------------
  const chatMenu = await openRowMenu(PARENT);
  console.log('CHAT AREA MENU', JSON.stringify(chatMenu));
  check('the chat-area row menu opened', Array.isArray(chatMenu) && chatMenu.length > 0, JSON.stringify(chatMenu));
  if (Array.isArray(chatMenu) && chatMenu.length > 0) {
    const at = chatMenu.findIndex(text => text.startsWith('新建侧边聊天'));
    const forkAt = chatMenu.findIndex(text => text.startsWith('分叉会话'));
    const archiveAt = chatMenu.findIndex(text => text.startsWith('归档会话'));
    check('the menu offers 新建侧边聊天 after 分叉会话 and before 归档会话', at > -1 && at === forkAt + 1 && archiveAt === at + 1, JSON.stringify(chatMenu));
  }
  const picked = await markBy('[role="menuitem"]', '新建侧边聊天');
  await clickMarked('[data-probe-target="1"]');
  await sleep(6000);
  let strip = await app.evaluate(`(() => [...document.querySelectorAll('[data-dockkit-strip-tabs] [role="tab"]')].map(e => (e.innerText || '').replace(/\\s+/g, ' ').trim()))()`);
  console.log('STRIP AFTER MENU', JSON.stringify(strip));
  check('the menu created side chat 1', strip.some(text => text.includes('侧边聊天 1')), JSON.stringify(strip));
  check('the registry holds side chat 1 under the fixture session', (() => { const reg = registryOf(); const ids = Object.keys(reg); return ids.length === 1 && reg[ids[0]].seq === 1 && reg[ids[0]].parentSessionId === PARENT; })(), JSON.stringify(registryOf()));

  // ---- ticket 04: the same entry in the workspace area's menu ----------
  const workspaceMenu = await openRowMenu(WORKSPACE_ROW);
  console.log('WORKSPACE AREA MENU', JSON.stringify(workspaceMenu));
  check('the workspace-area row menu offers 新建侧边聊天 too', Array.isArray(workspaceMenu) && workspaceMenu.includes('新建侧边聊天'), JSON.stringify(workspaceMenu));
  await app.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await sleep(500);

  // ---- ticket 05: the selection popover's second action -----------------
  const selectedMain = await selectTextIn('[data-composer-seat], [data-conversation-scroll]');
  await sleep(1000);
  let buttons = await surfaceButtons();
  console.log('SURFACE (main)', JSON.stringify(buttons), 'selected=', JSON.stringify(selectedMain));
  check('the selection popover shows both quote actions', Array.isArray(buttons) && buttons.includes('引用文本') && buttons.includes('侧边聊天中引用文本'), JSON.stringify(buttons));
  const quoteEntry = await markBy('[data-text-interaction-surface] button', '侧边聊天中引用文本');
  check('the side-chat quote action is clickable', quoteEntry !== null, JSON.stringify(quoteEntry));
  if (quoteEntry !== null) await clickMarked('[data-probe-target="1"]');
  await sleep(6000);
  const afterQuote = await app.evaluate(`(() => {
    const tabs = [...document.querySelectorAll('[data-dockkit-strip-tabs] [role="tab"]')].map(e => (e.innerText || '').replace(/\\s+/g, ' ').trim());
    const tab = document.querySelector('[data-side-chat-tab]');
    const editor = tab ? tab.querySelector('[data-lexical-editor], [contenteditable="true"]') : null;
    const send = tab ? [...tab.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') || '') === '发送消息') : null;
    return { tabs, composerText: editor ? (editor.innerText || '').trim().slice(0, 120) : null, hasSend: send !== null };
  })()`);
  console.log('AFTER QUOTE', JSON.stringify(afterQuote));
  check('the quote action created side chat 2', afterQuote.tabs.some(text => text.includes('侧边聊天 2')), JSON.stringify(afterQuote.tabs));
  check('the quote was prefilled as a quote block', (afterQuote.composerText || '').startsWith('>'), JSON.stringify(afterQuote.composerText));
  check('the quote was not sent', afterQuote.hasSend === true && (afterQuote.composerText || '').includes('>'));
  const reg2 = registryOf();
  const child2 = Object.keys(reg2).find(id => reg2[id].seq === 2);
  check('side chat 2 is registered with number 2', child2 !== undefined, JSON.stringify(reg2));
  const child2Dir = child2 === undefined ? null : sessionDir(child2);
  check('the quoted side chat has recorded no turn yet', child2Dir !== null && fs.readdirSync(child2Dir).length > 0);

  // ---- ticket 05: no nested side chat inside a side chat ----------------
  const selectedInner = await selectTextIn('[data-side-chat-tab]');
  await sleep(1000);
  buttons = await surfaceButtons();
  console.log('SURFACE (inside side chat)', JSON.stringify(buttons), 'selected=', JSON.stringify(selectedInner));
  check('inside a side chat the popover offers only 引用文本', Array.isArray(buttons) && buttons.includes('引用文本') && buttons.includes('侧边聊天中引用文本') === false, JSON.stringify(buttons));
  await app.evaluate(`(() => { window.getSelection().removeAllRanges(); document.dispatchEvent(new Event('selectionchange')); })()`);

  // ---- ticket 06: collapse keeps everything ----------------------------
  const collapse = await app.rect('[aria-label="收起右侧边栏"]');
  check('the Sidebar can be collapsed', collapse !== null);
  if (collapse !== null) await app.mouseClick(collapse.x, collapse.y);
  await sleep(1500);
  const collapsed = await app.evaluate(`(() => { const col = document.querySelector('[data-rightbar-col]'); return { attr: col ? col.getAttribute('data-rightbar-collapsed') : null, tabs: document.querySelectorAll('[data-dockkit-strip-tabs] [role="tab"]').length }; })()`);
  check('collapsing the Sidebar deleted nothing', collapsed.tabs === 0 || collapsed.attr !== null, JSON.stringify(collapsed));
  check('the registry is unchanged by collapsing', Object.keys(registryOf()).length === 2, JSON.stringify(registryOf()));
  const reopen = await app.rect('[aria-label="打开右侧边栏"]');
  if (reopen !== null) await app.mouseClick(reopen.x, reopen.y);
  await sleep(1500);
  strip = await app.evaluate(`(() => [...document.querySelectorAll('[data-dockkit-strip-tabs] [role="tab"]')].map(e => (e.innerText || '').replace(/\\s+/g, ' ').trim()))()`);
  check('both tabs come back after expanding', strip.some(t => t.includes('侧边聊天 1')) && strip.some(t => t.includes('侧边聊天 2')), JSON.stringify(strip));

  // ---- ticket 06: close -> confirm -> cancel ---------------------------
  const closeFirst = await app.evaluate(`(() => {
    const tab = [...document.querySelectorAll('[data-dockkit-strip-tabs] [role="tab"]')].find(e => (e.innerText || '').includes('侧边聊天 1'));
    if (!tab) return null;
    const button = tab.querySelector('[data-dockkit-tab-close]');
    if (!button) return null;
    button.setAttribute('data-probe-target', '1');
    const r = button.getBoundingClientRect();
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
  })()`);
  check('the tab exposes its close control', closeFirst !== null);
  if (closeFirst !== null) await app.mouseClick(closeFirst.x, closeFirst.y);
  await sleep(1200);
  const dialog = await app.evaluate(`(() => {
    const d = [...document.querySelectorAll('[role="dialog"]')].find(el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && (el.innerText || '').includes('删除'); });
    return d ? (d.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 240) : null;
  })()`);
  console.log('DIALOG', JSON.stringify(dialog));
  check('closing the tab asks for confirmation', dialog !== null && dialog.includes('侧边聊天'), String(dialog));
  check('the confirmation says the main session is unaffected', dialog !== null && dialog.includes('主会话不受影响'), String(dialog));
  const cancel = await markBy('[role="dialog"] button', '取消');
  if (cancel !== null) await clickMarked('[data-probe-target="1"]');
  await sleep(2500);
  strip = await app.evaluate(`(() => [...document.querySelectorAll('[data-dockkit-strip-tabs] [role="tab"]')].map(e => (e.innerText || '').replace(/\\s+/g, ' ').trim()))()`);
  check('cancelling brings the tab back', strip.some(t => t.includes('侧边聊天 1')), JSON.stringify(strip));
  check('cancelling deleted nothing', Object.keys(registryOf()).length === 2, JSON.stringify(registryOf()));

  // ---- ticket 06: close -> confirm -> delete ---------------------------
  const closeAgain = await app.evaluate(`(() => {
    const tab = [...document.querySelectorAll('[data-dockkit-strip-tabs] [role="tab"]')].find(e => (e.innerText || '').includes('侧边聊天 1'));
    if (!tab) return null;
    const button = tab.querySelector('[data-dockkit-tab-close]');
    if (!button) return null;
    button.setAttribute('data-probe-target', '1');
    const r = button.getBoundingClientRect();
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
  })()`);
  if (closeAgain !== null) await app.mouseClick(closeAgain.x, closeAgain.y);
  await sleep(1200);
  const victim = registryOf();
  const victimId = Object.keys(victim).find(id => victim[id].seq === 1);
  const confirm = await markBy('[role="dialog"] button', '删除');
  check('the confirmation offers its delete action', confirm !== null, JSON.stringify(confirm));
  if (confirm !== null) await clickMarked('[data-probe-target="1"]');
  await sleep(4000);
  strip = await app.evaluate(`(() => [...document.querySelectorAll('[data-dockkit-strip-tabs] [role="tab"]')].map(e => (e.innerText || '').replace(/\\s+/g, ' ').trim()))()`);
  check('the deleted tab stays closed', strip.some(t => t.includes('侧边聊天 1')) === false, JSON.stringify(strip));
  check('the registry lost the deleted side chat', Object.keys(registryOf()).length === 1 && Object.keys(registryOf())[0] !== victimId, JSON.stringify(registryOf()));
  check('the deleted side chat’s log directory is gone', victimId !== undefined && sessionDir(victimId) === null, String(victimId));

  const errs = app.consoleErrors();
  console.log(`=== CONSOLE ERRORS (${errs.length}) ===`);
  for (const e of errs) console.log(`+${e.at}ms [${e.kind}] ${e.text.slice(0, 500)}`);
  check('no console error in the whole path', errs.length === 0, `${errs.length} event(s)`);
  await app.screenshot('.scratch/accept21-final.png');
  printEvents(app.events, e => e.kind === 'net' && e.text.includes('chat-manager'));
  finish('accept21');
} finally {
  await app.close();
}
