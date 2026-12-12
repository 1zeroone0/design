// The control strip pass, headless: signal names, core-action keys (client,
// lint and terminal), and lens/filter discipline. The browser half is in browser.mjs.
import {test, describe} from 'node:test';
import assert from 'node:assert/strict';
import {createClient, connect, lintSnapshot, RESERVED_KEYS} from '../dist/client.js';
import {createTerminal, renderFrame} from '../dist/terminal.js';
import {STATE_META, STATUS_ORDER, BANNED_SYNONYMS} from '../dist/grammar.js';
import {createCore as relayCore} from '../examples/relay/core.js';

const T0 = Date.UTC(2026, 0, 1);
const settle = () => new Promise(r => setImmediate(r));
const defaults = Object.fromEntries(STATUS_ORDER.map(s => [s, STATE_META[s].label]));
const CUSTOM_SIGNALS = {error:'Breached', blocked:'Proposed', working:'Ramping', done:'On for everyone', idle:'Off'};

const rec = (id, status, extra = {}) => ({id, version:1, title:'Item ' + id, kind:'task', status, ...extra});
// One record in each signal, all needing attention, plus a quiet second kind.
function snapshot(extra = {}, revision = 1) {
  return {revision, records:[
    rec('a1', 'error', {attention:true}), rec('b2', 'blocked', {attention:true}), rec('c3', 'working', {attention:true}),
    rec('d4', 'done', {attention:true}), rec('e5', 'idle', {attention:true}),
    rec('r1', 'idle', {kind:'release', title:'Release one'})
  ], lenses:[{id:'batch', label:'Batch', ids:['a1', 'c3', 'd4']}], ...extra};
}
const ledgerLabels = view => Object.fromEntries(view.ledger.filter(s => s.state).map(s => [s.state, s.label]));
const groupLabels = view => Object.fromEntries(view.groups.map(g => [g.key, g.label]));

// ---------------------------------------------------------------------------
// Signal names
// ---------------------------------------------------------------------------

describe('signal names', () => {
  test('default to the grammar labels, in the ledger and the group headings', () => {
    const view = createClient(snapshot()).read();
    assert.deepEqual(view.signals, defaults);
    assert.deepEqual(ledgerLabels(view), defaults);
    assert.deepEqual(groupLabels(view), defaults);
    assert.deepEqual(createClient(relayCore({clock:() => T0}).snapshot()).read().signals, defaults);
  });

  test('the snapshot names some or all of the five; the rest keep the grammar label', () => {
    const view = createClient(snapshot({signals:{error:'Breached', done:'Shipped'}})).read();
    assert.deepEqual(view.signals, {...defaults, error:'Breached', done:'Shipped'});
    assert.deepEqual(ledgerLabels(view), view.signals);
    assert.deepEqual(groupLabels(view), view.signals);
    assert.equal(view.ledger[0].key, 'all', 'the all cell is not renamed');
  });

  test('a lens overrides the snapshot, only while it is the lens', () => {
    const client = createClient(snapshot({signals:{error:'Breached', done:'Shipped'},
      lenses:[{id:'batch', label:'Batch', ids:['a1', 'c3', 'd4'], signals:{error:'Broken'}}]}));
    const batch = client.dispatch('lens', 'batch');
    assert.deepEqual(batch.signals, {...defaults, error:'Broken', done:'Shipped'});
    assert.deepEqual(ledgerLabels(batch), {error:'Broken', working:'Working', done:'Shipped'});
    assert.deepEqual(groupLabels(batch), {error:'Broken', working:'Working', done:'Shipped'});
    assert.equal(client.dispatch('lens', 'inbox').signals.error, 'Breached');
    assert.equal(client.dispatch('search', 'item').signals.error, 'Breached', 'Results takes the snapshot names');
  });

  test('names follow the latest snapshot and fall back when removed', () => {
    const client = createClient(snapshot({signals:{idle:'Parked'}}));
    assert.equal(client.read().signals.idle, 'Parked');
    client.accept(snapshot({signals:{idle:'Asleep'}}, 2));
    assert.equal(client.read().signals.idle, 'Asleep');
    assert.equal(ledgerLabels(client.read()).idle, 'Asleep');
    client.accept(snapshot({}, 3));
    assert.equal(client.read().signals.idle, 'Idle');
  });

  test('a lens grouped by a field keeps its own group labels; the ledger still uses the names', () => {
    const client = createClient(snapshot({signals:{error:'Breached'},
      lenses:[{id:'by', label:'By kind', ids:['a1', 'r1'], groupBy:'kind'}]}));
    const view = client.dispatch('lens', 'by');
    assert.deepEqual(view.groups.map(g => g.label), ['task', 'release']);
    assert.equal(ledgerLabels(view).error, 'Breached');
  });

  test('terminal group headings and the signal filter use the names in lower case', () => {
    const client = createClient({revision:1, signals:CUSTOM_SIGNALS, records:[
      rec('a1', 'error', {attention:true}),
      rec('b1', 'blocked', {attention:true}),
      rec('b2', 'blocked', {attention:true})
    ]});
    const frame = renderFrame(client.read(), {width:118, height:32, now:T0});
    const lines = frame.split('\n');
    assert.ok(lines.some(l => l.startsWith('breached 1')), frame);
    assert.ok(lines.some(l => l.startsWith('proposed 2')), frame);
    assert.ok(!lines.some(l => /^(error|blocked) \d/.test(l)), 'not the grammar words');
    const filtered = renderFrame(client.dispatch('signal', 'blocked'), {width:118, height:32, now:T0});
    assert.match(filtered.split('\n')[0], /proposed$/);
    // Without names the heading is the grammar label, lower case.
    const plain = renderFrame(createClient(snapshot()).read(), {width:118, height:32, now:T0});
    assert.ok(plain.split('\n').some(l => l.startsWith('error 1')));
  });
});

