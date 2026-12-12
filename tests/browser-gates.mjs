// Tier-1 Playwright design-infrastructure gates:
//   1. Live dual-client WebSocket mirror (desktop + mobile) & server-restart epoch recovery
//   2. Stateful custom `.dg-stage` lifecycle (`mount`/`update`/`destroy`) + live `h.tokens()`
//   3. Keyboard Tab-walk, zero focus traps, and focus return
//   4. Stress/overflow matrix (long unbroken IDs, CJK, empty lens, 120 rows) + reduced motion
//   5. Structural density (`comfortable` vs `compact`) across dusk, day, bluehour
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {relayServer} from '../examples/relay/serve.mjs';

const {chromium} = createRequire(import.meta.url)('playwright');
const listen = (s, port = 0) => new Promise((ok, fail) => {
  s.once('error', fail);
  s.listen(port, '127.0.0.1', () => { s.off('error', fail); ok(s.address().port); });
});
const stop = s => new Promise(ok => { s.closeAllConnections(); s.close(ok); });

let s1 = relayServer(), s2 = null, browser;
const port = await listen(s1);
const origin = `http://127.0.0.1:${port}`;
const errors = [];

try {
  browser = await chromium.launch();
  const context = await browser.newContext();

  // ---- 1. Dual-client real-time WebSocket mirror (Desktop 1280 + Phone 390) + restart epoch ----
  const desktop = await context.newPage();
  const phone = await context.newPage();
  for (const p of [desktop, phone]) {
    p.setDefaultTimeout(4000);
    p.on('pageerror', e => errors.push(e.message));
  }
  await desktop.setViewportSize({width: 1280, height: 820});
  await phone.setViewportSize({width: 390, height: 844});
  await Promise.all([desktop.goto(origin + '/?transport=ws'), phone.goto(origin + '/?transport=ws')]);
  await Promise.all([
    desktop.locator('[data-cmd=inspect][data-value=RUN-184]').waitFor(),
    phone.locator('[data-cmd=inspect][data-value=RUN-184]').waitFor()
  ]);

  // Phone retries RUN-184 -> Desktop mirrors instantaneously over WS.
  await phone.locator('[data-cmd=inspect][data-value=RUN-184]').click();
  await phone.locator('[data-slot=gate] [data-cmd=invoke][data-value="run.retry"]').click();
  await desktop.waitForFunction(() => !document.querySelector('[data-cmd=inspect][data-value=RUN-184]'));
  await desktop.locator('.dg-controls-status [data-cmd=link][data-value=RUN-184]').waitFor();

  // Simulate local kernel restart on the same port (new epoch, revision resets to 1):
  // Desktop shows reconnecting, then auto-resyncs RUN-184 back into Inbox without reload!
  await stop(s1);
  s1 = null;
  await desktop.locator('.dg-controls-status').filter({hasText: 'Reconnecting'}).waitFor();
  s2 = relayServer();
  await listen(s2, port);
  await desktop.locator('[data-cmd=inspect][data-value=RUN-184]').waitFor({timeout: 5000});
  await phone.close();
  await desktop.close();

  // ---- 2. Stateful custom `.dg-stage` lifecycle + live `h.tokens()` + stress/a11y/density ------
  const page = await context.newPage();
  page.setDefaultTimeout(4000);
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/__gates.html', route => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><html lang="en"><head><meta charset="utf-8">
      <link rel="stylesheet" href="/dist/tokens.css"><link rel="stylesheet" href="/dist/grammar.css"><link rel="stylesheet" href="/dist/workbench.css"></head>
      <body class="dg-body"><div id="app"></div><script type="module">
        import {mountWorkbench} from '/dist/workbench.js';
        const now = Date.UTC(2026, 0, 1, 12, 0);
        const stress = Array.from({length: 120}, (_, i) => ({
          id: i === 0 ? 'RECORD-LONG-UNBROKEN-IDENTIFIER-STRESS-0001' : 'REC-' + String(i + 1).padStart(3, '0'),
          version: 1,
          title: i === 0 ? 'Inspect invariant across supercalifragilisticexpialidocious_unbroken_module_boundary_check'
            : i === 1 ? '検証ログの確認と整合性チェック (CJK stress row)'
            : 'Inspect work item ' + (i + 1),
          status: i % 5 === 0 ? 'error' : i % 5 === 1 ? 'blocked' : i % 5 === 2 ? 'working' : i % 5 === 3 ? 'done' : 'idle',
          attention: i < 20,
          since: now - (i + 1) * 60000,
          facts: [['Shard', 'ledger::shard_' + (i % 4)]],
          lead: {headline: 'Work item #' + (i + 1) + ' requires inspection.'},
          actions: [{id: 'rec.check', label: 'Recheck'}]
        }));
        const snap = {
          revision: 1, now,
          principal: {id: 'Operator', label: 'Operator', kind: 'human'},
          records: stress,
          lenses: [
            {id: 'all', label: 'Items', ids: stress.map(r => r.id)},
            {id: 'dag', label: 'Graph', ids: stress.slice(0, 6).map(r => r.id)},
            {id: 'empty', label: 'Empty', ids: []}
          ]
        };
        window.__stageLog = {mounts: 0, updates: 0, destroys: 0, tokens: []};
        window.__ui = await mountWorkbench(document.querySelector('#app'), {
          snapshot: () => snap,
          invoke: () => ({...snap, revision: snap.revision + 1})
        }, {
          name: 'Monitor',
          storagePrefix: 'gates',
          stages: {
            dag: {
              mount(el, view, h) {
                window.__stageLog.mounts++;
                const t = h.tokens();
                window.__stageLog.tokens.push(t);
                const canvas = document.createElement('div');
                canvas.className = 'app-dag-root';
                canvas.dataset.mounted = 'once';
                canvas.textContent = 'DAG ' + view.rows.length + ' · ' + t.phase;
                el.append(canvas);
              },
              update(el, view, h) {
                window.__stageLog.updates++;
                const t = h.tokens();
                window.__stageLog.tokens.push(t);
                el.querySelector('.app-dag-root').textContent = 'DAG ' + view.rows.length + ' · ' + t.phase;
              },
              destroy() { window.__stageLog.destroys++; }
            }
          }
        });
        document.body.dataset.ready = '1';
      </script></body></html>`
  }));

  await page.setViewportSize({width: 1280, height: 820});
  await page.goto(origin + '/__gates.html');
  await page.waitForFunction(() => document.body.dataset.ready === '1');

  // Test stateful custom stage: mounts once, preserves DOM node across phase switches, updates tokens, destroys on exit.
  await page.locator('[data-cmd=lens][data-value=dag]').click();
  await page.locator('.dg-stage .app-dag-root').waitFor();
  const nodePreserved = await page.evaluate(() => {
    const before = document.querySelector('.app-dag-root');
    window.__ui.dispatch('phase', 'day');
    window.__ui.dispatch('phase', 'bluehour');
    const after = document.querySelector('.app-dag-root');
    return {sameNode: before === after, text: after.textContent, log: window.__stageLog};
  });
  assert.equal(nodePreserved.sameNode, true, 'stateful stage preserves DOM node across updates');
  assert.equal(nodePreserved.log.mounts, 1);
  assert.equal(nodePreserved.log.updates, 2);
  assert.equal(nodePreserved.text, 'DAG 6 · bluehour');
  const [tDusk, tDay, tBlue] = nodePreserved.log.tokens;
  assert.notEqual(tDusk.canvas, tDay.canvas, 'tokens() resolves live phase canvas');
  assert.notEqual(tDay.canvas, tBlue.canvas);
  assert.ok(tDusk.accent && tDay.danger && tBlue.surfaceRaised);
  await page.locator('[data-cmd=lens][data-value=empty]').click();
  assert.equal(await page.evaluate(() => window.__stageLog.destroys), 1, 'destroy runs on lens exit');
  await page.locator('.dg-empty').waitFor();

  // Stress & overflow matrix at desktop (1280) and mobile (390): 120 rows, huge unbroken ID, CJK.
  await page.locator('[data-cmd=lens][data-value=all]').click();
  await page.locator('[data-cmd=inspect]').first().waitFor();
  for (const vp of [{width: 1280, height: 820}, {width: 390, height: 844}]) {
    await page.setViewportSize(vp);
    await page.waitForTimeout(80);
    const overflow = await page.evaluate(() => ({
      doc: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ledger: document.querySelector('.dg-ledger').scrollWidth - document.querySelector('.dg-ledger').clientWidth
    }));
    assert.ok(overflow.doc <= 1, `horizontal document overflow at ${vp.width}px: ${overflow.doc}`);
    assert.ok(overflow.ledger <= 1, `ledger overflow at ${vp.width}px: ${overflow.ledger}`);
  }

  // Keyboard Tab-walk: zero focus traps, Escape returns focus from explorer to triggering row.
  await page.setViewportSize({width: 1280, height: 820});
  await page.locator('[data-cmd=lens][data-value=inbox]').click();
  const seenFocused = new Set();
  for (let i = 0; i < 20; i++) {
    await page.keyboard.press('Tab');
    const tag = await page.evaluate(() => document.activeElement?.tagName + ':' + (document.activeElement?.dataset?.cmd || document.activeElement?.className || ''));
    seenFocused.add(tag);
  }
  assert.ok(seenFocused.size >= 5, 'Tab reaches multiple distinct interactive controls: ' + [...seenFocused].join(', '));
  await page.locator('[data-cmd=inspect]').first().click();
  await page.locator('.dg-inspector').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.dg-inspector').waitFor({state: 'hidden'});
  assert.equal(await page.evaluate(() => document.activeElement?.dataset?.cmd), 'inspect', 'Escape returns focus to inspected row');

  // Structural density check across all 3 phases + reduced motion.
  await page.emulateMedia({reducedMotion: 'reduce'});
  for (const phase of ['dusk', 'day', 'bluehour']) {
    await page.evaluate(p => window.__ui.dispatch('phase', p), phase);
    await page.evaluate(() => window.__ui.dispatch('density', 'comfortable'));
    const hComf = await page.locator('.dg-records .dg-row[data-cmd=inspect]').first().evaluate(el => el.getBoundingClientRect().height);
    await page.evaluate(() => window.__ui.dispatch('density', 'compact'));
    const hComp = await page.locator('.dg-records .dg-row[data-cmd=inspect]').first().evaluate(el => el.getBoundingClientRect().height);
    assert.ok(hComp < hComf, `${phase}: compact (${hComp}px) must be tighter than comfortable (${hComf}px)`);
    const dur = await page.locator('.dg-rail').evaluate(el => parseFloat(getComputedStyle(el).transitionDuration));
    assert.ok(dur <= 0.01, `${phase}: reduced-motion collapses transition duration (${dur}s)`);
  }

  await page.evaluate(() => window.__ui.destroy());
  await page.close();
  assert.deepEqual(errors, []);
  console.log('PASS · WS dual-client live mirror & epoch restart recovery, stateful .dg-stage lifecycle + live tokens(), Tab-walk & focus return, 120-row/CJK/unbroken-ID overflow stress, compact/comfortable density & reduced-motion across dusk/day/bluehour');
} finally {
  await browser?.close();
  if (s1) await stop(s1);
  if (s2) await stop(s2);
}
