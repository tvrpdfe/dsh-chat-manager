// The two assertions the first pass could not land:
// 1. the workspace-area row menu's 新建侧边聊天 (after expanding a workspace group);
// 2. closing a side-chat tab while its turn runs → Host 409 → the second
//    "stop and delete" confirmation, and cancelling it reopens the tab.
// Usage: node .scratch/accept28-running.mjs <url>
import fs from 'node:fs';
import path from 'node:path';
import { check, finish, openApp, printEvents, sleep } from './accept2-lib.mjs';

const URL = process.argv[2];
if (!URL) { console.error('usage: node accept28-running.mjs <url>'); process.exit(2); }
const HOME = process.env.DSH_HOME;
if (!HOME) { console.error('refusing to run without DSH_HOME'); process.exit(2); }
const REGISTRY = path.join(HOME, 'dsh-chat-manager', 'side-chats.json');
const PORT = Number(process.env.ACCEPT_CDP_PORT ?? 9388);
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

const app = await openApp({ url: URL, port: PORT, width: 1680, height: 1000 });
const dialogText = () => app.evaluate(`(() => { const d = [...document.querySelectorAll('[role="dialog"]')].find(el => el.getBoundingClientRect().width > 0 && (el.innerText || '').includes('删除')); return d ? (d.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 300) : null; })()`);
const clickDialog = async (label) => {
  const rect = await app.evaluate(`(() => {
    for (const d of [...document.querySelectorAll('[role="dialog"]')].filter(el => el.getBoundingClientRect().width > 0)) {
      const b = [...d.querySelectorAll('button')].find(x => (x.innerText || '').trim().startsWith(${JSON.stringify(label)}));
      if (!b) continue;
      const r = b.getBoundingClientRect();
      return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
    }
    return null;
  })()`);
  if (rect !== null) await app.mouseClick(rect.x, rect.y);
  return rect !== null;
};
async function openMenuFor(selector) {
  const rect = await app.rect(selector);
  if (rect === null) return null;
  await app.mouseMove(rect.x, rect.y);
  await sleep(600);
  const button = await app.evaluate(`(() => {
    const row = document.querySelector(${JSON.stringify(selector)});
    if (!row) return null;
    const hit = [...row.querySelectorAll('button')].find(b => b.getBoundingClientRect().width > 0 && (b.getAttribute('aria-label') || '').startsWith('会话'));
    if (!hit) return null;
    const r = hit.getBoundingClientRect();
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
  })()`);
  if (button === null) return null;
  await app.mouseClick(button.x, button.y);
  await sleep(800);
  return app.evaluate(`(() => [...document.querySelectorAll('[role="menuitem"]')].map(e => (e.innerText || '').replace(/\\s+/g, ' ').trim()))()`);
}

/** Hover one row by its key (scrolling it into view first) and read its menu. */
async function openMenuForRow(rowKey) {
  const selector = `[data-row-key="${rowKey}"]`;
  const rect = await app.evaluate(`(() => {
    const row = document.querySelector(${JSON.stringify(selector)});
    if (!row) return null;
    row.scrollIntoView({ block: 'center' });
    const r = row.getBoundingClientRect();
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), h: Math.round(r.height) };
  })()`);
  if (rect === null || rect.h === 0) return null;
  await app.mouseMove(rect.x, rect.y);
  await sleep(700);
  const button = await app.evaluate(`(() => {
    const row = document.querySelector(${JSON.stringify(selector)});
    if (!row) return null;
    const hit = [...row.querySelectorAll('button')].find(b => b.getBoundingClientRect().width > 0 && (b.getAttribute('aria-label') || '').startsWith('会话'));
    if (!hit) return null;
    const r = hit.getBoundingClientRect();
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
  })()`);
  if (button === null) return null;
  await app.mouseClick(button.x, button.y);
  await sleep(800);
  return app.evaluate(`(() => [...document.querySelectorAll('[role="menuitem"]')].map(e => (e.innerText || '').replace(/\\s+/g, ' ').trim()))()`);
}

