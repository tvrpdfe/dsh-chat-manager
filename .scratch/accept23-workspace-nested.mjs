// Side chat fix-ups (round 2): the workspace-area menu entry (after expanding a
// workspace group), and the selection popover inside a side-chat tab (the page
// has two surfaces now, so every visible one is inspected). Leaves two side
// chats open for the restart probes.
// Usage: ACCEPT_SESSION_ID=<fixture> node .scratch/accept23-workspace-nested.mjs <url>
import fs from 'node:fs';
import path from 'node:path';
import { check, finish, openApp, printEvents, sleep } from './accept2-lib.mjs';

const URL = process.argv[2];
const PARENT = process.env.ACCEPT_SESSION_ID;
if (!URL || !PARENT) { console.error('usage: ACCEPT_SESSION_ID=... node accept23-workspace-nested.mjs <url>'); process.exit(2); }
const HOME = process.env.DSH_HOME;
if (!HOME) { console.error('refusing to run without DSH_HOME'); process.exit(2); }
const PORT = Number(process.env.ACCEPT_CDP_PORT ?? 9382);

const app = await openApp({ url: URL, port: PORT, width: 1680, height: 1000 });

/** Every visible selection surface's buttons (the page can host several). */
const visibleSurfaces = () => app.evaluate(`(() => {
  return [...document.querySelectorAll('[data-text-interaction-surface]')]
    .filter(s => s.getAttribute('aria-hidden') !== 'true' && s.getBoundingClientRect().width > 0)
    .map(s => ({ text: (s.innerText || '').replace(/\\s+/g, ' ').trim(), buttons: [...s.querySelectorAll('button')].map(b => b.getAttribute('aria-label') || (b.textContent || '').trim()) }));
})()`);

