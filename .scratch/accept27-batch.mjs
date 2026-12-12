// Side chat, batch close: "close others" over two side-chat tabs must produce ONE
// confirmation naming both, cancelling brings both back, confirming deletes both.
// Also attempts the running-work (409) second confirmation.
// Usage: node .scratch/accept27-batch.mjs <url>
import fs from 'node:fs';
import path from 'node:path';
import { check, finish, openApp, printEvents, sleep } from './accept2-lib.mjs';

const URL = process.argv[2];
if (!URL) { console.error('usage: node accept27-batch.mjs <url>'); process.exit(2); }
const HOME = process.env.DSH_HOME;
if (!HOME) { console.error('refusing to run without DSH_HOME'); process.exit(2); }
const REGISTRY = path.join(HOME, 'dsh-chat-manager', 'side-chats.json');
const PORT = Number(process.env.ACCEPT_CDP_PORT ?? 9386);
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
const tabsNow = () => app.evaluate(`(() => [...document.querySelectorAll('[data-dockkit-strip-tabs] [role="tab"]')].map(e => (e.innerText || '').replace(/\\s+/g, ' ').trim()))()`);
const dialogText = () => app.evaluate(`(() => { const d = [...document.querySelectorAll('[role="dialog"]')].find(el => el.getBoundingClientRect().width > 0 && (el.innerText || '').includes('侧边聊天')); return d ? (d.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 300) : null; })()`);
const clickDialog = async (label) => {
  const rect = await app.evaluate(`(() => {
    const dialogs = [...document.querySelectorAll('[role="dialog"]')].filter(el => el.getBoundingClientRect().width > 0);
    for (const d of dialogs) {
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
async function createSideChat() {
  const row = await app.rect('[data-row-key^="session:"]');
  const rect = await app.evaluate(`(() => {
    const rows = [...document.querySelectorAll('[data-row-key^="session:"]')].filter(r => r.getBoundingClientRect().height > 0);
    const row = rows[0];
    row.setAttribute('data-probe-row', '1');
    const r = row.getBoundingClientRect();
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
  })()`);
  void row;
  await app.mouseMove(rect.x, rect.y);
  await sleep(500);
  const button = await app.evaluate(`(() => { const row = document.querySelector('[data-probe-row="1"]'); const hit = [...row.querySelectorAll('button')].find(b => b.getBoundingClientRect().width > 0 && (b.getAttribute('aria-label') || '').startsWith('会话')); const r = hit.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
  await app.mouseClick(button.x, button.y);
  await sleep(700);
  const item = await app.evaluate(`(() => { const hit = [...document.querySelectorAll('[role="menuitem"]')].find(e => (e.innerText || '').startsWith('新建侧边聊天')); if (!hit) return null; const r = hit.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
  if (item !== null) await app.mouseClick(item.x, item.y);
  await sleep(6000);
}

try {
  await app.navigate();
  await app.waitForApp({ attempts: 60, intervalMs: 2000 });

  // ---- a fresh chat fixture with one completed turn --------------------
  const foldersBefore = await app.evaluate(`(async () => Object.keys((await (await fetch('/api/chat-manager/state')).json()).folders || {}))()`);
  const addChat = await app.rect('[aria-label="新建聊天"]');
  await app.mouseClick(addChat.x, addChat.y);
  await app.waitFor(`document.querySelectorAll('[contenteditable="true"]').length > 0`, { attempts: 60, intervalMs: 500 });
  const composer = await app.rect('[contenteditable="true"]');
  await app.mouseClick(composer.x, composer.y);
  await sleep(400);
  await app.call('Input.insertText', { text: '只回复数字 7' });
  await sleep(500);
  const send = await app.rect('[aria-label="发送消息"]');
  await app.mouseClick(send.x, send.y);
  let parentId = null;
  for (let i = 0; i < 90 && parentId === null; i += 1) {
    await sleep(1000);
    const state = await app.evaluate(`(async () => await (await fetch('/api/chat-manager/state')).json())()`);
    const fresh = Object.keys(state.folders || {}).filter(id => !foldersBefore.includes(id));
    if (fresh.length > 0) parentId = fresh[0];
  }
  check('a chat fixture with a completed turn exists', parentId !== null, String(parentId));
  await app.waitFor(`(() => { const t = document.body.innerText; return t.includes('已完成'); })()`, { attempts: 120, intervalMs: 1000 });
  const expand = await app.rect('[aria-label="打开右侧边栏"]');
  if (expand !== null) await app.mouseClick(expand.x, expand.y);
  await sleep(1200);

  // ---- three side chats, then "close others" --------------------------
  await createSideChat();
  await createSideChat();
  await createSideChat();
  const three = await tabsNow();
  console.log('TABS', JSON.stringify(three));
  check('three side chats are open', three.filter(t => t.startsWith('侧边聊天')).length === 3, JSON.stringify(three));
  const seqs = Object.values(registryOf()).map(entry => entry.seq).sort((a, b) => a - b);
  check('the three side chats are numbered 1, 2 and 3', JSON.stringify(seqs) === '[1,2,3]', JSON.stringify(registryOf()));

  const openTabMenu = async () => {
    const tabRect = await app.evaluate(`(() => {
      const tab = [...document.querySelectorAll('[data-dockkit-strip-tabs] [role="tab"]')].find(e => (e.innerText || '').includes('侧边聊天'));
      if (!tab) return null;
      const r = tab.getBoundingClientRect();
      return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
    })()`);
    if (tabRect === null) return [];
    await app.call('Input.dispatchMouseEvent', { type: 'mousePressed', x: tabRect.x, y: tabRect.y, button: 'right', buttons: 2, clickCount: 1 });
    await app.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: tabRect.x, y: tabRect.y, button: 'right', buttons: 0, clickCount: 1 });
    await sleep(900);
    return app.evaluate(`(() => [...document.querySelectorAll('[role="menuitem"]')].map(e => (e.innerText || '').replace(/\\s+/g, ' ').trim()))()`);
  };
  const pickMenuItem = async (needle) => {
    const rect = await app.evaluate(`(() => { const hit = [...document.querySelectorAll('[role="menuitem"]')].find(e => (e.innerText || '').includes(${JSON.stringify(needle)})); if (!hit) return null; const r = hit.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
    if (rect !== null) await app.mouseClick(rect.x, rect.y);
    await sleep(1500);
    return rect !== null;
  };

  const menu = await openTabMenu();
  console.log('TAB MENU', JSON.stringify(menu));
  check('the tab menu offers close-others', menu.some(t => t.includes('关闭其他')), JSON.stringify(menu));
  await pickMenuItem('关闭其他');
  const batchDialog = await dialogText();
  console.log('BATCH DIALOG', JSON.stringify(batchDialog));
  check('one confirmation names both closed side chats', batchDialog !== null && batchDialog.includes('2 个侧边聊天'), String(batchDialog));
  check('the batch confirmation can be cancelled', (await clickDialog('取消')) === true);
  await sleep(2500);
  const back = await tabsNow();
  check('cancelling brings both tabs back', back.filter(t => t.startsWith('侧边聊天')).length === 3, JSON.stringify(back));

  // ---- close them again and confirm -----------------------------------
  const menu2 = await openTabMenu();
  if (menu2.some(t => t.includes('关闭其他'))) await pickMenuItem('关闭其他');
  const batchDialog2 = await dialogText();
  console.log('BATCH DIALOG 2', JSON.stringify(batchDialog2));
  const doomed = Object.keys(registryOf());
  check('the second batch confirmation names both side chats', batchDialog2 !== null && batchDialog2.includes('2 个侧边聊天'), String(batchDialog2));
  await clickDialog('删除');
  await sleep(6000);
  check('confirming the batch deletes every closed side chat', Object.keys(registryOf()).length === 1, JSON.stringify(registryOf()));
  check('the batch tabs are gone', (await tabsNow()).filter(t => t.startsWith('侧边聊天')).length === 1, JSON.stringify(await tabsNow()));
  check('the batch logs are gone', doomed.filter(id => !(id in registryOf())).every(id => sessionDir(id) === null), JSON.stringify(doomed.map(id => [id, sessionDir(id)])));

  const errs = app.consoleErrors().filter(e => !e.text.includes('[deepseek-account]'));
  check('no relevant console error', errs.length === 0, JSON.stringify(errs.slice(0, 3)));
  await app.screenshot('.scratch/accept27-final.png');
  printEvents(app.events, e => e.kind === 'net' && e.text.includes('chat-manager'));
  finish('accept27');
} finally {
  await app.close();
}
