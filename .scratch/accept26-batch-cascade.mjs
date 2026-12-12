// Side chat, final lifecycle probe: closing a ghost tab, batch close ("close
// others") merging into one confirmation, and the parent-delete cascade.
// Usage: ACCEPT_SESSION_ID=<fixture> node .scratch/accept26-batch-cascade.mjs <url>
import fs from 'node:fs';
import path from 'node:path';
import { check, finish, openApp, printEvents, sleep } from './accept2-lib.mjs';

const URL = process.argv[2];
const PARENT = process.env.ACCEPT_SESSION_ID;
if (!URL || !PARENT) { console.error('usage: ACCEPT_SESSION_ID=... node accept26-batch-cascade.mjs <url>'); process.exit(2); }
const HOME = process.env.DSH_HOME;
if (!HOME) { console.error('refusing to run without DSH_HOME'); process.exit(2); }
const REGISTRY = path.join(HOME, 'dsh-chat-manager', 'side-chats.json');
const PORT = Number(process.env.ACCEPT_CDP_PORT ?? 9385);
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
const dialogText = () => app.evaluate(`(() => { const d = [...document.querySelectorAll('[role="dialog"]')].find(el => el.getBoundingClientRect().width > 0 && (el.innerText || '').includes('删除')); return d ? (d.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 300) : null; })()`);
const clickInDialog = async (label) => {
  const rect = await app.evaluate(`(() => {
    const d = [...document.querySelectorAll('[role="dialog"]')].find(el => el.getBoundingClientRect().width > 0 && (el.innerText || '').includes('删除'));
    if (!d) return null;
    const b = [...d.querySelectorAll('button')].find(x => (x.innerText || '').trim().startsWith(${JSON.stringify(label)}));
    if (!b) return null;
    const r = b.getBoundingClientRect();
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
  })()`);
  if (rect !== null) await app.mouseClick(rect.x, rect.y);
  return rect !== null;
};
const closeTab = async (title) => {
  const rect = await app.evaluate(`(() => {
    const tab = [...document.querySelectorAll('[data-dockkit-strip-tabs] [role="tab"]')].find(e => (e.innerText || '').includes(${JSON.stringify(title)}));
    if (!tab) return null;
    const b = tab.querySelector('[data-dockkit-tab-close]');
    if (!b) return null;
    const r = b.getBoundingClientRect();
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
  })()`);
  if (rect !== null) await app.mouseClick(rect.x, rect.y);
  await sleep(1200);
  return rect !== null;
};

