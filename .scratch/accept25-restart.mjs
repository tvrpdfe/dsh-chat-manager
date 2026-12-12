// Side chat, two-phase acceptance over real Host restarts: the Sidebar layout is
// persisted by the platform, the Host registry decides visibility, a deleted
// side chat stops restoring, a missing log shows the "gone" page, and deleting
// the parent cascades.
//
// The probe owns the Host process (start/stop) and keeps ONE browser alive, so
// localStorage — where the right Sidebar persists its layout — survives the
// restarts. Usage: ACCEPT_SESSION_ID=<fixture> DSH_BIN=<dsh lib/bin.js> node .scratch/accept25-restart.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { check, finish, openApp, sleep } from './accept2-lib.mjs';

const PARENT = process.env.ACCEPT_SESSION_ID;
if (!PARENT) { console.error('set ACCEPT_SESSION_ID'); process.exit(2); }
const HOME = process.env.DSH_HOME;
if (!HOME) { console.error('refusing to run without DSH_HOME'); process.exit(2); }
const CHAT_ROOT = process.env.DSH_CHAT_MANAGER_ROOT;
if (!CHAT_ROOT) { console.error('refusing to run without DSH_CHAT_MANAGER_ROOT'); process.exit(2); }
const BIN = process.env.DSH_BIN;
if (!BIN || !fs.existsSync(BIN)) {
  console.error('set DSH_BIN to the dsh CLI entry (…/@deepseek-ai/dsh/lib/bin.js)');
  process.exit(2);
}
const REGISTRY = path.join(HOME, 'dsh-chat-manager', 'side-chats.json');
const PORT = 3201;
// The probe owns the Host process; the profile is whoever installed this plugin
// in the throwaway home (`shot` here, `cmtest` in the earlier runs).
const PROFILE = process.env.DSH_PROFILE ?? 'cmtest';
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

/** Start the Host on PORT and resolve with its tokenized URL. */
function startHost() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [BIN, '--profile', PROFILE, '--port', String(PORT), '--no-open'], {
      env: { ...process.env, DSH_HOME: HOME, DSH_CHAT_MANAGER_ROOT: CHAT_ROOT },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let settled = false;
    const timer = setTimeout(() => { if (!settled) reject(new Error('host did not print a URL')); }, 90000);
    const onData = (chunk) => {
      out += chunk.toString();
      const match = /dsh web: (\S+)/.exec(out);
      if (match && !settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ child, url: match[1], log: () => out });
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('exit', (code) => { if (!settled) { clearTimeout(timer); reject(new Error(`host exited ${code}: ${out.slice(-500)}`)); } });
  });
}

/** Stop a Host and wait for it to let go of its files. */
async function stopHost(host) {
  await new Promise((resolve) => {
    host.child.once('exit', resolve);
    host.child.kill();
    setTimeout(resolve, 5000);
  });
  await sleep(1200);
}