// ---------------------------------------------------------------------------
// Lint: signal and key
// ---------------------------------------------------------------------------

describe('lint: signal', () => {
  const base = {revision:1, records:[]};
  const rules = s => lintSnapshot({...base, ...s}).map(f => [f.id, f.rule]);

  test('a name for each of the five, in sentence case, is clean', () => {
    assert.deepEqual(rules({signals:CUSTOM_SIGNALS}), []);
    assert.deepEqual(rules({lenses:[{id:'l', label:'L', ids:[], signals:{blocked:'Needs a signature'}}]}), []);
  });

  test('a key that is not one of the five signals', () => {
    assert.deepEqual(rules({signals:{urgent:'Now'}}), [['urgent', 'signal']]);
    assert.deepEqual(rules({signals:{Error:'Broken'}}), [['Error', 'signal']]);
    assert.deepEqual(rules({lenses:[{id:'l', label:'L', ids:[], signals:{stalled:'Stalled'}}]}), [['stalled', 'signal']]);
  });

  test('every banned vague word, in any case, on the snapshot or a lens', () => {
    for (const word of BANNED_SYNONYMS) {
      assert.deepEqual(rules({signals:{blocked:word}}), [['blocked', 'signal']], word);
      assert.ok(rules({signals:{working:word.toUpperCase()}}).some(([, r]) => r === 'signal'), word + ' upper');
      assert.deepEqual(rules({lenses:[{id:'l', label:'L', ids:[], signals:{done:' ' + word + ' '}}]}), [['done', 'signal']], word + ' lens');
    }
    const [finding] = lintSnapshot({...base, signals:{blocked:'Waiting'}});
    assert.match(finding.fix, /"Waiting" is a banned vague state word/);
  });

  test('signal names are case-checked like any label', () => {
    assert.deepEqual(rules({signals:{error:'needs you'}}), [['error', 'case']]);
    assert.deepEqual(rules({signals:{done:'Ready To Invoice'}}), [['done', 'case']]);
    assert.deepEqual(rules({signals:{done:'Ready to invoice'}}), []);
  });
});

describe('lint: key', () => {
  const act = (id, key, extra = {}) => ({id, label:'Make one', ...(key === undefined ? {} : {key}), ...extra});
  const rules = (...actions) => lintSnapshot({revision:1, records:[], actions}).map(f => [f.id, f.rule]);

  test('RESERVED_KEYS are the letters the workbench and the terminal already use', () => {
    assert.equal(RESERVED_KEYS, 'afgjkmoqx', 'm is the thread: it focuses the message field');
  });

  test('a free lower-case letter, or no key, is clean', () => {
    assert.deepEqual(rules(act('make', 'n'), act('other', 'p', {label:'Other one'}), act('third')), []);
    for (const k of 'bcdehilnprstuvwyz') assert.deepEqual(rules(act('make', k)), [], k);
  });

  test('not a single lower-case letter', () => {
    for (const k of ['N', 'nn', '1', ' ', '', '/', 'é', 'n '])
      assert.deepEqual(rules(act('make', k)), [['make', 'key']], JSON.stringify(k));
  });

  test('a reserved letter', () => {
    for (const k of RESERVED_KEYS) assert.deepEqual(rules(act('make', k)), [['make', 'key']], k);
    assert.match(lintSnapshot({revision:1, records:[], actions:[act('make', 'j')]})[0].fix, /Reserved: a f g j k m o q x/);
  });

  test('a letter another core action already has: the later one is reported', () => {
    const found = lintSnapshot({revision:1, records:[], actions:[act('make', 'n'), act('also', 'n', {label:'Also make'})]});
    assert.deepEqual(found.map(f => [f.id, f.rule]), [['also', 'key']]);
    assert.match(found[0].fix, /also used by make/);
  });

  test('workspace action labels are case-checked', () => {
    assert.deepEqual(rules(act('make', 'n', {label:'make one'})), [['make', 'case']]);
    assert.deepEqual(rules(act('make', 'n', {label:'Make A Flag'})), [['make', 'case']]);
  });
});

