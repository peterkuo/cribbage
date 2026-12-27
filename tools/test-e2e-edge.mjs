// Gate 6: Real Headless Microsoft Edge CDP Dual-Viewport, Button Liveness Audit & Dual-Tab P2P E2E
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, join } from 'node:path';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { isAllowedPreviewFile } from './preview.mjs';

const EDGE_PATHS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
];
const BROWSER = EDGE_PATHS.find(p => existsSync(p));
if (!BROWSER) throw new Error('No Chromium/Edge binary found for E2E.');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml'
};

function startStaticServer(rootDir) {
  const server = createServer(async (req, res) => {
    const p = new URL(req.url, 'http://127.0.0.1').pathname;
    const file = p === '/' ? 'index.html' : p.slice(1);
    if (isAllowedPreviewFile(file)) {
      try {
        const data = await readFile(join(rootDir, file));
        res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(data);
        return;
      } catch { /* fallthrough */ }
    }
    res.writeHead(404).end();
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r({ server, url: `http://127.0.0.1:${server.address().port}/` })));
}

class CDPClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.ready = new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true });
      this.ws.addEventListener('error', rej, { once: true });
    });
    this.ws.addEventListener('message', ev => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { res, rej } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message));
        else res(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error('Eval error: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result?.value;
  }
  close() { try { this.ws.close(); } catch { /* ignore */ } }
}

const wait = ms => new Promise(r => setTimeout(r, ms));
const rootDir = resolve('.');
const { server, url } = await startStaticServer(rootDir);
const userData = mkdtempSync(join(tmpdir(), 'crb-edge-'));
const debugPort = 9500 + Math.floor(Math.random() * 400);
const proc = spawn(BROWSER, [
  '--headless=new', '--disable-gpu', '--no-sandbox',
  `--remote-debugging-port=${debugPort}`,
  `--user-data-dir=${userData}`,
  'about:blank'
], { stdio: 'ignore' });

async function getJSON(u) {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(u); if (r.ok) return r.json(); } catch { /* retry */ }
    await wait(150);
  }
  throw new Error('CDP endpoint timeout: ' + u);
}

async function openTab(targetUrl) {
  const res = await fetch(`http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(targetUrl)}`, { method: 'PUT' });
  const info = await res.json();
  const c = new CDPClient(info.webSocketDebuggerUrl);
  await c.ready;
  await c.send('Runtime.enable');
  await c.send('Page.enable');
  await c.send('Browser.setDownloadBehavior', { behavior: 'deny' }).catch(() => {});
  await c.send('Page.setDownloadBehavior', { behavior: 'deny' }).catch(() => {});
  return { client: c, id: info.id };
}

