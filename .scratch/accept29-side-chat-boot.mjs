// Side-chat cold-boot probe: after a fresh Host + page boot the right Sidebar
// still offers the card, opening a side chat does not flash a session row in the
// chat area, and the number reuses a freed slot even when an old registry file
// still carries the retired `counters` map.
//
// Usage: ACCEPT_SESSION_ID=<fixture with a completed turn> DSH_HOME=<temp home> \
//        node .scratch/accept29-side-chat-boot.mjs <url>
import fs from 'node:fs';
import path from 'node:path';
import { check, finish, openApp, sleep } from './accept2-lib.mjs';

const URL = process.argv[2];
const PARENT = process.env.ACCEPT_SESSION_ID;
if (!URL || !PARENT) { console.error('usage: ACCEPT_SESSION_ID=... node accept29-side-chat-boot.mjs <url>'); process.exit(2); }
const HOME = process.env.DSH_HOME;
if (!HOME) { console.error('refusing to run without DSH_HOME'); process.exit(2); }
const REGISTRY = path.join(HOME, 'dsh-chat-manager', 'side-chats.json');
const registryFile = () => (fs.existsSync(REGISTRY) ? JSON.parse(fs.readFileSync(REGISTRY, 'utf8')) : null);
const PORT = Number(process.env.ACCEPT_CDP_PORT ?? 9390);
/** The chat root this Host was launched with, when the caller isolated one. */
const CHAT_ROOT = process.env.DSH_CHAT_MANAGER_ROOT ?? null;

/**
 * Every date folder's direct children, as paths relative to the chat root.
 * Opening a side chat must create no chat folder of its own, so the listing is
 * compared before and after creation.
 */
function chatListing() {
  if (CHAT_ROOT === null || !fs.existsSync(CHAT_ROOT)) return null;
  const out = [];
  for (const date of fs.readdirSync(CHAT_ROOT, { withFileTypes: true })) {
    if (!date.isDirectory()) {
      out.push(date.name);
      continue;
    }
    for (const entry of fs.readdirSync(path.join(CHAT_ROOT, date.name), { withFileTypes: true })) {
      out.push(`${date.name}/${entry.name}${entry.isDirectory() ? '/' : ''}`);
    }
  }
  return out.sort();
}

const app = await openApp({ url: URL, port: PORT, width: 1680, height: 1000 });
try {
  await app.navigate();
  const booted = await app.waitForApp({ attempts: 60, intervalMs: 2000 });
  check('the shell booted on a cold start', booted === true);
  check('no console error on boot', app.consoleErrors().length === 0, JSON.stringify(app.consoleErrors().slice(0, 2)));

  const row = await app.rect(`[data-row-key="session:${PARENT}"]`);
  check('the fixture session has a row', row !== null, JSON.stringify(row));
  if (row !== null) {
    await app.mouseClick(row.x, row.y);
    await sleep(2500);
    const chatArea = await app.evaluate(`(() => [...document.querySelectorAll('[role="tree"]')].some(t => (t.getAttribute('aria-label') || '') === '聊天'))()`);
    check('the chat area is drawn on a cold start', chatArea === true);

    const expand = await app.rect('[aria-label="打开右侧边栏"]');
    if (expand !== null) await app.mouseClick(expand.x, expand.y);
    await sleep(1500);
    const cardText = await app.evaluate(`(() => { const card = document.querySelector('[data-sidebar-right-guide-entry="side-chat"]'); return card ? (card.innerText || '').replace(/\\s+/g, ' ').trim() : null; })()`);
    check('the side-chat card is mounted after a cold start', cardText !== null && cardText.includes('侧边聊天'), String(cardText));

    // A leftover counters map is the fixture shape this probe was written for,
    // not a requirement: a clean home still exercises the cold-boot and
    // flash checks, and the number is 1 either way.
    const before = registryFile();
    const hadCounters = before !== null && before.counters !== undefined;
    const beforeSeq = hadCounters ? before.counters[PARENT] : undefined;
    console.log('REGISTRY BEFORE', JSON.stringify(before && Object.keys(before)));
    if (hadCounters) console.log('NOTE legacy counters present:', JSON.stringify(beforeSeq));

    await app.evaluate(`(() => {
      window.__dcmRowsBefore = new Set([...document.querySelectorAll('[data-row-key^="session:"]')].map(e => e.getAttribute('data-row-key')));
      window.__dcmFlash = [];
      const record = (el) => {
        if (!el || el.nodeType !== 1) return;
        const key = el.getAttribute && el.getAttribute('data-row-key');
        if (key && key.startsWith('session:') && !window.__dcmRowsBefore.has(key)) window.__dcmFlash.push(key);
        if (el.querySelectorAll) {
          for (const child of el.querySelectorAll('[data-row-key^="session:"]')) {
            const childKey = child.getAttribute('data-row-key');
            if (!window.__dcmRowsBefore.has(childKey)) window.__dcmFlash.push(childKey);
          }
        }
      };
      window.__dcmFlashObs = new MutationObserver((mutations) => {
        for (const mutation of mutations) for (const node of mutation.addedNodes) record(node);
      });
      window.__dcmFlashObs.observe(document.body, { subtree: true, childList: true });
    })()`);
    const listingBefore = chatListing();
    const card = await app.rect('[data-sidebar-right-guide-entry="side-chat"]');
    if (card !== null) await app.mouseClick(card.x, card.y);
    await sleep(6000);
    const listingAfter = chatListing();
    if (listingBefore !== null) {
      // A side chat inherits the parent's folder and must never mint one of its
      // own: the chat root's shape is the durable proof, not the UI's promise.
      check('creating a side chat adds no chat folder and no stray file', JSON.stringify(listingAfter) === JSON.stringify(listingBefore), `${JSON.stringify(listingBefore)} -> ${JSON.stringify(listingAfter)}`);
    }
    const flashRows = await app.evaluate(`(() => {
      if (window.__dcmFlashObs) window.__dcmFlashObs.disconnect();
      const rows = window.__dcmFlash || [];
      delete window.__dcmFlashObs;
      delete window.__dcmFlash;
      delete window.__dcmRowsBefore;
      return rows;
    })()`);
    console.log('FLASH ROWS', JSON.stringify(flashRows));
    check('no session row flashes while the side chat is created', flashRows.length === 0, JSON.stringify(flashRows));

    const strip = await app.evaluate(`(() => (document.querySelector('[data-dockkit-strip]')?.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 200))()`);
    console.log('STRIP', JSON.stringify(strip));
    check('the tab is numbered 1', strip.includes('侧边聊天 1'), `${strip}${hadCounters ? ` (old counter=${beforeSeq})` : ''}`);
    const after = registryFile();
    const entries = after === null ? {} : (after.sideChats || {});
    const ids = Object.keys(entries);
    check('the registration carries seq 1 and the fixture as parent', ids.length === 1 && entries[ids[0]].seq === 1 && entries[ids[0]].parentSessionId === PARENT, JSON.stringify(after));
    if (hadCounters) check('the next write dropped the retired counters map', after !== null && after.counters === undefined, JSON.stringify(after && Object.keys(after)));

    const errs = app.consoleErrors();
    check('no console error during the whole path', errs.length === 0, `${errs.length} event(s)`);
  }
  finish('accept29-side-chat-boot');
} finally {
  await app.close();
}
