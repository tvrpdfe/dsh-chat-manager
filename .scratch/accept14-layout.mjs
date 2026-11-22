// Assertions for the sidebar fill-height fix: the chat pane's bottom lands on
// the sidebar scrollport's bottom at several window heights, the shell stops
// scrolling, the divider clamps both panes to usable heights, the seats stay
// still while idle, and a wheel over the chat pane never moves the workspace
// list while a wheel over the workspace pane still does.
// Usage: node .scratch/accept14-layout.mjs <url>
import { check, finish, openApp, sleep } from './accept2-lib.mjs'
import { DEFAULT_SECTION_MIN_HEIGHT, planSectionFillHeight } from '../lib/index.js'

const URL = process.argv[2]
if (!URL) { console.error('usage: node accept14-layout.mjs <url>'); process.exit(2) }
const PORT = Number(process.env.ACCEPT_CDP_PORT ?? 9388)
const HEIGHTS = [599, 900, 1400]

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
  const box = (element) => {
    const rect = element.getBoundingClientRect();
    return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right,
      width: rect.width, height: rect.height };
  };
  const sr = box(scrollport);
  const scroller = (pane) => {
    for (const el of pane.querySelectorAll('*')) {
      const style = getComputedStyle(el);
      if ((style.overflowY === 'auto' || style.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 1) return el;
    }
    return null;
  };
  // The seat exists whether or not it overflows; the chat seat is found by its
  // own class so the two seats can be compared edge to edge.
  const seat = (pane) => {
    for (const el of pane.querySelectorAll('*')) {
      const style = getComputedStyle(el);
      if (style.overflowY === 'auto' || style.overflowY === 'scroll') return el;
    }
    return null;
  };
  const chatListEl = document.querySelector('[class$=_chatList]');
  const workspaceSeat = seat(panes[0]);
  const ws = scroller(panes[0]);
  return {
    missing: false,
    scrollport: { ...sr, clientHeight: scrollport.clientHeight,
      scrollHeight: scrollport.scrollHeight, scrollTop: scrollport.scrollTop },
    chat: box(chat),
    chatList: chatListEl === null ? null : {
      ...box(chatListEl),
      overflowY: getComputedStyle(chatListEl).overflowY,
      clientHeight: chatListEl.clientHeight,
      scrollHeight: chatListEl.scrollHeight,
    },
    workspaceSeat: workspaceSeat === null ? null : box(workspaceSeat),
    root: { top: box(root).top, inlineHeight: root.style.height },
    divider: { ...box(divider), x: box(divider).left + box(divider).width / 2, y: box(divider).top + box(divider).height / 2 },
    split: box(split),
    panes: panes.map(box),
    workspaceScroller: ws === null ? null : { scrollTop: ws.scrollTop, max: ws.scrollHeight - ws.clientHeight },
    viewport: { width: window.innerWidth, height: window.innerHeight },
  };
})()`

/**
 * Park the workspace list somewhere recoverable and report where it landed.
 * A list with no scroll range cannot witness a hand-off, so the room comes back
 * with the position: the caller fails on too little `max` instead of passing on
 * a comparison between two numbers that cannot move. The list is parked at
 * `max / 2` (bounded by 40) so there is somewhere to go in both directions —
 * parking it at the bottom would make the positive control impossible and the
 * isolation check vacuous.
 */
const PIN_WORKSPACE_SCROLLER = `(() => {
  const pane = document.querySelectorAll('[class$=_pane]')[0];
  if (!pane) return null;
  let first = null;
  for (const el of pane.querySelectorAll('*')) {
    const style = getComputedStyle(el);
    if (style.overflowY !== 'auto' && style.overflowY !== 'scroll') continue;
    if (first === null) {
      first = { clientHeight: el.clientHeight, scrollHeight: el.scrollHeight, overflowY: style.overflowY,
        cls: el.getAttribute('class') };
    }
    if (el.scrollHeight > el.clientHeight + 1) {
      const max = el.scrollHeight - el.clientHeight;
      el.scrollTop = Math.min(40, Math.floor(max / 2));
      return { pinned: el.scrollTop, max, first };
    }
  }
  return { pinned: 0, max: 0, first };
})()`

const app = await openApp({ url: URL, port: PORT })
try {
  await app.navigate()
  const gotRows = await app.waitForApp({ attempts: 90, intervalMs: 2000 })
  await sleep(1200)
  check('the app rendered rows before layout checks', gotRows === true, `waitForApp=${gotRows}`)

  for (const height of HEIGHTS) {
    await app.call('Emulation.setDeviceMetricsOverride', {
      width: 1600, height, deviceScaleFactor: 1, mobile: false,
    })
    await sleep(700)
    const out = await app.evaluate(MEASURE)
    if (out.missing) {
      check(`[h=${height}] the split, divider, chat pane and section root are all rendered`, false, JSON.stringify(out))
      continue
    }
    const tag = `[h=${height}]`
    const bottomGap = Math.abs(out.chat.bottom - out.scrollport.bottom)
    check(`${tag} the chat pane bottom meets the scrollport bottom`, bottomGap <= 1,
      `chat.bottom=${out.chat.bottom.toFixed(1)} scrollport.bottom=${out.scrollport.bottom.toFixed(1)} gap=${bottomGap.toFixed(1)}`)
    check(`${tag} the shell viewport does not scroll`,
      out.scrollport.scrollHeight <= out.scrollport.clientHeight + 1,
      `scrollHeight=${out.scrollport.scrollHeight} clientHeight=${out.scrollport.clientHeight}`)
    check(`${tag} the divider is 8px and both panes exceed 80px`,
      Math.round(out.divider.height) === 8 && out.panes.every(p => p.height > 80),
      `divider=${out.divider.height} panes=${out.panes.map(p => Math.round(p.height)).join('/')}`)
    // The expected height comes from the artifact's own plan, so a change to the
    // floor or the rounding moves the assertion with the code.
    const expected = planSectionFillHeight({
      scrollportHeight: out.scrollport.clientHeight,
      topInContent: out.root.top - out.scrollport.top + out.scrollport.scrollTop,
      minHeight: DEFAULT_SECTION_MIN_HEIGHT,
    })
    check(`${tag} the root carries the measured inline height`,
      /^\d+px$/.test(out.root.inlineHeight) && Math.abs(Number.parseInt(out.root.inlineHeight, 10) - expected) <= 1,
      `inline=${out.root.inlineHeight || '(none)'} expected=${expected}`)
    // Both seats are inside `.root`'s padded content box, so the chat column has
    // to line up with the workspace column it sits beside — the geometry rewrite
    // that swapped the shell's variables for the fork's aliases has to prove it
    // did not move a single edge.
    check(`${tag} the chat seat and the workspace seat share both horizontal edges`,
      out.chatList !== null && out.workspaceSeat !== null
        && Math.abs(out.chatList.left - out.workspaceSeat.left) <= 1
        && Math.abs(out.chatList.right - out.workspaceSeat.right) <= 1,
      out.chatList === null || out.workspaceSeat === null ? 'seat missing'
        : `chat=[${out.chatList.left.toFixed(1)},${out.chatList.right.toFixed(1)}]`
          + ` workspace=[${out.workspaceSeat.left.toFixed(1)},${out.workspaceSeat.right.toFixed(1)}]`)
  }

  // ---- idle stability: measuring must not feed its own result ----
  await app.call('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false })
  await sleep(700)
  const idleBefore = await app.evaluate(MEASURE)
  await sleep(2000)
  const idleAfter = await app.evaluate(MEASURE)
  if (idleBefore.missing || idleAfter.missing) {
    check('[idle] layout available for the stability check', false, 'layout missing')
  } else {
    const same = idleBefore.root.inlineHeight === idleAfter.root.inlineHeight
      && Math.abs(idleBefore.chat.height - idleAfter.chat.height) < 0.5
      && idleBefore.scrollport.scrollHeight === idleAfter.scrollport.scrollHeight
    check('[idle] two idle seconds change no section size (no ResizeObserver self-feed)', same,
      `inline ${idleBefore.root.inlineHeight} -> ${idleAfter.root.inlineHeight},`
      + ` chat ${idleBefore.chat.height.toFixed(1)} -> ${idleAfter.chat.height.toFixed(1)},`
      + ` scrollHeight ${idleBefore.scrollport.scrollHeight} -> ${idleAfter.scrollport.scrollHeight}`)
  }

  // ---- divider drag clamps at both extremes ----
  /**
   * Drag the divider to one extreme (or the middle) from wherever it is now.
   * Re-reads the handle every time: after a drag the old press point sits in a
   * pane, and pressing there would silently prove nothing.
   */
  const dragDividerTo = async (where) => {
    const current = await app.evaluate(MEASURE)
    if (current.missing) return null
    let targetY
    if (where === 'top') targetY = current.split.top + 1
    else if (where === 'bottom') targetY = current.split.top + current.split.height - 2
    else targetY = current.split.top + current.split.height / 2
    await app.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: current.divider.x, y: current.divider.y, button: 'none', buttons: 0 })
    await app.call('Input.dispatchMouseEvent', { type: 'mousePressed', x: current.divider.x, y: current.divider.y, button: 'left', buttons: 1, clickCount: 1 })
    await sleep(50)
    await app.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: current.divider.x, y: targetY, button: 'left', buttons: 1 })
    await sleep(80)
    await app.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: current.divider.x, y: targetY, button: 'left', buttons: 0, clickCount: 1 })
    await sleep(250)
    return targetY
  }
  const beforeDrag = await app.evaluate(MEASURE)
  check('[drag] the divider is available', beforeDrag.missing === false, JSON.stringify(beforeDrag).slice(0, 160))
  if (!beforeDrag.missing) {
    for (const label of ['top', 'bottom']) {
      if (await dragDividerTo(label) === null) {
        check(`[drag-${label}] layout available for the drag`, false, 'layout missing')
        continue
      }
      const after = await app.evaluate(MEASURE)
      check(`[drag-${label}] both panes stay usable`, after.missing === false && after.panes.every(p => p.height >= 79),
        after.missing ? 'layout missing' : `panes=${after.panes.map(p => Math.round(p.height)).join('/')}`)
      // "Smart" is not enough: the clamped side has to sit at the floor — 80px
      // of content plus the 8px divider reservation, with flex-shrink and
      // subpixel rounding giving back a few pixels on either side.
      const [workspacePane, chatPane] = after.missing ? [null, null] : after.panes
      const clamped = label === 'top' ? workspacePane : chatPane
      const roomy = label === 'top' ? chatPane : workspacePane
      check(`[drag-${label}] the clamp put the ${label === 'top' ? 'workspace' : 'chat'} pane at its 80px floor`,
        after.missing === false && clamped.height >= 79 && clamped.height <= 96 && roomy.height > clamped.height + 40,
        after.missing ? 'layout missing' : `panes=${after.panes.map(p => Math.round(p.height)).join('/')}`)
      check(`[drag-${label}] the chat pane stays inside the scrollport`,
        after.missing === false
          && after.chat.bottom <= after.scrollport.bottom + 1
          && after.chat.top >= after.split.top - 1,
        after.missing ? 'layout missing' : `chat=[${after.chat.top.toFixed(1)}, ${after.chat.bottom.toFixed(1)}] scrollport.bottom=${after.scrollport.bottom.toFixed(1)}`)
    }
  }

  // ---- wheel isolation ----
  // What must hold: a wheel over the chat pane never reaches the shell's scroll
  // viewport, because the shell's hand-off (`scroll-handoff.ts`) listens there in
  // the bubble phase and re-routes the delta to the workspace list. Counting the
  // events that arrive is independent of whether the lists happen to have scroll
  // room — and the workspace list's row count (hence its room) moves with host
  // state, so a scroll-position assertion alone is either vacuous or flaky.
  //
  // The shell listener is attached at the bubble phase, exactly like the
  // platform's own, so an event stopped at `.chatSection` never arrives. The
  // workspace-pane gesture is the positive control: it must arrive.
  const ARM = `(() => {
    const scrollport = document.querySelector('[data-sidebar-scrollport]');
    if (!scrollport) return false;
    window.__accept14ShellWheels = 0;
    scrollport.addEventListener('wheel', () => { window.__accept14ShellWheels += 1; }, { passive: true });
    return true;
  })()`
  const TAKE = `(() => { const seen = window.__accept14ShellWheels; window.__accept14ShellWheels = 0; return seen; })()`
  await dragDividerTo('top')
  const wheelBase = await app.evaluate(MEASURE)
  const armed = await app.evaluate(ARM)
  if (wheelBase.missing || armed !== true) {
    check('[wheel] layout and the shell wheel counter are available',
      false, `missing=${wheelBase.missing} armed=${armed}`)
  } else {
    // The chat pane's own centre, not a hardcoded x: at 1600px wide the sidebar
    // is ~280px, so a fixed 800px would land in the conversation pane and prove
    // nothing. Same for the workspace pane.
    const chatX = (wheelBase.chat.left + wheelBase.chat.right) / 2
    const chatY = (wheelBase.chat.top + wheelBase.chat.bottom) / 2
    const workspaceX = (wheelBase.panes[0].left + wheelBase.panes[0].right) / 2
    const workspaceY = (wheelBase.panes[0].top + wheelBase.panes[0].bottom) / 2
    await app.evaluate(TAKE)
    await app.call('Input.dispatchMouseEvent', {
      type: 'mouseWheel', x: chatX, y: chatY, deltaX: 0, deltaY: 160,
    })
    await sleep(350)
    const reachedShell = await app.evaluate(TAKE)
    check('[wheel] a wheel over the chat pane never reaches the shell viewport',
      reachedShell === 0,
      `chatAt=(${chatX.toFixed(0)},${chatY.toFixed(0)}) shellWheels=${reachedShell}`)
    // Positive control: the same gesture over the workspace pane must reach the
    // shell, so the assertion above cannot pass by wheels dying everywhere.
    await app.call('Input.dispatchMouseEvent', {
      type: 'mouseWheel', x: workspaceX, y: workspaceY, deltaX: 0, deltaY: 160,
    })
    await sleep(350)
    const workspaceReached = await app.evaluate(TAKE)
    check('[wheel] a wheel over the workspace pane still reaches the shell',
      workspaceReached >= 1,
      `workspaceAt=(${workspaceX.toFixed(0)},${workspaceY.toFixed(0)}) shellWheels=${workspaceReached}`)
    // Secondary, only when the list really has room: the workspace list must not
    // move on the chat-pane wheel, and must move on its own.
    const parked = await app.evaluate(PIN_WORKSPACE_SCROLLER)
    if (parked !== null && parked.max >= 20) {
      const parkedY = (wheelBase.panes[0].top + wheelBase.panes[0].bottom) / 2
      await app.call('Input.dispatchMouseEvent', {
        type: 'mouseWheel', x: chatX, y: chatY, deltaX: 0, deltaY: 160,
      })
      await sleep(300)
      const afterChatWheel = await app.evaluate(MEASURE)
      check('[wheel] a wheel over the chat pane leaves the workspace list where it was',
        (afterChatWheel.workspaceScroller?.scrollTop ?? null) === parked.pinned,
        `pinned=${parked.pinned} after=${afterChatWheel.workspaceScroller?.scrollTop}`)
      const beforeOwn = await app.evaluate(PIN_WORKSPACE_SCROLLER)
      await app.call('Input.dispatchMouseEvent', {
        type: 'mouseWheel', x: workspaceX, y: parkedY, deltaX: 0, deltaY: 160,
      })
      await sleep(300)
      const afterOwnWheel = await app.evaluate(MEASURE)
      check('[wheel] a wheel over the workspace pane moves its own list',
        (afterOwnWheel.workspaceScroller?.scrollTop ?? null) !== (beforeOwn?.pinned ?? 0),
        `before=${beforeOwn?.pinned} after=${afterOwnWheel.workspaceScroller?.scrollTop}`)
    } else {
      console.log(`NOTE  the workspace list has ${parked?.max ?? 'unknown'}px of scroll room;`
        + ' the scroll-position pair is not asserted (the event-level pair above is)')
    }
  }

  // ---- degenerate window: the shell takes the gesture back ----
  // When the remaining space is under the 160px floor the section overflows the
  // scrollport on purpose, the container query hides the chat seat, and the
  // plugin's wheel handler returns early so the shell can still scroll. That is
  // the one branch of the hand-off a full-height layout never exercises — and
  // the branch where getting it wrong strands the user with nothing to scroll.
  await app.call('Emulation.setDeviceMetricsOverride', { width: 1600, height: 400, deviceScaleFactor: 1, mobile: false })
  await sleep(700)
  const short = await app.evaluate(MEASURE)
  if (short.missing) {
    check('[short] layout available for the degenerate-window branch', false, 'layout missing')
  } else {
    check('[short] the section is clamped to its floor',
      short.root.inlineHeight === `${DEFAULT_SECTION_MIN_HEIGHT}px`, `inline=${short.root.inlineHeight}`)
    check('[short] the shell viewport really scrolls (the fixture)',
      short.scrollport.scrollHeight > short.scrollport.clientHeight + 1,
      `scrollHeight=${short.scrollport.scrollHeight} clientHeight=${short.scrollport.clientHeight}`)
    check('[short] the container query hid the chat seat', short.chatList?.overflowY === 'hidden',
      `overflowY=${short.chatList?.overflowY ?? '(no chat list)'}`)
    const armedShort = await app.evaluate(ARM)
    await app.evaluate(TAKE)
    const chatX = (short.chat.left + short.chat.right) / 2
    // The chat pane can extend past the bottom of a 400px window; aim at the
    // visible part or the event would be dispatched outside the viewport.
    const chatY = Math.min(short.chat.top + (short.chat.bottom - short.chat.top) / 2, short.viewport.height - 4)
    await app.call('Input.dispatchMouseEvent', { type: 'mouseWheel', x: chatX, y: chatY, deltaX: 0, deltaY: 160 })
    await sleep(350)
    const reached = await app.evaluate(TAKE)
    check('[short] a wheel over the chat pane is handed back to the shell',
      armedShort === true && reached >= 1,
      `chatAt=(${chatX.toFixed(0)},${chatY.toFixed(0)}) shellWheels=${reached}`)
  }

  finish('accept14-layout')
} finally {
  await app.close()
}
