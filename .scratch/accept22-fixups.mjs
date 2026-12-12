// Side chat fix-up probe: quote chip markup, the popover inside a side chat, a
// real collapse measurement, and the workspace-area menu entry.
// Usage: ACCEPT_SESSION_ID=<fixture> node .scratch/accept22-fixups.mjs <url>
import { check, finish, openApp, printEvents, sleep } from './accept2-lib.mjs';

const URL = process.argv[2];
const PARENT = process.env.ACCEPT_SESSION_ID;
if (!URL || !PARENT) { console.error('usage: ACCEPT_SESSION_ID=... node accept22-fixups.mjs <url>'); process.exit(2); }
if (!process.env.DSH_HOME) { console.error('refusing to run without DSH_HOME'); process.exit(2); }
const PORT = Number(process.env.ACCEPT_CDP_PORT ?? 9381);

const app = await openApp({ url: URL, port: PORT, width: 1680, height: 1000 });

const surfaceButtons = () => app.evaluate(`(() => {
  const s = document.querySelector('[data-text-interaction-surface]');
  if (!s || s.getAttribute('aria-hidden') === 'true') return null;
  const rect = s.getBoundingClientRect();
  if (rect.width === 0) return null;
  return [...s.querySelectorAll('button')].map(b => b.getAttribute('aria-label') || (b.textContent || '').trim());
})()`);