const app = await openApp({ url: 'about:blank', port: 9384, width: 1680, height: 1000 });
let host = null;
try {
  // ---- clean slate for this probe -------------------------------------
  const old = registryOf();
  for (const id of Object.keys(old)) {
    const dir = sessionDir(id);
    if (dir !== null) fs.rmSync(dir, { recursive: true, force: true });
  }
  if (fs.existsSync(REGISTRY)) fs.rmSync(REGISTRY, { force: true });
  host = await startHost();
  await app.navigate(host.url);
  await app.waitForApp({ attempts: 60, intervalMs: 2000 });

  const openParent = async () => {
    const row = await app.rect(`[data-row-key="session:${PARENT}"]`);
    if (row === null) return false;
    await app.mouseClick(row.x, row.y);
    await sleep(2500);
    return true;
  };
  const openMenuFor = async (selector) => {
    const rect = await app.rect(selector);
    await app.mouseMove(rect.x, rect.y);
    await sleep(500);
    const button = await app.evaluate(`(() => { const row = document.querySelector(${JSON.stringify(selector)}); const hit = [...row.querySelectorAll('button')].find(b => b.getBoundingClientRect().width > 0 && (b.getAttribute('aria-label') || '').startsWith('会话')); const r = hit.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
    await app.mouseClick(button.x, button.y);
    await sleep(700);
    return app.evaluate(`(() => { const hit = [...document.querySelectorAll('[role="menuitem"]')].find(e => (e.innerText || '').startsWith('新建侧边聊天')); if (!hit) return null; const r = hit.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), items: [...document.querySelectorAll('[role="menuitem"]')].map(e => (e.innerText || '').replace(/\\s+/g, ' ').trim()) }; })()`);
  };
  const tabsNow = () => app.evaluate(`(() => [...document.querySelectorAll('[data-dockkit-strip-tabs] [role="tab"]')].map(e => (e.innerText || '').replace(/\\s+/g, ' ').trim()))()`);

  // ---- phase A: two side chats ----------------------------------------
  check('the fixture session opens', await openParent());
  const expand = await app.rect('[aria-label="打开右侧边栏"]');
  if (expand !== null) await app.mouseClick(expand.x, expand.y);
  await sleep(1200);
  for (let round = 0; round < 2; round += 1) {
    const picked = await openMenuFor(`[data-row-key="session:${PARENT}"]`);
    if (picked === null) { check('the row menu offers 新建侧边聊天', false); break; }
    await app.mouseClick(picked.x, picked.y);
    await sleep(6000);
  }
  const tabsA = await tabsNow();
  check('phase A opened two side chats', tabsA.filter(t => t.startsWith('侧边聊天')).length === 2, JSON.stringify(tabsA));
  const regA = registryOf();
  const childA = Object.keys(regA).sort((a, b) => regA[a].seq - regA[b].seq);
  check('the registry numbers them 1 and 2', childA.length === 2 && regA[childA[0]].seq === 1 && regA[childA[1]].seq === 2, JSON.stringify(regA));
  await app.screenshot('.scratch/accept25-phaseA.png');

  // ---- restart the Host, reload the same browser ----------------------
  await stopHost(host);
  host = await startHost();
  await app.navigate(host.url);
  await app.waitForApp({ attempts: 60, intervalMs: 2000 });
  check('the fixture session opens after the restart', await openParent());
  await sleep(2000);
  const tabsB = await tabsNow();
  console.log('TABS AFTER RESTART', JSON.stringify(tabsB));
  check('both side-chat tabs are restored', tabsB.filter(t => t === '侧边聊天 1').length === 1 && tabsB.filter(t => t === '侧边聊天 2').length === 1, JSON.stringify(tabsB));
  const hiddenB = await app.evaluate(`(async () => {
    const state = await (await fetch('/api/chat-manager/state')).json();
    const ids = Object.keys(state.sideChats || {});
    const rows = [...document.querySelectorAll('[data-row-key]')].map(e => e.getAttribute('data-row-key'));
    return { ids, listed: ids.filter(id => rows.some(k => k.includes(id))) };
  })()`);
  check('the restored side chats are still hidden from the pane', hiddenB.ids.length === 2 && hiddenB.listed.length === 0, JSON.stringify(hiddenB));
  await app.screenshot('.scratch/accept25-phaseB.png');

  // ---- delete one side chat, restart, only the other comes back -------
  const closeOne = await app.evaluate(`(() => {
    const tab = [...document.querySelectorAll('[data-dockkit-strip-tabs] [role="tab"]')].find(e => (e.innerText || '').includes('侧边聊天 1'));
    if (!tab) return null;
    const button = tab.querySelector('[data-dockkit-tab-close]');
    button.setAttribute('data-probe-target', '1');
    const r = button.getBoundingClientRect();
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
  })()`);
  check('the restored tab can be closed', closeOne !== null);
  if (closeOne !== null) await app.mouseClick(closeOne.x, closeOne.y);
  await sleep(1200);
  const confirmDelete = await app.evaluate(`(() => { const d = [...document.querySelectorAll('[role="dialog"]')].find(el => el.getBoundingClientRect().width > 0 && (el.innerText || '').includes('删除侧边聊天')); if (!d) return null; const b = [...d.querySelectorAll('button')].find(x => (x.innerText || '').trim() === '删除'); const r = b.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
  if (confirmDelete !== null) await app.mouseClick(confirmDelete.x, confirmDelete.y);
  await sleep(4000);
  check('the deleted side chat left the registry', Object.keys(registryOf()).length === 1, JSON.stringify(registryOf()));
  const survivor = Object.keys(registryOf())[0];
  await stopHost(host);
  host = await startHost();
  await app.navigate(host.url);
  await app.waitForApp({ attempts: 60, intervalMs: 2000 });
  await openParent();
  await sleep(2000);
  const tabsC = await tabsNow();
  console.log('TABS AFTER SECOND RESTART', JSON.stringify(tabsC));
  check('only the surviving side chat comes back', tabsC.filter(t => t.startsWith('侧边聊天')).length === 1 && tabsC.some(t => t === '侧边聊天 2'), JSON.stringify(tabsC));

  // ---- a side chat whose log is gone shows the "gone" page ------------
  await stopHost(host);
  const survivorDir = survivor === undefined ? null : sessionDir(survivor);
  check('the surviving side chat still has a log before it is removed out of band', survivorDir !== null, String(survivorDir));
  if (survivorDir !== null) fs.rmSync(survivorDir, { recursive: true, force: true });
  host = await startHost();
  await app.navigate(host.url);
  await app.waitForApp({ attempts: 60, intervalMs: 2000 });
  await openParent();
  await sleep(3000);
  const gone = await app.evaluate(`(() => {
    const state = document.querySelector('[data-side-chat-state]');
    const close = [...document.querySelectorAll('[data-side-chat-state] button')].map(b => (b.innerText || '').trim());
    return { text: state ? (state.innerText || '').replace(/\\s+/g, ' ').trim() : null, close };
  })()`);
  console.log('GONE PAGE', JSON.stringify(gone));
  check('a side chat with no log says it is gone', gone.text !== null && gone.text.includes('该侧边聊天已不存在'), String(gone.text));
  check('the gone page offers a close action', Array.isArray(gone.close) && gone.close.some(t => t.includes('关闭')), JSON.stringify(gone.close));
  await app.screenshot('.scratch/accept25-gone.png');

  // ---- deleting the parent cascades ----------------------------------
  const cascade = await openMenuFor(`[data-row-key="session:${PARENT}"]`);
  const deleteAt = Array.isArray(cascade?.items) ? cascade.items.findIndex(t => t.startsWith('删除会话')) : -1;
  check('the row menu offers 删除会话', deleteAt > -1, JSON.stringify(cascade?.items));
  if (deleteAt > -1) {
    const target = await app.evaluate(`(() => { const hit = [...document.querySelectorAll('[role="menuitem"]')].find(e => (e.innerText || '').startsWith('删除会话')); const r = hit.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
    await app.mouseClick(target.x, target.y);
    await sleep(1200);
    const dialog = await app.evaluate(`(() => { const d = [...document.querySelectorAll('[role="dialog"]')].find(el => el.getBoundingClientRect().width > 0 && (el.innerText || '').includes('删除')); return d ? (d.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 300) : null; })()`);
    console.log('CASCADE DIALOG', JSON.stringify(dialog));
    check('the delete confirmation names the side chat it takes along', dialog !== null && dialog.includes('侧边聊天'), String(dialog));
    const confirm = await app.evaluate(`(() => { const d = [...document.querySelectorAll('[role="dialog"]')].find(el => el.getBoundingClientRect().width > 0 && (el.innerText || '').includes('删除')); const b = [...d.querySelectorAll('button')].find(x => (x.innerText || '').trim().startsWith('删除会话')); b.setAttribute('data-probe-target', '1'); const r = b.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
    await app.mouseClick(confirm.x, confirm.y);
    await sleep(5000);
    check('the parent and its side chats are gone from the registry', Object.keys(registryOf()).length === 0, JSON.stringify(registryOf()));
    check('the parent’s log is gone', sessionDir(PARENT) === null, String(sessionDir(PARENT)));
    const rowsAfter = await app.evaluate(`(() => [...document.querySelectorAll('[data-row-key]')].map(e => e.getAttribute('data-row-key')).filter(k => k.includes(${JSON.stringify(PARENT)})))()`);
    check('no row for the deleted parent remains', rowsAfter.length === 0, JSON.stringify(rowsAfter));
  }

  const errs = app.consoleErrors().filter(e => !e.text.includes('[deepseek-account]') && !/ERR_CONNECTION|Failed to load resource|WebSocket/i.test(e.text));
  check('no relevant console error across the restarts', errs.length === 0, JSON.stringify(errs.slice(0, 3)));
  finish('accept25');
} finally {
  try { if (host !== null) await stopHost(host); } catch { /* already gone */ }
  await app.close();
}