try {
  await app.navigate();
  await app.waitForApp({ attempts: 60, intervalMs: 2000 });

  // ---- (1) the workspace area's row menu ------------------------------
  const groups = await app.evaluate(`(() => {
    const chatTree = [...document.querySelectorAll('[role="tree"]')].find(t => (t.getAttribute('aria-label') || '') === '聊天');
    return [...document.querySelectorAll('[data-row-key^="workspace:"]')]
      .filter(g => !chatTree || !chatTree.contains(g))
      .map((g, i) => { g.setAttribute('data-probe-group', String(i)); const r = g.getBoundingClientRect(); return { i, x: Math.round(r.x + 20), y: Math.round(r.y + r.height / 2) }; });
  })()`);
  let workspaceRow = null;
  for (const group of groups) {
    await app.mouseClick(group.x, group.y);
    await sleep(900);
    workspaceRow = await app.evaluate(`(() => {
      const chatTree = [...document.querySelectorAll('[role="tree"]')].find(t => (t.getAttribute('aria-label') || '') === '聊天');
      const row = [...document.querySelectorAll('[data-row-key^="session:"]')].find(r => (!chatTree || !chatTree.contains(r)) && r.getBoundingClientRect().height > 0);
      if (!row) return null;
      row.setAttribute('data-probe-row', '1');
      return row.getAttribute('data-row-key');
    })()`);
    if (workspaceRow !== null) break;
  }
  console.log('WORKSPACE ROW', workspaceRow);
  check('a workspace-area session row becomes visible after expanding a group', workspaceRow !== null, String(workspaceRow));
  if (workspaceRow !== null) {
    const items = await openMenuForRow(workspaceRow);
    console.log('WORKSPACE MENU', JSON.stringify(items));
    const at = Array.isArray(items) ? items.findIndex(t => t.startsWith('新建侧边聊天')) : -1;
    const forkAt = Array.isArray(items) ? items.findIndex(t => t.startsWith('分叉会话')) : -1;
    const archiveAt = Array.isArray(items) ? items.findIndex(t => t.startsWith('归档会话')) : -1;
    check('the workspace-area menu offers 新建侧边聊天 between 分叉会话 and 归档会话', at > -1 && forkAt > -1 && archiveAt > -1 && forkAt < at && at < archiveAt, JSON.stringify(items));
    await app.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await sleep(500);
  }

  // ---- fixture: a chat with one finished turn -------------------------
  const before = await app.evaluate(`(async () => Object.keys((await (await fetch('/api/chat-manager/state')).json()).folders || {}))()`);
  const addChat = await app.rect('[aria-label="新建聊天"]');
  check('the chat area offers 新建聊天', addChat !== null);
  if (addChat !== null) await app.mouseClick(addChat.x, addChat.y);
  const composerReady = await app.waitFor(`document.querySelectorAll('[contenteditable="true"]').length > 0`, { attempts: 60, intervalMs: 500 });
  check('a composer appeared', composerReady === true);
  const composer = await app.rect('[contenteditable="true"]');
  if (composer !== null) {
    await app.mouseClick(composer.x, composer.y);
    await sleep(400);
    await app.call('Input.insertText', { text: '只回复数字 9' });
    await sleep(500);
    const send = await app.rect('[aria-label="发送消息"]');
    if (send !== null) await app.mouseClick(send.x, send.y);
  }
  let parentId = null;
  for (let i = 0; i < 90 && parentId === null; i += 1) {
    await sleep(1000);
    const state = await app.evaluate(`(async () => await (await fetch('/api/chat-manager/state')).json())()`);
    const fresh = Object.keys(state.folders || {}).filter(id => !before.includes(id));
    if (fresh.length > 0) parentId = fresh[0];
  }
  check('the fixture session exists', parentId !== null, String(parentId));
  const finished = await app.waitFor(`(() => document.body.innerText.includes('已完成'))()`, { attempts: 120, intervalMs: 1000 });
  check('the fixture finished its turn', finished === true);
  const expand = await app.rect('[aria-label="打开右侧边栏"]');
  if (expand !== null) await app.mouseClick(expand.x, expand.y);
  await sleep(1200);

  // ---- a side chat, and a running turn inside it ----------------------
  const picked = await openMenuFor(`[data-row-key="session:${parentId}"]`);
  const createAt = Array.isArray(picked) ? picked.findIndex(t => t.startsWith('新建侧边聊天')) : -1;
  check('the row menu offers 新建侧边聊天', createAt > -1, JSON.stringify(picked));
  const createRect = await app.evaluate(`(() => { const hit = [...document.querySelectorAll('[role="menuitem"]')].find(e => (e.innerText || '').startsWith('新建侧边聊天')); if (!hit) return null; const r = hit.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
  if (createRect !== null) await app.mouseClick(createRect.x, createRect.y);
  await sleep(6000);
  const opened = Object.keys(registryOf()).filter(id => registryOf()[id].parentSessionId === parentId);
  check('one side chat is open for the fixture', opened.length === 1, JSON.stringify(registryOf()));
  const childId = opened[0];

  const tabComposer = await app.rect('[data-side-chat-tab] [contenteditable="true"]');
  check('the side-chat composer is there', tabComposer !== null);
  if (tabComposer !== null && childId !== undefined) {
    await app.mouseClick(tabComposer.x, tabComposer.y);
    await sleep(400);
    await app.call('Input.insertText', { text: '请写一段 800 字的说明，逐段展开，不要省略，也不要提前结束。' });
    await sleep(500);
    const send = await app.rect('[data-side-chat-tab] [aria-label="发送消息"]');
    if (send !== null) await app.mouseClick(send.x, send.y);
    // A running turn shows the composer's stop control; the tab is closed right
    // away so the Host still has the turn when the delete arrives.
    const seenStop = await app.waitFor(`document.querySelector('[data-side-chat-tab] [aria-label="停止生成"]') !== null`, { attempts: 40, intervalMs: 500 });
    console.log('RUNNING', JSON.stringify({ seenStop }));
    check('the side chat is running a turn', seenStop === true, JSON.stringify({ seenStop }));
    if (seenStop === true) {
      const closeRect = await app.evaluate(`(() => {
        const tab = [...document.querySelectorAll('[data-dockkit-strip-tabs] [role="tab"]')].find(e => (e.innerText || '').includes('侧边聊天'));
        const b = tab ? tab.querySelector('[data-dockkit-tab-close]') : null;
        if (!b) return null;
        const r = b.getBoundingClientRect();
        return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
      })()`);
      if (closeRect !== null) await app.mouseClick(closeRect.x, closeRect.y);
      await sleep(1200);
      check('closing a running side chat asks first', (await dialogText()) !== null, String(await dialogText()));
      await clickDialog('删除');
      await sleep(2500);
      const busy = await dialogText();
      console.log('BUSY DIALOG', JSON.stringify(busy));
      check('running work turns the delete into the stop-and-delete step', busy !== null && busy.includes('停止并删除'), String(busy));
      const cancelled = await clickDialog('取消');
      check('the stop-and-delete step can be cancelled', cancelled === true);
      await sleep(3500);
      const tabs = await app.evaluate(`(() => [...document.querySelectorAll('[data-dockkit-strip-tabs] [role="tab"]')].map(e => (e.innerText || '').replace(/\\s+/g, ' ').trim()))()`);
      check('cancelling reopens the side-chat tab', tabs.some(t => t.startsWith('侧边聊天')), JSON.stringify(tabs));
      check('the side chat survived in the registry', childId in registryOf(), JSON.stringify(registryOf()));
    }
  }

  const errs = app.consoleErrors().filter(e => !e.text.includes('[deepseek-account]') && !/ERR_CONNECTION|WebSocket/i.test(e.text));
  check('no relevant console error', errs.length === 0, JSON.stringify(errs.slice(0, 3)));
  await app.screenshot('.scratch/accept28-final.png');
  printEvents(app.events, e => e.kind === 'net' && e.text.includes('delete-session'));
  finish('accept28');
} finally {
  await app.close();
}
