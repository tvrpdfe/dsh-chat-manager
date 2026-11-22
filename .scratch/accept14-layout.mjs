// Assertions for the sidebar fill-height fix: the chat pane's bottom lands on
// the sidebar scrollport's bottom at several window heights, the shell stops
// scrolling, the divider clamps both panes to usable heights, and a wheel over
// the chat pane never moves the workspace list.
// Usage: node .scratch/accept14-layout.mjs <url>
import { check, finish, openApp, sleep } from './accept2-lib.mjs';

const URL = process.argv[2];
if (!URL) { console.error('usage: node accept14-layout.mjs <url>'); process.exit(2); }
const PORT = Number(process.env.ACCEPT_CDP_PORT ?? 9388);
const HEIGHTS = [599, 900, 1400];

const MEASURE = `(() => {
  const scrollport = document.querySelector('[data-sidebar-scrollport]');
  const split = document.querySelector('[class$=_split]');
  const root = split ? split.closest('[class$=_root]') : null;
  const chat = document.querySelector('[class$=_chatSection]');
  const divider = document.querySelector('[class$=_divider]');
  const panes = split ? [...split.querySelectorAll('[class$=_pane]')] : [];
  if (!scrollport || !split || !root || !chat || !divider || panes.length < 2) {
    return { missing: true, hasScrollport: scrollport !== null, hasSplit: split !== null, hasRoot: root !== null,
      hasChat: chat !== null, hasDivider: divider !== null, paneCount: panes.length };
  }
  const sr = scrollport.getBoundingClientRect();
  const cr = chat.getBoundingClientRect();
  const rr = root.getBoundingClientRect();
  const dr = divider.getBoundingClientRect();
  const topInContent = rr.top - sr.top + scrollport.scrollTop;
  const scroller = (pane) => {
    for (const el of pane.querySelectorAll('*')) {
      const style = getComputedStyle(el);
      if ((style.overflowY === 'auto' || style.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 1) return el;
    }
    return null;
  };
  const ws = scroller(panes[0]);
  return {
    missing: false,
    scrollport: { top: sr.top, bottom: sr.bottom, clientHeight: scrollport.clientHeight,
      scrollHeight: scrollport.scrollHeight, scrollTop: scrollport.scrollTop },
    chat: { top: cr.top, bottom: cr.bottom, height: cr.height },
    root: { top: rr.top, inlineHeight: root.style.height },
    expected: Math.max(160, Math.floor(scrollport.clientHeight - topInContent)),
    divider: { h: dr.height, top: dr.top, x: dr.left + dr.width / 2, y: dr.top + dr.height / 2 },
    split: { top: split.getBoundingClientRect().top, height: split.getBoundingClientRect().height },
    panes: panes.map(p => ({ top: p.getBoundingClientRect().top, bottom: p.getBoundingClientRect().bottom,
      height: p.getBoundingClientRect().height })),
    workspaceScroller: ws === null ? null : { scrollTop: ws.scrollTop, max: ws.scrollHeight - ws.clientHeight },
    viewport: { width: window.innerWidth, height: window.innerHeight },
  };
})()`;