async function openMenuFor(rowSelector) {
  const rect = await app.rect(rowSelector);
  await app.mouseMove(rect.x, rect.y);
  await sleep(600);
  const button = await app.evaluate(`(() => {
    const row = document.querySelector(${JSON.stringify(rowSelector)});
    if (!row) return null;
    const hit = [...row.querySelectorAll('button')].find(b => { const r = b.getBoundingClientRect(); return r.width > 0 && (b.getAttribute('aria-label') || '').startsWith('会话'); });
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

  // ---- ticket 04: the workspace area's menu ---------------------------
  const group = await app.evaluate(`(() => {
    const chatTree = [...document.querySelectorAll('[role="tree"]')].find(t => (t.getAttribute('aria-label') || '') === '聊天');
    const groups = [...document.querySelectorAll('[data-row-key^="workspace:"]')].filter(g => !chatTree || !chatTree.contains(g));
    if (groups.length === 0) return null;
    const g = groups[0];
    g.setAttribute('data-probe-group', '1');
    const r = g.getBoundingClientRect();
    return { key: g.getAttribute('data-row-key'), x: Math.round(r.x + 40), y: Math.round(r.y + r.height / 2) };
  })()`);
  console.log('WORKSPACE GROUP', JSON.stringify(group));
  if (group !== null) {
    await app.mouseClick(group.x, group.y);
    await sleep(1200);
  }
  const workspaceRow = await app.evaluate(`(() => {
    const chatTree = [...document.querySelectorAll('[role="tree"]')].find(t => (t.getAttribute('aria-label') || '') === '聊天');
    const row = [...document.querySelectorAll('[data-row-key^="session:"]')].find(r => (!chatTree || !chatTree.contains(r)) && r.getBoundingClientRect().height > 0);
    if (!row) return null;
    row.setAttribute('data-probe-row', '1');
    return row.getAttribute('data-row-key');
  })()`);
  console.log('WORKSPACE ROW', workspaceRow);
  check('a workspace-area session row is visible once a group is expanded', workspaceRow !== null, String(workspaceRow));
  if (workspaceRow !== null) {
    const items = await openMenuFor(`[data-probe-row="1"]`);
    console.log('WORKSPACE MENU', JSON.stringify(items));
    const at = Array.isArray(items) ? items.findIndex(t => t.startsWith('新建侧边聊天')) : -1;
    const forkAt = Array.isArray(items) ? items.findIndex(t => t.startsWith('分叉会话')) : -1;
    const archiveAt = Array.isArray(items) ? items.findIndex(t => t.startsWith('归档会话')) : -1;
    check('the workspace-area menu offers 新建侧边聊天 between 分叉会话 and 归档会话', at > -1 && forkAt > -1 && archiveAt > -1 && forkAt < at && at < archiveAt, JSON.stringify(items));
    await app.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await sleep(500);
  }

  // ---- open the fixture, expand the Sidebar, add two side chats --------
  const row = await app.rect(`[data-row-key="session:${PARENT}"]`);
  if (row !== null) await app.mouseClick(row.x, row.y);
  await sleep(2500);
  const expand = await app.rect('[aria-label="打开右侧边栏"]');
  if (expand !== null) await app.mouseClick(expand.x, expand.y);
  await sleep(1200);
  for (let round = 0; round < 2; round += 1) {
    const items = await openMenuFor(`[data-row-key="session:${PARENT}"]`);
    const at = Array.isArray(items) ? items.findIndex(t => t.startsWith('新建侧边聊天')) : -1;
    if (at < 0) { check('the row menu offers 新建侧边聊天', false, JSON.stringify(items)); break; }
    const rect = await app.evaluate(`(() => {
      const hit = [...document.querySelectorAll('[role="menuitem"]')].find(e => (e.innerText || '').startsWith('新建侧边聊天'));
      if (!hit) return null;
      const r = hit.getBoundingClientRect();
      return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
    })()`);
    if (rect !== null) await app.mouseClick(rect.x, rect.y);
    await sleep(6000);
  }
  const tabs = await app.evaluate(`(() => [...document.querySelectorAll('[data-dockkit-strip-tabs] [role="tab"]')].map(e => (e.innerText || '').replace(/\\s+/g, ' ').trim()))()`);
  console.log('TABS', JSON.stringify(tabs));
  check('two side chats are open', tabs.filter(t => t.startsWith('侧边聊天')).length >= 2, JSON.stringify(tabs));

  // ---- ticket 05: the popover inside a side chat, across all surfaces --
  const messageRect = await app.evaluate(`(() => {
    const tab = document.querySelector('[data-side-chat-tab]');
    if (!tab) return null;
    const target = [...tab.querySelectorAll('[data-message-bubble]')].find(e => (e.innerText || '').trim().length > 3);
    if (!target) return null;
    const r = target.getBoundingClientRect();
    return { x: Math.round(r.x + Math.min(40, r.width / 2)), y: Math.round(r.y + r.height / 2) };
  })()`);
  check('the side-chat tab shows a message to select', messageRect !== null);
  if (messageRect !== null) {
    await app.call('Input.dispatchMouseEvent', { type: 'mousePressed', x: messageRect.x, y: messageRect.y, button: 'left', buttons: 1, clickCount: 3 });
    await app.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: messageRect.x, y: messageRect.y, button: 'left', buttons: 0, clickCount: 3 });
    await sleep(1500);
  }
  const surfaces = await visibleSurfaces();
  console.log('SURFACES', JSON.stringify(surfaces));
  const withQuote = surfaces.filter(s => s.buttons.includes('侧边聊天中引用文本'));
  check('a selection inside a side chat opens a popover with only 引用文本', surfaces.length > 0 && surfaces.every(s => s.buttons.includes('引用文本') && !s.buttons.includes('侧边聊天中引用文本')) && withQuote.length === 0, JSON.stringify(surfaces));

  const reg = JSON.parse(fs.readFileSync(path.join(HOME, 'dsh-chat-manager', 'side-chats.json'), 'utf8')).sideChats;
  console.log('REGISTRY', JSON.stringify(reg));
  const errs = app.consoleErrors().filter(e => !e.text.includes('[deepseek-account]'));
  check('no relevant console error', errs.length === 0, JSON.stringify(errs.slice(0, 2)));
  await app.screenshot('.scratch/accept23-final.png');
  printEvents(app.events, e => e.kind === 'net' && e.text.includes('chat-manager'));
  finish('accept23');
} finally {
  await app.close();
}