// Every connected participant of Relay composes clean.
test('Relay lints clean for every principal', () => {
  const core = relayCore({clock:() => T0});
  const principals = core.snapshot().participants.map(p => p.id);
  assert.ok(principals.length >= 3);
  for (const p of principals) assert.deepEqual(lintSnapshot(core.snapshot(p)), [], p);
  const keyed = core.snapshot().actions.filter(a => a.key);
  assert.deepEqual(keyed.map(a => a.key), ['n'], 'Relay has one core-action key');
});

// ---------------------------------------------------------------------------
// Terminal: a core action's key
// ---------------------------------------------------------------------------

async function boot(create, principal = 'Operator') {
  const core = create({clock:() => T0});
  let ui;
  const session = await connect({snapshot:() => core.snapshot(principal), invoke:r => core.invoke(r, principal),
    subscribe:fn => core.subscribe(fn)}, v => ui?.changed(v), e => ui?.fail(e));
  ui = createTerminal(session, {});
  return {core, session, ui, view:() => session.client.read(), frame:() => ui.frame({width:118, height:32, now:T0}),
    async press(...keys) { for (const k of keys) { const r = ui.press(k); if (r && r !== 'quit') await r; await settle(); } }};
}
const drawer = frame => frame.split('\n').filter(l => /^[› ] /.test(l));

describe('terminal: core action keys', () => {
  test('Relay: n starts a replay, asking for each input, and creates the run', async () => {
    const t = await boot(relayCore);
    const before = t.core.snapshot().records.length;
    await t.press('n');
    const asking = t.frame();
    assert.match(asking, /start a replay  service/);
    assert.ok(drawer(asking).length >= 2, 'the service choices are listed');
    await t.press('enter');
    assert.match(t.frame(), /› window in hours 6/);
    await t.press('enter');
    const after = t.core.snapshot();
    assert.equal(after.records.length, before + 1);
    assert.match(after.records.at(-1).history[0].text, /Started a 6 hour replay/);
    assert.match(t.frame(), /start a replay/);
  });

  test('a core action starting with a text field opens its prompt on its key and cancels on escape', async () => {
    const s = {revision:1, records:[rec('a1', 'error', {attention:true})],
      actions:[{id:'item.new', label:'New item', key:'n', input:[{name:'key', label:'Key', type:'text'}]}]};
    const session = await connect({snapshot:() => s, invoke:() => s}, () => {});
    const ui = createTerminal(session);
    ui.press('n');
    await settle();
    assert.match(ui.frame({width:118, height:32, now:T0}), /› key /);
    ui.press('escape');
    await settle();
    assert.doesNotMatch(ui.frame({width:118, height:32, now:T0}), /› key /);
  });

  test('ignored while a prompt is open: the letter is typed instead', async () => {
    const t = await boot(relayCore);
    await t.press('/', 'n');
    assert.equal(t.view().filter, 'n', 'the filter received the letter');
    assert.doesNotMatch(t.frame(), /service/);
    await t.press('escape', ':', 'n');
    assert.match(t.frame().split('\n').at(-1), /^: n/);
    assert.doesNotMatch(t.frame(), /start a replay  service/);
    await t.press('escape');
    // Inside a running form, n is not a second start.
    await t.press('n', 'enter', 'n');
    assert.match(t.frame(), /› window in hours 6n/);
  });

  test('ignored while the keys sheet is open, or when no action binds the key', async () => {
    const t = await boot(relayCore);
    await t.press('?', 'n');
    assert.doesNotMatch(t.frame(), /service/);
    const s = {revision:1, records:[rec('a1', 'error', {attention:true})], actions:[]};
    const session = await connect({snapshot:() => s, invoke:() => s}, () => {});
    const ui = createTerminal(session);
    const before = ui.frame({width:118, height:32, now:T0});
    ui.press('n');
    await settle();
    assert.equal(ui.frame({width:118, height:32, now:T0}), before, 'no core action, nothing happens');
  });

  test('an unavailable core action is not run by its key', async () => {
    const sent = [];
    const s = {revision:1, records:[rec('a1', 'error', {attention:true})],
      actions:[{id:'make', label:'Make one', key:'n', unavailable:'Requires an owner'}]};
    const session = await connect({snapshot:() => s, invoke:r => { sent.push(r); return s; }}, () => {});
    const ui = createTerminal(session);
    const before = ui.frame({width:118, height:32, now:T0});
    ui.press('n');
    await settle();
    assert.deepEqual(sent, []);
    assert.equal(ui.frame({width:118, height:32, now:T0}), before);
  });

  test('a core action without input or confirm acts on its key', async () => {
    let s = {revision:1, records:[rec('a1', 'error', {attention:true})], actions:[{id:'sweep', label:'Sweep now', key:'s'}]};
    const sent = [];
    const session = await connect({snapshot:() => s, invoke:r => { sent.push(r); s = {...s, revision:s.revision + 1}; return s; }}, () => {});
    const ui = createTerminal(session);
    const r = ui.press('s');
    if (r) await r;
    assert.deepEqual(sent.map(x => [x.id, x.target]), [['sweep', null]]);
    assert.match(ui.frame({width:118, height:32, now:T0}).split('\n').at(-1), /sweep now/);
  });
});