const app = await openApp({ url: URL, port: PORT });
try {
  await app.navigate();
  const gotRows = await app.waitForApp({ attempts: 90, intervalMs: 2000 });
  await sleep(1200);
  check('the app rendered rows before layout checks', gotRows === true, `waitForApp=${gotRows}`);

  for (const height of HEIGHTS) {
    await app.call('Emulation.setDeviceMetricsOverride', {
      width: 1600, height, deviceScaleFactor: 1, mobile: false,
    });
    await sleep(700);
    const out = await app.evaluate(MEASURE);
    if (out.missing) {
      check(`[h=${height}] the split, divider, chat pane and section root are all rendered`, false, JSON.stringify(out));
      continue;
    }
    const tag = `[h=${height}]`;
    const bottomGap = Math.abs(out.chat.bottom - out.scrollport.bottom);
    check(`${tag} the chat pane bottom meets the scrollport bottom`, bottomGap <= 1,
      `chat.bottom=${out.chat.bottom.toFixed(1)} scrollport.bottom=${out.scrollport.bottom.toFixed(1)} gap=${bottomGap.toFixed(1)}`);
    check(`${tag} the shell viewport does not scroll`,
      out.scrollport.scrollHeight <= out.scrollport.clientHeight + 1,
      `scrollHeight=${out.scrollport.scrollHeight} clientHeight=${out.scrollport.clientHeight}`);
    check(`${tag} the divider is 8px and both panes exceed 80px`,
      Math.round(out.divider.h) === 8 && out.panes.every(p => p.height > 80),
      `divider=${out.divider.h} panes=${out.panes.map(p => Math.round(p.height)).join('/')}`);
    check(`${tag} the root carries the measured inline height`,
      /^\d+px$/.test(out.root.inlineHeight) && Math.abs(Number.parseInt(out.root.inlineHeight, 10) - out.expected) <= 1,
      `inline=${out.root.inlineHeight || '(none)'} expected=${out.expected}`);
  }

  // ---- divider drag clamps at both extremes ----
  await app.call('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
  await sleep(500);
  const beforeDrag = await app.evaluate(MEASURE);
  check('[drag] the divider is available', beforeDrag.missing === false, JSON.stringify(beforeDrag).slice(0, 160));
  if (!beforeDrag.missing) {
    const { x } = beforeDrag.divider;
    const splitTop = beforeDrag.split.top;
    const splitBottom = beforeDrag.split.top + beforeDrag.split.height;
    for (const [label, targetY] of [['top', splitTop + 1], ['bottom', splitBottom - 2]]) {
      await app.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y: beforeDrag.divider.y, button: 'none', buttons: 0 });
      await app.call('Input.dispatchMouseEvent', { type: 'mousePressed', x, y: beforeDrag.divider.y, button: 'left', buttons: 1, clickCount: 1 });
      await sleep(50);
      await app.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y: targetY, button: 'left', buttons: 1 });
      await sleep(80);
      await app.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y: targetY, button: 'left', buttons: 0, clickCount: 1 });
      await sleep(250);
      const after = await app.evaluate(MEASURE);
      check(`[drag-${label}] both panes stay usable`, after.missing === false && after.panes.every(p => p.height >= 79),
        after.missing ? 'layout missing' : `panes=${after.panes.map(p => Math.round(p.height)).join('/')}`);
      check(`[drag-${label}] the chat pane stays inside the scrollport`,
        after.missing === false
          && after.chat.bottom <= after.scrollport.bottom + 1
          && after.chat.top >= after.split.top - 1,
        after.missing ? 'layout missing' : `chat=[${after.chat.top.toFixed(1)}, ${after.chat.bottom.toFixed(1)}] scrollport.bottom=${after.scrollport.bottom.toFixed(1)}`);
    }
  }

  // ---- wheel isolation: a wheel over the chat pane never moves the workspace list ----
  const wheelBase = await app.evaluate(MEASURE);
  if (!wheelBase.missing) {
    const chatX = (wheelBase.chat.top + wheelBase.chat.bottom) / 2;
    // Pin the workspace scroller somewhere scrolled, when it has room, so the
    // assertion would catch a hand-off rather than a list that cannot move.
    const pinned = await app.evaluate(`(() => {
      const split = document.querySelector('[class$=_split]');
      const pane = document.querySelectorAll('[class$=_pane]')[0];
      if (!pane) return null;
      for (const el of pane.querySelectorAll('*')) {
        const style = getComputedStyle(el);
        if ((style.overflowY === 'auto' || style.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 1) {
          el.scrollTop = Math.min(40, el.scrollHeight - el.clientHeight);
          return el.scrollTop;
        }
      }
      return 0;
    })()`);
    await app.call('Input.dispatchMouseEvent', {
      type: 'mouseWheel', x: 800, y: chatX, deltaX: 0, deltaY: 160,
    });
    await sleep(350);
    const wheelAfter = await app.evaluate(MEASURE);
    const beforeTop = wheelAfter.missing ? null : wheelAfter.workspaceScroller?.scrollTop ?? 0;
    check('[wheel] a wheel over the chat pane leaves the workspace list where it was',
      wheelAfter.missing === false && beforeTop === pinned,
      wheelAfter.missing ? 'layout missing' : `pinned=${pinned} after=${beforeTop} workspaceListRoom=${wheelAfter.workspaceScroller?.max ?? 'n/a'}`);
  } else {
    check('[wheel] layout available for the isolation check', false, JSON.stringify(wheelBase).slice(0, 160));
  }

  finish('accept14-layout');
} finally {
  await app.close();
}