try {
  await app.navigate();
  await app.waitForApp({ attempts: 60, intervalMs: 2000 });
  const row = await app.rect(`[data-row-key="session:${PARENT}"]`);
  if (row !== null) await app.mouseClick(row.x, row.y);
  await sleep(2500);

  // ---- the workspace-area entry ---------------------------------------
  const workspaceRow = await app.evaluate(`(() => {
    const chatTree = [...document.querySelectorAll('[role="tree"]')].find(t => (t.getAttribute('aria-label') || '') === '聊天');
    const rows = [...document.querySelectorAll('[data-row-key^="session:"]')];
    const outside = rows.filter(r => !chatTree || !chatTree.contains(r));
    if (outside.length === 0) return null;
    const hit = outside[0];
    hit.setAttribute('data-probe-row', '1');
    const r = hit.getBoundingClientRect();
    return { key: hit.getAttribute('data-row-key'), x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), visible: r.height > 0 };
  })()`);
  console.log('WORKSPACE ROW', JSON.stringify(workspaceRow));
  if (workspaceRow !== null && workspaceRow.visible) {
    await app.mouseMove(workspaceRow.x, workspaceRow.y);
    await sleep(600);
    const button = await app.evaluate(`(() => {
      const row = document.querySelector('[data-probe-row="1"]');
      const hit = [...row.querySelectorAll('button')].find(b => { const r = b.getBoundingClientRect(); return r.width > 0 && (b.getAttribute('aria-label') || '').startsWith('会话'); });
      if (!hit) return null;
      const r = hit.getBoundingClientRect();
      return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), label: hit.getAttribute('aria-label') };
    })()`);
    check('the workspace-area row exposes its menu', button !== null, JSON.stringify(button));
    if (button !== null) {
      await app.mouseClick(button.x, button.y);
      await sleep(800);
      const items = await app.evaluate(`(() => [...document.querySelectorAll('[role="menuitem"]')].map(e => (e.innerText || '').replace(/\\s+/g, ' ').trim()))()`);
      console.log('WORKSPACE MENU', JSON.stringify(items));
      const at = items.findIndex(t => t.startsWith('新建侧边聊天'));
      const forkAt = items.findIndex(t => t.startsWith('分叉会话'));
      const archiveAt = items.findIndex(t => t.startsWith('归档会话'));
      check('the workspace-area menu offers 新建侧边聊天 between 分叉会话 and 归档会话', at > -1 && forkAt > -1 && archiveAt > -1 && forkAt < at && at < archiveAt, JSON.stringify(items));
      await app.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
      await sleep(500);
    }
  } else {
    check('a workspace-area session row is visible', false, JSON.stringify(workspaceRow));
  }

  // ---- expand the Sidebar, add one side chat via the menu --------------
  const expand = await app.rect('[aria-label="打开右侧边栏"]');
  if (expand !== null) await app.mouseClick(expand.x, expand.y);
  await sleep(1200);
  const create = await app.evaluate(`(async () => {
    const row = document.querySelector('[data-row-key="session:${PARENT}"]');
    const r = row.getBoundingClientRect();
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
  })()`);
  await app.mouseMove(create.x, create.y);
  await sleep(500);
  const menuButton = await app.evaluate(`(() => {
    const row = document.querySelector('[data-row-key="session:${PARENT}"]');
    const hit = [...row.querySelectorAll('button')].find(b => { const r = b.getBoundingClientRect(); return r.width > 0 && (b.getAttribute('aria-label') || '').startsWith('会话'); });
    hit.setAttribute('data-probe-target', '1');
    const r = hit.getBoundingClientRect();
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
  })()`);
  await app.mouseClick(menuButton.x, menuButton.y);
  await sleep(700);
  const item = await app.evaluate(`(() => {
    const hit = [...document.querySelectorAll('[role="menuitem"]')].find(e => (e.innerText || '').startsWith('新建侧边聊天'));
    if (!hit) return null;
    hit.setAttribute('data-probe-target', '1');
    const r = hit.getBoundingClientRect();
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
  })()`);
  if (item !== null) await app.mouseClick(item.x, item.y);
  await sleep(6000);

  // ---- quote prefill: what the composer actually holds -----------------
  await app.evaluate(`(() => {
    const scope = document.querySelector('[data-conversation-scroll]') || document.body;
    const target = [...scope.querySelectorAll('[data-message-bubble], p')].find(e => (e.innerText || '').trim().length > 3);
    const range = document.createRange();
    range.selectNodeContents(target);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
    target.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
  })()`);
  await sleep(900);
  const action = await app.evaluate(`(() => {
    const hit = [...document.querySelectorAll('[data-text-interaction-surface] button')].find(b => (b.getAttribute('aria-label') || '').includes('侧边聊天中引用文本'));
    if (!hit) return null;
    hit.setAttribute('data-probe-target', '1');
    const r = hit.getBoundingClientRect();
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
  })()`);
  check('the quote action is on screen', action !== null);
  if (action !== null) await app.mouseClick(action.x, action.y);
  await sleep(6000);
  const composer = await app.evaluate(`(() => {
    const tab = document.querySelector('[data-side-chat-tab]');
    const editor = tab ? tab.querySelector('[data-lexical-editor], [contenteditable="true"]') : null;
    if (!editor) return null;
    const html = editor.innerHTML || '';
    return {
      text: (editor.innerText || '').trim().slice(0, 120),
      html: html.slice(0, 900),
      quoteish: [...editor.querySelectorAll('*')].filter(e => /quote/i.test((e.className && e.className.toString()) || '') || e.hasAttribute('data-quote')).length,
    };
  })()`);
  console.log('COMPOSER', JSON.stringify(composer, null, 1));
  check('the composer holds the selected text', composer !== null && (composer.text || '').includes('只回复数字'), String(composer && composer.text));
  check('the composer holds a quote chip, not plain text', composer !== null && (composer.quoteish > 0 || /quote/i.test((composer.html || ''))), String(composer && composer.html.slice(0, 200)));

  // ---- a real triple-click selection inside the side chat -------------
  const messageRect = await app.evaluate(`(() => {
    const tab = document.querySelector('[data-side-chat-tab]');
    if (!tab) return null;
    const target = [...tab.querySelectorAll('[data-message-bubble]')].find(e => (e.innerText || '').trim().length > 3);
    if (!target) return null;
    const r = target.getBoundingClientRect();
    return { x: Math.round(r.x + Math.min(40, r.width / 2)), y: Math.round(r.y + r.height / 2), text: (target.innerText || '').slice(0, 40) };
  })()`);
  console.log('INNER MESSAGE', JSON.stringify(messageRect));
  if (messageRect !== null) {
    await app.call('Input.dispatchMouseEvent', { type: 'mousePressed', x: messageRect.x, y: messageRect.y, button: 'left', buttons: 1, clickCount: 3 });
    await app.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: messageRect.x, y: messageRect.y, button: 'left', buttons: 0, clickCount: 3 });
    await sleep(1200);
  }
  const innerButtons = await surfaceButtons();
  console.log('SURFACE INSIDE', JSON.stringify(innerButtons));
  check('a selection inside a side chat offers only 引用文本', Array.isArray(innerButtons) && innerButtons.includes('引用文本') && !innerButtons.includes('侧边聊天中引用文本'), JSON.stringify(innerButtons));
  await app.evaluate(`(() => { window.getSelection().removeAllRanges(); document.dispatchEvent(new Event('selectionchange')); })()`);
  await sleep(400);

  // ---- collapsing keeps the panel's content but gives the space back ---
  const widthOf = () => app.evaluate(`(() => { const p = document.querySelector('[data-sidebar-right-panel]'); const col = document.querySelector('[data-rightbar-col]'); return { panel: p ? Math.round(p.getBoundingClientRect().width) : null, col: col ? Math.round(col.getBoundingClientRect().width) : null }; })()`);
  const before = await widthOf();
  const collapse = await app.rect('[aria-label="收起右侧边栏"]');
  check('the collapse control is on screen', collapse !== null);
  if (collapse !== null) await app.mouseClick(collapse.x, collapse.y);
  await sleep(1500);
  const after = await widthOf();
  const stripHidden = await app.evaluate(`(() => { const s = document.querySelector('[data-dockkit-strip]'); if (!s) return null; const r = s.getBoundingClientRect(); return { width: Math.round(r.width), visible: r.width > 0 && getComputedStyle(s).visibility !== 'hidden' }; })()`);
  console.log('COLLAPSE', JSON.stringify({ before, after, stripHidden }));
  check('collapsing gives the column’s width back', (after.col === null || before.col === null || after.col < before.col || stripHidden.visible === false), JSON.stringify({ before, after, stripHidden }));
  const expandAgain = await app.rect('[aria-label="打开右侧边栏"]');
  check('the expand control came back', expandAgain !== null);
  if (expandAgain !== null) await app.mouseClick(expandAgain.x, expandAgain.y);
  await sleep(1500);
  const tabs = await app.evaluate(`(() => [...document.querySelectorAll('[data-dockkit-strip-tabs] [role="tab"]')].map(e => (e.innerText || '').replace(/\\s+/g, ' ').trim()))()`);
  check('every tab is back after expanding', tabs.some(t => t.includes('侧边聊天')), JSON.stringify(tabs));

  const errs = app.consoleErrors().filter(e => !e.text.includes('[deepseek-account]'));
  console.log(`=== CONSOLE ERRORS (${errs.length}) ===`);
  for (const e of errs) console.log(`+${e.at}ms [${e.kind}] ${e.text.slice(0, 400)}`);
  check('no relevant console error', errs.length === 0, `${errs.length} event(s)`);
  await app.screenshot('.scratch/accept22-final.png');
  printEvents(app.events, e => e.kind === 'net' && e.text.includes('chat-manager'));
  finish('accept22');
} finally {
  await app.close();
}