try {
  await getJSON(`http://127.0.0.1:${debugPort}/json/version`);
  const errors = [];
  function watchErrors(client, label) {
    client.ws.addEventListener('message', ev => {
      const m = JSON.parse(ev.data);
      if (m.method === 'Runtime.exceptionThrown') {
        const d = m.params?.exceptionDetails;
        errors.push(`[${label}] exception: ${d?.exception?.description || d?.text}`);
      }
      if (m.method === 'Runtime.consoleAPICalled' && m.params?.type === 'error') {
        errors.push(`[${label}] console.error: ${JSON.stringify(m.params.args)}`);
      }
    });
  }

  // ---- 1. Desktop 1280x800 ----
  const desk = await openTab(url + '?lang=zh-TW');
  watchErrors(desk.client, 'desktop');
  await desk.client.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await wait(700);

  const layout = await desk.client.eval(`(() => {
    const t = document.querySelector('.pane-table').getBoundingClientRect();
    const tb = document.querySelector('.topbar').getBoundingClientRect();
    const f = document.querySelector('.table-felt');
    const c = document.querySelector('#playerHand .card-btn').getBoundingClientRect();
    return {
      overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      tableTop: Math.round(t.top),
      topbarTop: Math.round(tb.top),
      tableRight: Math.round(t.right),
      topbarLeft: Math.round(tb.left),
      feltScrollH: f.scrollHeight,
      feltClientH: f.clientHeight,
      cardW: Math.round(c.width)
    };
  })()`);
  assert.ok(layout.overflowX <= 0, `Desktop horizontal overflow: ${layout.overflowX}px`);
  assert.ok(layout.tableTop <= layout.topbarTop + 2, `Left table must align to top on desktop: ${JSON.stringify(layout)}`);
  assert.ok(layout.topbarLeft >= layout.tableRight - 2, `Topbar must sit inside right column on desktop: ${JSON.stringify(layout)}`);
  assert.ok(layout.feltScrollH <= layout.feltClientH + 2, `Desktop table-felt vertical overflow: ${JSON.stringify(layout)}`);
  assert.ok(layout.cardW >= 90, `Desktop hand cards must scale generously, got ${layout.cardW}px`);

  // Seat compass label parity (zh-TW)
  assert.equal(await desk.client.eval('document.getElementById("seat0Name").textContent'), '南家（你）');
  assert.equal(await desk.client.eval('document.getElementById("seat1Name").textContent'), '北家');
  assert.ok((await desk.client.eval('document.getElementById("scoreboardGrid").textContent')).includes('南家（你）'));

  // Card hit-test check via document.elementFromPoint
  const deskHit = await desk.client.eval(`(() => {
    const btns = [...document.querySelectorAll('#playerHand .card-btn')];
    return btns.every(b => {
      const r = b.getBoundingClientRect();
      const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height * 0.65);
      return el === b || b.contains(el);
    });
  })()`);
  assert.equal(deskHit, true, 'Desktop hand cards must pass elementFromPoint hit-test');

  const boardSvg = await desk.client.eval('document.querySelectorAll("#cribBoardWrap svg.crib-board-svg circle.cb-peg").length');
  assert.equal(boardSvg, 4, `Expected 4 pegs (2 front + 2 back) on SVG cribbage board, got ${boardSvg}`);
  const matrixCells = await desk.client.eval('document.querySelectorAll("#deckMatrix .dm-cell").length');
  assert.equal(matrixCells, 52, `Expected 52 cells (4x13) in card tracker, got ${matrixCells}`);
  const handCards = await desk.client.eval('document.querySelectorAll("#playerHand .card-btn").length');
  assert.equal(handCards, 6, `Expected 6 cards in discard phase, got ${handCards}`);

  // Verify R163 shell swatches + dark-mode tracker separation + #language in Help + Online Lobby inside Mode menu + resizer
  await desk.client.eval(`document.getElementById('help').click()`);
  await wait(120);
  const darkCheck = await desk.client.eval(`(() => {
    document.querySelector('#helpShellSwatches [data-swatch="pineDark"]').click();
    const cs = getComputedStyle(document.documentElement);
    const cellBg = getComputedStyle(document.querySelector('#deckMatrix .dm-cell.unknown')).backgroundColor;
    const cardBg = document.querySelector('#playerHand svg.pcard-svg rect')?.getAttribute('fill');
    return {
      shell: document.documentElement.dataset.shell,
      tone: document.documentElement.dataset.themeTone,
      bg: cs.getPropertyValue('--bg').trim(),
      suitRed: cs.getPropertyValue('--suit-red').trim(),
      cellBg,
      cardBg,
      langInHelp: !!document.querySelector('#helpDialog #language'),
      feltInHelp: !!document.querySelector('#helpDialog #feltSelect'),
      resizerOk: getComputedStyle(document.getElementById('sideResizer')).display !== 'none'
    };
  })()`);
  assert.equal(darkCheck.shell, 'pineDark');
  assert.equal(darkCheck.tone, 'dark');
  assert.equal(darkCheck.bg, '#17211d');
  assert.equal(darkCheck.suitRed, '#ff8c82');
  assert.notEqual(darkCheck.cellBg, 'rgb(253, 252, 248)');
  assert.equal(darkCheck.cardBg, '#fbfaf6');
  assert.equal(darkCheck.langInHelp, true);
  assert.equal(darkCheck.feltInHelp, true);
  assert.equal(darkCheck.resizerOk, true);
  await desk.client.eval(`document.querySelector('#helpShellSwatches [data-swatch="warm"]').click(); document.getElementById('helpDialog').close();`);
  const lobbyCheck = await desk.client.eval(`(() => {
    const homeP2P = [...document.querySelectorAll('.topbar button, .side-toolbar button')].some(b => /p2p|連線/i.test(b.textContent || ''));
    document.getElementById('modeBtn').click();
    const title = document.querySelector('#p2pPanel .p2p-lobby-title')?.textContent || '';
    document.querySelector('#modeSegRow [data-mode="p2p"]').click();
    const vis = !document.getElementById('p2pPanel').hidden;
    document.getElementById('modeDialog').close();
    return { homeP2P, title, vis };
  })()`);
  assert.equal(lobbyCheck.homeP2P, false);
  assert.ok(lobbyCheck.title.includes('連線大廳'));
  assert.equal(lobbyCheck.vis, true);

  // Button Liveness: clickable #evalStatusTag pill must be a real <button> that toggles eval off/on/off
  await desk.client.eval('document.getElementById("sideTabEval").click()');
  await wait(120);
  const pillTag = await desk.client.eval('document.getElementById("evalStatusTag").tagName');
  assert.equal(pillTag, 'BUTTON', '#evalStatusTag must be a real clickable <button>');
  assert.equal(await desk.client.eval('document.getElementById("evalStatusTag").getAttribute("aria-pressed")'), 'false');
  await desk.client.eval('document.getElementById("evalStatusTag").click()');
  await wait(150);
  assert.equal(await desk.client.eval('document.getElementById("evalStatusTag").getAttribute("aria-pressed")'), 'true');
  assert.equal(await desk.client.eval('document.getElementById("evalToggleBtn").getAttribute("aria-pressed")'), 'true');
  assert.equal(await desk.client.eval('document.querySelectorAll("#evalBody .eval-row").length'), 3, 'Eval pill must enable analysis');
  await desk.client.eval('document.getElementById("evalStatusTag").click()');
  await wait(120);
  assert.equal(await desk.client.eval('document.getElementById("evalStatusTag").getAttribute("aria-pressed")'), 'false');
  await desk.client.eval('document.getElementById("sideTabTracker").click()');

  // Button Liveness: click #evalToggleBtn -> must auto-switch right side tab to "eval" & aria-pressed=true
  await desk.client.eval('document.getElementById("evalToggleBtn").click()');
  await wait(200);
  assert.equal(await desk.client.eval('document.getElementById("evalToggleBtn").getAttribute("aria-pressed")'), 'true');
  assert.equal(await desk.client.eval('document.getElementById("paneSide").dataset.sideTab'), 'eval');
  const evalRows = await desk.client.eval('document.querySelectorAll("#evalBody .eval-row").length');
  assert.equal(evalRows, 3, 'Eval must list top 3 discard splits!');

  // Button Liveness: clickable #modeBadge opens modeDialog
  await desk.client.eval('document.getElementById("modeBadge").click()');
  await wait(120);
  assert.equal(await desk.client.eval('document.getElementById("modeDialog").open'), true, '#modeBadge must open modeDialog');
  await desk.client.eval('document.getElementById("modeDialog").close()');

  // Select 2 cards & discard -> transition to Pegging, verify record label + Undo restores Discard!
  await desk.client.eval('(() => { const c = document.querySelectorAll("#playerHand .card-btn"); c[0].click(); c[1].click(); document.getElementById("actionBtn").click(); })()');
  await wait(500);
  assert.equal(await desk.client.eval('document.getElementById("undoBtn").disabled'), false, 'Undo must be enabled after discarding');
  assert.ok((await desk.client.eval('document.getElementById("recordList").textContent')).includes('南家（你）'), 'Record must include South (You) compass label');
  await desk.client.eval('document.getElementById("undoBtn").click()');
  await wait(200);
  assert.equal(await desk.client.eval('document.querySelectorAll("#playerHand .card-btn").length'), 6, 'Undo must restore 6-card hand!');

  // Play through one full round to verify #roundResult × close button works cleanly
  await desk.client.eval('document.getElementById("evalToggleBtn").click()'); // turn off eval bar for cleaner height check
  await wait(100);
  await desk.client.eval('(() => { const c = document.querySelectorAll("#playerHand .card-btn"); c[0].click(); c[1].click(); document.getElementById("actionBtn").click(); })()');
  await wait(550);
  for (let step = 0; step < 30; step++) {
    const done = await desk.client.eval('!document.getElementById("roundResult").hidden');
    if (done) break;
    await desk.client.eval(`(() => {
      const go = document.getElementById('goBtn');
      const act = document.getElementById('actionBtn');
      if (go && !go.hidden && !go.disabled) { go.click(); return; }
      const legal = [...document.querySelectorAll('#playerHand .card-btn:not(:disabled):not(.illegal)')];
      if (legal.length) {
        legal[0].click();
        if (act && !act.hidden && !act.disabled) act.click();
        return;
      }
      if (act && !act.hidden && !act.disabled) act.click();
    })()`);
    await wait(220);
  }
  assert.equal(await desk.client.eval('!document.getElementById("roundResult").hidden'), true, 'Round overlay must appear after scoring Show');
  assert.equal(await desk.client.eval('document.getElementById("resultCloseBtn").offsetParent !== null'), true, '#resultCloseBtn must be visible');
  await desk.client.eval('document.getElementById("resultCloseBtn").click()');
  await wait(150);
  assert.equal(await desk.client.eval('document.getElementById("roundResult").hidden'), true, '#resultCloseBtn × must close overlay');
  assert.equal(await desk.client.eval('document.getElementById("actionBtn").disabled'), false, 'Result button must be enabled after closing overlay');

  // Button Liveness: Share QR <svg> visible check
  await desk.client.eval('document.getElementById("shareBtn").click()');
  await wait(200);
  const qrInfo = await desk.client.eval('(() => { const s = document.querySelector("#shareQrBox svg"); if (!s) return null; const r = s.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) }; })()');
  assert.ok(qrInfo && qrInfo.w > 100 && qrInfo.h > 100, `QR <svg> not rendered visibly: ${JSON.stringify(qrInfo)}`);
  await desk.client.eval('document.getElementById("shareDialog").close()');

  // Button Liveness: Record IO paste-to-restore
  await desk.client.eval('document.getElementById("sideTabRecord").click(); document.getElementById("ioBtn").click();');
  await wait(150);
  assert.equal(await desk.client.eval('document.getElementById("ioTextarea").value.startsWith("CRIBBAGE-RECORD v1")'), true);
  await desk.client.eval('document.getElementById("ioImportBtn").click()');
  await wait(200);
  assert.equal(await desk.client.eval('!document.getElementById("ioDialog").open'), true);

  // Puzzle #1 (hand-29) interactive counting verification
  await desk.client.eval('location.hash = "puzzle=hand-29";');
  await wait(350);
  await desk.client.eval('document.getElementById("mugInput").value = "29"; document.getElementById("mugClaimBtn").click();');
  await wait(200);
  assert.ok((await desk.client.eval('document.getElementById("showScoreBadge").textContent')).includes('29'), '29-hand puzzle must confirm 29 pts!');

  // Button Liveness: empty P2P room code toast (never silent!)
  await desk.client.eval('document.getElementById("modeBtn").click(); document.querySelector("#modeSegRow [data-mode=p2p]").click(); document.getElementById("joinRoomInput").value = ""; document.getElementById("joinRoomBtn").click();');
  await wait(150);
  assert.ok((await desk.client.eval('document.getElementById("appToast").textContent')).length > 0, 'Empty room code must show toast!');
  await desk.client.eval('document.getElementById("modeDialog").close()');

  // ---- 2. Mobile 390x844 4 lightweight tabs & selection persistence ----
  const mob = await openTab(url + '?lang=zh-TW');
  watchErrors(mob.client, 'mobile');
  await mob.client.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await wait(700);
  assert.ok((await mob.client.eval('document.documentElement.scrollWidth - document.documentElement.clientWidth')) <= 0, 'Mobile overflow!');
  const mobHit = await mob.client.eval(`(() => {
    const btns = [...document.querySelectorAll('#playerHand .card-btn')];
    return btns.every(b => {
      const r = b.getBoundingClientRect();
      const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height * 0.65);
      return el === b || b.contains(el);
    });
  })()`);
  assert.equal(mobHit, true, 'Mobile hand cards must pass elementFromPoint hit-test');
  await mob.client.eval('document.querySelector("#playerHand .card-btn").click()');
  await wait(120);
  const selBefore = await mob.client.eval('document.querySelector("#playerHand .card-btn.selected")?.dataset.card');
  assert.ok(selBefore != null, 'Card selection must work on mobile');
  for (const tab of ['tabTracker', 'tabRecord', 'tabEval', 'tabTable']) {
    await mob.client.eval(`document.getElementById("${tab}").click()`);
    await wait(100);
    const ov = await mob.client.eval('document.documentElement.scrollWidth - document.documentElement.clientWidth');
    assert.ok(ov <= 0, `Mobile overflow on ${tab}: ${ov}px`);
  }
  assert.equal(await mob.client.eval('document.querySelector("#playerHand .card-btn.selected")?.dataset.card'), selBefore, 'Selected card must survive mobile tab switches!');

  // ---- 3. Extreme locales: de longest text & ar RTL ----
  const deTab = await openTab(url + '?lang=de');
  watchErrors(deTab.client, 'de-desk');
  await deTab.client.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await wait(500);
  assert.ok((await deTab.client.eval('document.documentElement.scrollWidth - document.documentElement.clientWidth')) <= 0, 'German desktop overflow!');
  assert.equal(await deTab.client.eval('document.getElementById("seat0Name").textContent'), 'Süd (Du)');
  await deTab.client.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await wait(250);
  assert.ok((await deTab.client.eval('document.documentElement.scrollWidth - document.documentElement.clientWidth')) <= 0, 'German mobile overflow!');

  const arTab = await openTab(url + '?lang=ar');
  watchErrors(arTab.client, 'ar-rtl');
  await arTab.client.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await wait(500);
  assert.equal(await arTab.client.eval('document.documentElement.dir'), 'rtl');
  assert.ok((await arTab.client.eval('document.documentElement.scrollWidth - document.documentElement.clientWidth')) <= 0, 'Arabic RTL overflow!');

  // ---- 4. Dual-Tab Local P2P SRA Deal + Starter Flip ----
  const hostTab = await openTab(url + '?lang=en');
  const peerTab = await openTab(url + '?lang=en');
  watchErrors(hostTab.client, 'p2p-host');
  watchErrors(peerTab.client, 'p2p-peer');
  await wait(500);
  await hostTab.client.eval(`(() => {
    document.getElementById("modeBtn").click();
    document.querySelector("#modeSegRow [data-mode=p2p]").click();
    document.getElementById("p2pTransportSelect").value = "local";
    document.getElementById("createRoomBtn").click();
  })()`);
  await wait(500);
  const infoText = await hostTab.client.eval('document.getElementById("p2pRoomInfo").textContent');
  const mCode = infoText.match(/([A-Z2-9]{4})/);
  assert.ok(mCode, 'Host failed to create P2P room: ' + infoText);
  const code = mCode[1];
  const cryptoText = await hostTab.client.eval('document.getElementById("cryptoBadge").textContent');
  assert.ok(cryptoText.includes('SRA'), 'cryptoBadge must confirm SRA: ' + cryptoText);

  await peerTab.client.eval(`(() => {
    document.getElementById("modeBtn").click();
    document.querySelector("#modeSegRow [data-mode=p2p]").click();
    document.getElementById("p2pTransportSelect").value = "local";
    document.getElementById("joinRoomInput").value = "${code}";
    document.getElementById("joinRoomBtn").click();
  })()`);
  await wait(600);
  assert.equal(await hostTab.client.eval('document.getElementById("seat0Name").textContent'), 'South (You)');
  assert.equal(await peerTab.client.eval('document.getElementById("seat0Name").textContent'), 'North (You)');
  assert.equal(await peerTab.client.eval('document.getElementById("seat1Name").textContent'), 'South');
  assert.equal(await peerTab.client.eval('document.querySelectorAll("#playerHand .card-btn").length'), 6, 'Joined peer must receive 6 private cards');

  // ---- 5. Standalone offline.html via file:// ----
  const offUrl = pathToFileURL(join(rootDir, 'offline.html')).href;
  const offTab = await openTab(offUrl);
  watchErrors(offTab.client, 'offline');
  await wait(500);
  const offTitle = await offTab.client.eval('document.getElementById("appTitle").textContent');
  assert.ok(offTitle.includes('Cribbage') || offTitle.includes('克里比奇'));
  assert.equal(await offTab.client.eval('document.querySelectorAll("#deckMatrix .dm-cell").length'), 52);

  assert.deepEqual(errors, [], 'Browser errors detected:\n' + errors.join('\n'));
  console.log(`PASS Gate 6 Real Edge CDP E2E: Desktop 1280x800 full-height (0px, cardW=${layout.cardW}px, SVG 4 pegs, × close, eval pill toggle), Mobile 390x844 4-tabs (0px, hit-test, sel kept), DE/AR RTL (0px), QR SVG ${qrInfo.w}x${qrInfo.h}, CRIBBAGE-RECORD restore, 29-hand puzzle, Dual-tab SRA P2P (${code}, S/N You labels), offline.html file:// smoke, 0 errors`);
} catch (err) {
  console.error('FAIL Gate 6 E2E:', err.message);
  process.exitCode = 1;
} finally {
  try { server.closeAllConnections?.(); } catch { /* ignore */ }
  try { proc.kill('SIGKILL'); } catch { /* ignore */ }
  try { server.close(); } catch { /* ignore */ }
  try { rmSync(userData, { recursive: true, force: true }); } catch { /* ignore */ }
  process.exit(process.exitCode || 0);
}
