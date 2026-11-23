// Regression probe: the sidebar's 添加工作区 button. It disappears when this
// plugin fills `sidebar.workspaces` without declaring the `workspace.picker`
// Factory hole — the picker package installs its three slot registrations as one
// transaction (see AGENTS.md). The probe asserts the button's own header slot.
// Usage: node .scratch/accept15-add-workspace.mjs <url> [label]
//   ACCEPT_ARM=plugin   → assert this plugin composed and ui-workspace did not
//   ACCEPT_ARM=builtin  → assert the inverse (the A/B control run)
import { check, finish, openApp } from './accept2-lib.mjs';

const URL = process.argv[2];
const LABEL = process.argv[3] ?? 'host';
const ARM = process.env.ACCEPT_ARM;
if (!URL) { console.error('usage: node accept15-add-workspace.mjs <url> [label]'); process.exit(2); }
if (ARM !== undefined && ARM !== 'plugin' && ARM !== 'builtin') {
  console.error('ACCEPT_ARM must be plugin or builtin');
  process.exit(2);
}
const PORT = Number(process.env.ACCEPT_CDP_PORT ?? 9381);

const app = await openApp({ url: URL, port: PORT });
try {
  await app.navigate();
  const booted = await app.waitForApp({ attempts: 90, intervalMs: 2000 });
  await new Promise(resolve => setTimeout(resolve, 2500));

  const out = await app.evaluate(`(() => {
    const graph = window.__DSH_BOOT__ || {};
    const ids = (graph.entries || []).map(entry => entry.id);
    const header = document.querySelector('[class$=_headerActions]');
    const describe = (el) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return {
        aria: el.getAttribute('aria-label'),
        keys: el.getAttribute('aria-keyshortcuts'),
        rect: [Math.round(r.x * 10) / 10, Math.round(r.y * 10) / 10, Math.round(r.width * 10) / 10, Math.round(r.height * 10) / 10],
        display: cs.display,
        visibility: cs.visibility,
        opacity: cs.opacity,
      };
    };
    const all = [...document.querySelectorAll('[aria-label="添加工作区"], [aria-label="Add workspace"]')];
    return {
      release: graph.release ? graph.release.version : null,
      graphRowCount: ids.length,
      pickerRow: ids.filter(id => id.includes('directory-picker')),
      workspaceRow: ids.some(id => id === '@deepseek-ai/dsh-client-ui-workspace'),
      chatManagerRow: ids.some(id => id === 'dsh-chat-manager'),
      headerFound: header !== null,
      headerActionLabels: header ? [...header.querySelectorAll('button')].map(el => el.getAttribute('aria-label')) : [],
      inHeader: header ? all.filter(el => header.contains(el)).map(describe) : [],
      outsideHeader: header ? all.filter(el => !header.contains(el)).length : all.length,
    };
  })()`);

  out.booted = booted;
  console.log(`=== ${LABEL}${ARM === undefined ? '' : ` (${ARM})`} ===`);
  console.log(JSON.stringify(out, null, 1));
  const errors = app.consoleErrors();
  console.log(`console errors (${errors.length}):`);
  for (const e of errors) console.log(`  [${e.kind}] ${e.text.slice(0, 300)}`);
  await app.screenshot(`.scratch/accept15-${LABEL}.png`);
  console.log(`screenshot .scratch/accept15-${LABEL}.png`);

  check(`${LABEL}: the app booted`, booted === true, 'waitForApp');
  check(`${LABEL}: the directory-picker surface is composed`, out.pickerRow.length > 0, out.pickerRow.join(', '));
  check(`${LABEL}: the workspace header rendered`, out.headerFound === true, JSON.stringify(out.headerActionLabels));
  if (ARM !== undefined) {
    const expected = ARM === 'plugin'
      ? { chatManagerRow: true, workspaceRow: false }
      : { chatManagerRow: false, workspaceRow: true };
    check(
      `${LABEL}: this run is the ${ARM} composition`,
      out.chatManagerRow === expected.chatManagerRow && out.workspaceRow === expected.workspaceRow,
      `chat-manager=${out.chatManagerRow} ui-workspace=${out.workspaceRow}`,
    );
  }
  check(
    `${LABEL}: the header carries exactly the view-options and add-workspace actions`,
    JSON.stringify(out.headerActionLabels) === JSON.stringify(['视图选项', '添加工作区']),
    JSON.stringify(out.headerActionLabels),
  );
  check(`${LABEL}: the 添加工作区 button sits in the header and nowhere else`,
    out.inHeader.length === 1 && out.outsideHeader === 0,
    `inHeader=${out.inHeader.length} outside=${out.outsideHeader}`);
  const button = out.inHeader[0];
  check(
    `${LABEL}: the button is a visible 28x28 icon button`,
    button !== undefined && button.rect[2] === 28 && button.rect[3] === 28
      && button.display !== 'none' && button.visibility === 'visible' && button.opacity === '1',
    JSON.stringify(button ?? null),
  );
  check(`${LABEL}: the button keeps its keyboard shortcut`, button?.keys !== null && button?.keys !== undefined && button.keys.length > 0, String(button?.keys));
  check(`${LABEL}: no console errors`, errors.length === 0, `${errors.length}`);
} finally {
  await app.close();
  process.exitCode = finish(LABEL);
}