// ---------------------------------------------------------------------------
// Lint: a lens is a place, not a condition
// ---------------------------------------------------------------------------

describe('lint: lens', () => {
  // Five records, two needing attention.
  const records = [rec('a1', 'error', {attention:true}), rec('b2', 'blocked', {attention:true}),
    rec('c3', 'working'), rec('d4', 'done'), rec('e5', 'idle')];
  const lint = lenses => lintSnapshot({revision:1, records, lenses});
  const lensFindings = lenses => lint(lenses).filter(f => f.rule === 'lens');

  test('a lens whose records are a strict subset of another lens', () => {
    const findings = lensFindings([{id:'runs', label:'Runs', ids:['a1', 'c3', 'd4', 'e5']}, {id:'late', label:'Late runs', ids:['c3', 'd4']}]);
    assert.deepEqual(findings.map(f => f.id), ['late']);
    assert.match(findings[0].fix, /^"Late runs" only narrows Runs\. /);
    assert.match(findings[0].fix, /filter/);
  });

  test('a lens whose records are a strict subset of the records needing attention', () => {
    const findings = lensFindings([{id:'broken', label:'Broken', ids:['a1']}]);
    assert.deepEqual(findings.map(f => f.id), ['broken']);
    assert.match(findings[0].fix, /^"Broken" only narrows Inbox\. /);
  });

  test('equal sets are two ways to see the same records, and pass', () => {
    assert.deepEqual(lensFindings([{id:'flags', label:'Flags', ids:['a1', 'c3', 'd4']}, {id:'matrix', label:'Environments', ids:['d4', 'c3', 'a1']}]), []);
    assert.deepEqual(lensFindings([{id:'urgent', label:'Urgent', ids:['b2', 'a1']}]), [], 'the same set as the inbox');
  });

  test('an empty lens passes', () => {
    assert.deepEqual(lensFindings([{id:'none', label:'None yet', ids:[]}, {id:'runs', label:'Runs', ids:['c3', 'd4']}]), []);
  });

  test('overlapping lenses, or one wider than the inbox, pass', () => {
    assert.deepEqual(lensFindings([{id:'x', label:'Replays', ids:['a1', 'c3']}, {id:'y', label:'Releases', ids:['c3', 'd4']},
      {id:'z', label:'Everything', ids:['a1', 'b2', 'd4']}]), []);
  });

  test('Relay has no lens findings after releasing an owned run', () => {
    const relay = relayCore({clock:() => T0});
    const owned = relay.snapshot().records.find(r => r.owner && r.actions.some(a => a.owns === 'release'));
    assert.ok(owned);
    const client = createClient(relay.snapshot(owned.owner));
    relay.invoke(client.prepare('run.release', owned.id), owned.owner);
    assert.deepEqual(lintSnapshot(relay.snapshot()).filter(f => f.rule === 'lens'), []);
  });
});

// ---------------------------------------------------------------------------
// Conditions are found with the filter
// ---------------------------------------------------------------------------

describe('a condition is found with the filter', () => {
  test('Relay: three places in the rail, and every run with no owner carries the tag Unowned', () => {
    const s = relayCore({clock:() => T0}).snapshot(), client = createClient(s);
    assert.deepEqual(client.read().lenses.map(l => l.id), ['inbox', 'replay', 'release']);
    const without = s.records.filter(r => !r.owner).map(r => r.id).sort();
    assert.ok(without.length > 0);
    for (const r of s.records) assert.equal(r.tags.includes('Unowned'), !r.owner, r.id);
    const found = ['replay', 'release'].flatMap(id => {
      client.dispatch('lens', id);
      return client.dispatch('filter', 'unowned').rows.map(r => r.id);
    }).sort();
    assert.deepEqual(found, without);
    client.dispatch('lens', 'inbox');
    assert.deepEqual(client.dispatch('filter', 'unowned').rows.map(r => r.id).sort(),
      s.records.filter(r => r.attention && !r.owner).map(r => r.id).sort(), 'the filter narrows the inbox too');
  });
});