try {
  await app.navigate();
  await app.waitForApp({ attempts: 60, intervalMs: 2000 });
  const row = await app.rect(`[data-row-key="session:${PARENT}"]`);
  if (row !== null) await app.mouseClick(row.x, row.y);
  await sleep(2500);
  const expand = await app.rect('[aria-label="打开右侧边栏"]');
  if (expand !== null) await app.mouseClick(expand.x, expand.y);
  await sleep(1500);

  // ---- close the restored ghost tab -----------------------------------
  const restored = await tabsNow();
  console.log('RESTORED TABS', JSON.stringify(restored));
  if (restored.some(t => t.startsWith('侧边聊天'))) {
    await closeTab('侧边聊天');
    const text = await dialogText();
    check('closing a side chat whose log is gone still asks', text !== null, String(text));
    if (text !== null) await clickInDialog('删除');
    await sleep(4000);
    check('the ghost side chat left the registry', Object.keys(registryOf()).length === 0, JSON.stringify(registryOf()));
    check('the ghost tab is gone', (await tabsNow()).some(t => t.startsWith('侧边聊天')) === false, JSON.stringify(await tabsNow()));
  }

  // ---- two fresh side chats, then batch close -------------------------
  for (let round = 0; round < 2; round += 1) {
    const rect = await app.rect(`[data-row-key="session:${PARENT}"]`);
    await app.mouseMove(rect.x, rect.y);
    await sleep(500);
    const button = await app.evaluate(`(() => { const row = document.querySelector('[data-row-key="session:${PARENT}"]'); const hit = [...row.querySelectorAll('button')].find(b => b.getBoundingClientRect().width > 0 && (b.getAttribute('aria-label') || '').startsWith('会话')); const r = hit.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
    await app.mouseClick(button.x, button.y);
    await sleep(700);
    const item = await app.evaluate(`(() => { const hit = [...document.querySelectorAll('[role="menuitem"]')].find(e => (e.innerText || '').startsWith('新建侧边聊天')); if (!hit) return null; const r = hit.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
    if (item !== null) await app.mouseClick(item.x, item.y);
    await sleep(6000);
  }
  const twoTabs = await tabsNow();
  console.log('TWO TABS', JSON.stringify(twoTabs));
  check('two side chats are open for the batch close', twoTabs.filter(t => t.startsWith('侧边聊天')).length === 2, JSON.stringify(twoTabs));

  // right-click the first side-chat tab for the kit's tab menu
  const tabRect = await app.evaluate(`(() => {
    const tab = [...document.querySelectorAll('[data-dockkit-strip-tabs] [role="tab"]')].find(e => (e.innerText || '').includes('侧边聊天'));
    if (!tab) return null;
    const r = tab.getBoundingClientRect();
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
  })()`);
  if (tabRect !== null) {
    await app.call('Input.dispatchMouseEvent', { type: 'mousePressed', x: tabRect.x, y: tabRect.y, button: 'right', buttons: 2, clickCount: 1 });
    await app.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: tabRect.x, y: tabRect.y, button: 'right', buttons: 0, clickCount: 1 });
    await sleep(900);
  }
  const tabMenu = await app.evaluate(`(() => [...document.querySelectorAll('[role="menuitem"]')].map(e => (e.innerText || '').replace(/\\s+/g, ' ').trim()))()`);
  console.log('TAB MENU', JSON.stringify(tabMenu));
  const closeOthers = Array.isArray(tabMenu) ? tabMenu.findIndex(t => t.includes('关闭其他') || t.includes('Close others')) : -1;
  if (closeOthers > -1) {
    const rect = await app.evaluate(`(() => { const hit = [...document.querySelectorAll('[role="menuitem"]')][${closeOthers}]; const r = hit.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
    await app.mouseClick(rect.x, rect.y);
    await sleep(1500);
    const text = await dialogText();
    console.log('BATCH DIALOG', JSON.stringify(text));
    check('closing several side-chat tabs merges into one confirmation', text !== null && text.includes('2 个侧边聊天'), String(text));
    check('the batch confirmation offers a cancel', (await clickInDialog('取消')) === true);
    await sleep(2500);
    const back = await tabsNow();
    check('cancelling the batch brings both tabs back', back.filter(t => t.startsWith('侧边聊天')).length === 2, JSON.stringify(back));
    // close them again (one by one) so the cascade test starts from one tab
    for (const title of back.filter(t => t.startsWith('侧边聊天'))) {
      await closeTab(title);
      const t = await dialogText();
      if (t !== null) await clickInDialog('删除');
      await sleep(3000);
    }
  } else {
    console.log('tab menu had no close-others item; batch close not exercised');
  }

  // ---- the cascade: delete the parent ---------------------------------
  const beforeCascade = Object.keys(registryOf());
  const rect = await app.rect(`[data-row-key="session:${PARENT}"]`);
  await app.mouseMove(rect.x, rect.y);
  await sleep(500);
  const button = await app.evaluate(`(() => { const row = document.querySelector('[data-row-key="session:${PARENT}"]'); const hit = [...row.querySelectorAll('button')].find(b => b.getBoundingClientRect().width > 0 && (b.getAttribute('aria-label') || '').startsWith('会话')); const r = hit.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
  await app.mouseClick(button.x, button.y);
  await sleep(700);
  const deleteItem = await app.evaluate(`(() => { const hit = [...document.querySelectorAll('[role="menuitem"]')].find(e => (e.innerText || '').startsWith('删除会话')); if (!hit) return null; const r = hit.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
  if (deleteItem !== null) await app.mouseClick(deleteItem.x, deleteItem.y);
  await sleep(1200);
  const text = await dialogText();
  console.log('CASCADE DIALOG', JSON.stringify(text));
  check('the delete confirmation states how many side chats go with the session', text !== null && text.includes('同时会删除该会话的'), String(text));
  const confirmed = await clickInDialog('删除');
  check('the cascade can be confirmed', confirmed === true);
  await sleep(5000);
  check('the registry is empty after the cascade', Object.keys(registryOf()).length === 0, JSON.stringify(registryOf()));
  check('the parent log is gone', sessionDir(PARENT) === null, String(sessionDir(PARENT)));
  const childrenGone = beforeCascade.every(id => sessionDir(id) === null);
  check('every side chat log is gone', childrenGone, JSON.stringify(beforeCascade.map(id => [id, sessionDir(id)])));
  const rowsAfter = await app.evaluate(`(() => [...document.querySelectorAll('[data-row-key]')].map(e => e.getAttribute('data-row-key')).filter(k => k.includes(${JSON.stringify(PARENT)})))()`);
  check('no row for the deleted parent remains', rowsAfter.length === 0, JSON.stringify(rowsAfter));
  check('no side-chat tab survives the cascade', (await tabsNow()).some(t => t.startsWith('侧边聊天')) === false, JSON.stringify(await tabsNow()));

  const errs = app.consoleErrors().filter(e => !e.text.includes('[deepseek-account]'));
  check('no relevant console error', errs.length === 0, JSON.stringify(errs.slice(0, 3)));
  await app.screenshot('.scratch/accept26-final.png');
  printEvents(app.events, e => e.kind === 'net' && e.text.includes('chat-manager'));
  finish('accept26');
} finally {
  await app.close();
}
