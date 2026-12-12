// Group by, newly created record focus, and participant presence: in the headless
// client, in lint, in the Relay kernel, on the shared host and MCP server, and
// in the terminal, frame by frame.
import {test, describe} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
import {createClient, connect, composeRecord, lintSnapshot, RESERVED_KEYS} from '../dist/client.js';
import {createTerminal, cells} from '../dist/terminal.js';
import {createCore as relayCore} from '../examples/relay/core.js';
import {relayServer} from '../examples/relay/serve.mjs';

const T0 = Date.UTC(2026, 0, 1);
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const settle = () => new Promise(r => setImmediate(r));
const find = (snapshot, id) => snapshot.records.find(r => r.id === id);
const person = (snapshot, id) => snapshot.participants.find(p => p.id === id);
const ontology = {failed:'error', held:'blocked', active:'working', complete:'done', parked:'idle'};
const rec = (id, status, extra = {}) => ({id, version:1, title:'Item ' + id, kind:'task', status, since:1, ...extra});

// Team is a fact on some records, Due a time on all of them.
function fixture(revision = 1, extra = {}) {
  const records = [
    rec('a1', 'failed', {attention:true, owner:'atlas', facts:[['Team', 'Kim'], {label:'Due', value:5, type:'time'}]}),
    rec('b2', 'held', {attention:true, owner:'echo', facts:[['Team', 'Lee'], {label:'Due', value:5, type:'time'}]}),
    rec('c3', 'active', {owner:'atlas', facts:[['Team', 'Kim'], {label:'Due', value:5, type:'time'}]}),
    rec('d4', 'complete', {facts:[{label:'Due', value:5, type:'time'}]}),
    rec('e5', 'parked', {facts:[{label:'Due', value:5, type:'time'}]})
  ];
  return {revision, ontology, records,
    participants:[{id:'Operator', kind:'human', state:'idle', you:true},
      {id:'atlas', kind:'agent', state:'blocked'}, {id:'echo', kind:'agent', state:'working'}],
    columns:['title', 'status', 'age', 'owner', 'Team', 'Due'],
    lenses:[{id:'work', label:'Work', ids:['a1', 'b2', 'c3', 'd4']},
      {id:'all', label:'All', ids:['a1', 'b2', 'c3', 'd4', 'e5'], groupBy:'Team'}],
    ...extra};
}
const keys = view => view.columns.map(c => c.key);
const groups = view => view.groups.map(g => [g.key, g.label, g.rows.map(r => r.id)]);

// ---------------------------------------------------------------------------
// Group by
// ---------------------------------------------------------------------------

describe('group by', () => {
  test('view.grouping: State, then every column but the title and any time field', () => {
    const c = createClient(fixture());
    const v = c.dispatch('lens', 'work');
    assert.deepEqual(v.grouping, [{key:'signal', label:'State'}, {key:'status', label:'Status'}, {key:'owner', label:'Owner'}, {key:'Team', label:'Team'}],
      'not title, not age, not Due (a time)');
    assert.equal(v.groupBy, 'signal', 'the default is the five states');
    const lens = createClient({...fixture(), lenses:[{id:'work', label:'Work', ids:['a1'], columns:['Team', 'title']}]}).dispatch('lens', 'work');
    assert.deepEqual(lens.grouping, [{key:'signal', label:'State'}, {key:'Team', label:'Team'}], 'a lens offers its own columns');
  });

  test('dispatch(group) groups the current lens by that key and switches to Groups', () => {
    const c = createClient(fixture());
    c.dispatch('lens', 'work');
    c.dispatch('table');
    const v = c.dispatch('group', 'Team');
    assert.equal(v.layout, 'groups');
    assert.equal(v.groupBy, 'Team');
    assert.deepEqual(groups(v), [['Kim', 'Kim', ['a1', 'c3']], ['Lee', 'Lee', ['b2']], ['—', 'None', ['d4']]],
      'a record without the field groups under None');
    assert.deepEqual(v.rows.map(r => r.id), ['a1', 'c3', 'b2', 'd4'], 'rows follow the groups');
    assert.ok(!keys(v).includes('Team'), 'the grouped column is the heading, not a column');
    const table = c.dispatch('table');
    assert.equal(table.groupBy, 'Team', 'the choice survives Table');
    assert.deepEqual(keys(table), ['title', 'status', 'age', 'owner', 'Team', 'Due'], 'Table keeps every column');
    assert.ok(!keys(c.dispatch('groups')).includes('Team'));
    assert.deepEqual(keys(c.dispatch('group', 'signal')), ['title', 'status', 'age', 'owner', 'Team', 'Due']);
  });

  test('an unknown grouping throws and changes nothing', () => {
    const c = createClient(fixture());
    c.dispatch('lens', 'work');
    c.dispatch('table');
    for (const key of ['title', 'age', 'Due', 'Nope', undefined, ''])
      assert.throws(() => c.dispatch('group', key), /^Error: Unknown grouping$/, String(key));
    assert.deepEqual([c.read().layout, c.read().groupBy], ['table', 'signal']);
  });

  test('the choice is kept per lens; a lens.groupBy is the default until the operator chooses', () => {
    const c = createClient(fixture());
    c.dispatch('lens', 'work');
    c.dispatch('group', 'Team');
    assert.equal(c.dispatch('lens', 'all').groupBy, 'Team', 'lens.groupBy');
    assert.equal(c.dispatch('group', 'status').groupBy, 'status', 'the operator overrides it');
    assert.equal(c.dispatch('lens', 'inbox').groupBy, 'signal', 'a lens never chosen in keeps its default');
    assert.equal(c.dispatch('lens', 'work').groupBy, 'Team');
    assert.equal(c.dispatch('lens', 'all').groupBy, 'status');
    assert.deepEqual(groups(c.read()).map(g => g[0]), ['failed', 'held', 'active', 'complete', 'parked']);
    // Search results are a lens too.
    assert.equal(c.dispatch('search', 'item').groupBy, 'signal');
    assert.equal(c.dispatch('group', 'owner').groupBy, 'owner');
    assert.equal(c.dispatch('lens', 'work').groupBy, 'Team');
  });

  test('stepping follows the grouped order', () => {
    const c = createClient(fixture());
    c.dispatch('lens', 'work');
    c.dispatch('group', 'Team');
    c.dispatch('inspect', 'a1');
    assert.deepEqual(['next', 'next', 'next'].map(a => c.dispatch(a).selected), ['c3', 'b2', 'd4']);
  });
});

// ---------------------------------------------------------------------------
// A record this client created is opened
// ---------------------------------------------------------------------------

describe('accept(snapshot, own)', () => {
  const plus = (revision, ...extra) => ({...fixture(revision), records:[...fixture().records, ...extra]});

  test('exactly one added record in this client\'s own reply becomes the selection', () => {
    const c = createClient(fixture());
    c.dispatch('inspect', 'c3');
    c.accept(plus(2, rec('n1', 'active')), true);
    assert.equal(c.read().selected, 'n1');
    assert.deepEqual(c.read().changes.map(x => [x.id, x.type, x.own]), [['n1', 'added', true]]);
  });

  test('someone else\'s addition, or two at once, leaves the selection alone', () => {
    const c = createClient(fixture());
    c.dispatch('inspect', 'c3');
    c.accept(plus(2, rec('n1', 'active')), false);
    assert.equal(c.read().selected, 'c3', 'not this client\'s');
    c.accept(plus(3, rec('n1', 'active'), rec('n2', 'active'), rec('n3', 'active')), true);
    assert.equal(c.read().selected, 'c3', 'two added: which one is not this client\'s to guess');
    const none = createClient(fixture());
    none.accept(plus(2, rec('n1', 'active')), true);
    assert.equal(none.read().selected, 'n1', 'also from no selection');
  });

  test('Relay: starting a replay opens the newly created run', async () => {
    const core = relayCore({clock:() => T0});
    const conn = await connect({snapshot:() => core.snapshot(), invoke:r => core.invoke(r)}, () => {});
    conn.client.dispatch('lens', 'replay');
    await conn.invoke({id:'replay.start', target:null}, {input:{service:'Ledger · eu-west', hours:8}});
    const v = conn.client.read();
    assert.equal(v.selected, 'RUN-198');
    assert.equal(v.lens, 'replay');
    assert.equal(v.record.title, 'Replay ledger writes');
    conn.close();
  });
});

// ---------------------------------------------------------------------------
// Composition and lint: owning, participants
// ---------------------------------------------------------------------------

describe('composeRecord: owning and activity', () => {
  test('ownership ops sit in owning, never in gate; Activity is history only', () => {
    const take = {id:'run.take', label:'Take', owns:'take'};
    const give = {id:'run.give', label:'Give', owns:'give', input:[{name:'to', label:'To', type:'choice', options:[{value:'echo', label:'echo'}]}]};
    const go = {id:'go', label:'Go'};
    const blocked = {id:'stop', label:'Stop', unavailable:'Needs a person'};
    const composed = composeRecord(rec('z', 'held', {actions:[go, take, give, blocked], history:[['kim', 'Held']]}));
    assert.deepEqual(Object.keys(composed.owning), ['take', 'give']);
    assert.deepEqual(composed.gate, {actions:[go], unavailable:[blocked]});
    assert.deepEqual(composed.sections.at(-1), {type:'activity', title:'Activity', rows:[{by:'kim', text:'Held'}]});
    assert.ok(!composeRecord(rec('z', 'held', {actions:[go]})).sections.some(s => s.type === 'activity'));
  });
});

describe('lint: participants', () => {
  test('participant states must be canonical', () => {
    const bad = lintSnapshot({revision:1, records:[], participants:[
      {id:'atlas', kind:'agent', state:'waiting'},
      {id:'echo', kind:'agent', state:'working'}]});
    assert.deepEqual(bad.map(f => [f.id, f.rule]), [['atlas', 'participant']]);
  });

  test('m is reserved for GUI chat', () => {
    assert.ok(RESERVED_KEYS.includes('m'));
    assert.deepEqual(lintSnapshot({revision:1, records:[], actions:[{id:'make', label:'Make one', key:'m'}]}).map(f => f.rule), ['key']);
  });
});

// ---------------------------------------------------------------------------
// Headless client: participant join changes & since(after) transitions
// ---------------------------------------------------------------------------

describe('client: participants and transitions', () => {
  test('changes: new participant is joined; reporting changes no record version', () => {
    const core = relayCore({clock:() => T0});
    const c = createClient(core.snapshot());
    core.snapshot('nova');
    c.accept(core.snapshot());
    assert.deepEqual(c.read().changes, [{id:'nova', type:'joined', kind:'agent', signal:'idle', own:false}]);
    core.invoke({id:'report', target:null, input:{state:'working', on:'RUN-184', note:'Checking tail'}}, 'atlas');
    c.accept(core.snapshot());
    assert.equal(c.record('RUN-184').version, 1, 'reporting changes no record version');
    assert.equal(c.participant('atlas').note, 'Checking tail');
  });

  test('since: returns only record transitions after N', () => {
    let now = T0;
    const core = relayCore({clock:() => now});
    now += 1000; core.invoke({id:'report', target:null, input:{state:'working', on:'RUN-184'}}, 'atlas'); // rev 2
    now += 1000; core.invoke({id:'run.retry', target:'RUN-184', version:1}, 'atlas');                     // rev 3
    const op = createClient(core.snapshot());
    assert.deepEqual(op.since(1).map(x => [x.id, x.by, x.text, x.rev]),
      [['RUN-184', 'atlas', 'Retry replay', 3]]);
    assert.deepEqual(op.since(3), []);
  });
});

// ---------------------------------------------------------------------------
// Host and MCP: connecting under any name joins, reports state, and waits for transitions
// ---------------------------------------------------------------------------

async function listening(server) {
  await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', () => { server.off('error', fail); ok(); }); });
  return 'http://127.0.0.1:' + server.address().port;
}
const stop = server => { server.closeAllConnections(); server.close(); };
const post = (base, path, body) => fetch(base + path, {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)});

test('relayServer: a new participant joins by connecting to /<name>/api and reports state', async () => {
  const core = relayCore({clock:() => T0});
  const server = relayServer(core);
  const base = await listening(server);
  try {
    const nova = await (await fetch(base + '/nova/api')).json();
    assert.deepEqual(nova.principal, {id:'nova', label:'nova', kind:'agent'});
    assert.equal(person(nova, 'nova').you, true);
    const help = (await (await fetch(base + '/nova/api/help')).json()).operations.map(o => o.id);
    assert.ok(!help.includes('say') && help.includes('report') && help.includes('run.take'));
    const rep = await post(base, '/nova/api', {id:'report', target:null, input:{state:'working', on:'RUN-184', note:'Ready'}});
    assert.equal(rep.status, 200);
    const op = await (await fetch(base + '/api')).json();
    assert.equal(person(op, 'nova').note, 'Ready');
    assert.equal(find(op, 'RUN-184').version, 1, 'reporting keeps the version');
  } finally { stop(server); }
});

test('examples/relay/mcp.mjs connects under the named participant, reports state, and waits for transitions', async () => {
  const core = relayCore({clock:() => T0});
  const server = relayServer(core);
  await listening(server);
  const port = server.address().port;
  const run = async (args, calls) => {
    const messages = [{method:'initialize', params:{protocolVersion:'2025-11-25', capabilities:{}, clientInfo:{name:'test', version:'1'}}},
      ...calls.map(([name, a]) => ({method:'tools/call', params:{name, arguments:a}}))].map((q, i) => JSON.stringify({...q, id:i + 1, jsonrpc:'2.0'}));
    const child = spawn(process.execPath, [ROOT + 'examples/relay/mcp.mjs', ...args], {env:{...process.env, PORT:String(port)}});
    let out = '';
    child.stdout.on('data', c => out += c);
    child.stdin.end(messages.join('\n') + '\n');
    const [code] = await once(child, 'close');
    assert.equal(code, 0);
    return out.trim().split('\n').map(l => JSON.parse(l)).slice(1).map(x => x.result);
  };
  try {
    const [reported, people] = await run(['echo'], [
      ['relay_report', {state:'working', note:'Checking tail'}],
      ['relay_participants', {}]
    ]);
    assert.ok(!reported.isError, reported.content[0].text);
    const list = JSON.parse(people.content[0].text);
    assert.equal(list.find(p => p.id === 'echo').note, 'Checking tail');
    core.invoke({id:'run.retry', target:'RUN-184', version:1}, 'atlas');
    const [wait] = await run([], [['relay_wait', {after:2}]]);
    assert.ok(!wait.isError, wait.content[0].text);
    const {revision, changes} = JSON.parse(wait.content[0].text);
    assert.equal(revision, 3);
    assert.deepEqual(changes.map(c => [c.id, c.by, c.text, c.rev]),
      [['RUN-184', 'atlas', 'Retry replay', 3]]);
  } finally { stop(server); }
});

// ---------------------------------------------------------------------------
// Terminal: layout drawer (`g`) and messaging (`m`)
// ---------------------------------------------------------------------------

async function boot(principal = 'Operator') {
  const time = {now:T0};
  const core = relayCore({clock:() => time.now});
  let ui;
  const session = await connect({snapshot:() => core.snapshot(principal), invoke:r => core.invoke(r, principal),
    subscribe:fn => core.subscribe(fn)}, v => ui?.changed(v), e => ui?.fail(e));
  ui = createTerminal(session, {});
  return {core, time, ui, view:() => session.client.read(),
    frame:(width = 118, height = 40) => ui.frame({width, height, now:time.now}),
    async press(...ks) { for (const k of ks) { const r = ui.press(k); if (r && r !== 'quit') await r; await settle(); } }};
}
const drawerRows = frame => frame.split('\n').filter(l => /^[› ] (table|group by )/.test(l)).map(l => l.replace(/\s+/g, ' ').trim());
const lastLine = frame => frame.split('\n').at(-1);

describe('terminal: g opens the layout drawer', () => {
  test('Relay: table, then group by each offered grouping; the current one hinted', async () => {
    const t = await boot();
    await t.press('g');
    const frame = t.frame();
    assert.ok(frame.split('\n').includes('layout'), 'titled layout');
    assert.deepEqual(drawerRows(frame), ['table', '› group by state current', 'group by status', 'group by owner', 'group by service', 'group by region']);
    await t.press('down', 'down', 'down', 'enter');
    let v = t.view();
    assert.deepEqual([v.layout, v.groupBy], ['groups', 'Service']);
    assert.ok(!v.columns.some(c => c.key === 'Service'));
    const list = t.frame(160).split('\n').map(l => l.split('│')[0].trimEnd());
    assert.ok(list.includes('Ledger 2') && list.includes('Sessions 2') && list.includes('Storage 1'), list.join('\n'));
    assert.ok(!/ service /.test(list.find(l => /^ {2}id /.test(l))), 'no Service column under its own groups');
    await t.press('g');
    assert.equal(drawerRows(t.frame()).find(l => l.startsWith('›')), '› group by service current', 'opens on the current choice');
    await t.press('1');
    v = t.view();
    assert.deepEqual([v.layout, v.groupBy], ['table', 'Service']);
    assert.ok(v.columns.some(c => c.key === 'Service'));
    await t.press('g');
    assert.equal(drawerRows(t.frame()).find(l => l.startsWith('›')), '› table current');
    await t.press('escape');
    assert.equal(t.view().layout, 'table', 'escape chooses nothing');
    // Another lens (2 = Replays) keeps its own grouping.
    await t.press('2', 'g', '2');
    assert.deepEqual([t.view().lens, t.view().layout, t.view().groupBy], ['replay', 'groups', 'signal']);
    await t.press('1');
    assert.equal(t.view().groupBy, 'Service');
  });

  test('a lens with groupBy opens the layout drawer on that grouping', async () => {
    const snap = fixture();
    const session = await connect({snapshot:() => snap, invoke:() => { throw Error('no'); }}, () => {});
    const ui = createTerminal(session, {});
    ui.press('3'); // 1=Inbox, 2=Work, 3=All (groupBy: 'Team')
    ui.press('g');
    const rows = drawerRows(ui.frame({width:118, height:40, now:T0}));
    assert.deepEqual(rows.map(r => r.replace(/^› /, '')), ['table', 'group by state', 'group by status', 'group by owner', 'group by team current']);
    assert.equal(rows.find(r => r.startsWith('›')), '› group by team current');
  });
});

test('terminal: layout drawer frames keep the cell budget at 24–160 cells', async () => {
  const scripts = [
    [['g']], [['g', 'down', 'down', 'down', 'enter']], [['g', '1', 'g']]
  ];
  for (const [keys] of scripts) {
    const t = await boot();
    await t.press(...keys);
    await settle(); await settle();
    for (const width of [24, 32, 40, 54, 80, 96, 118, 160]) for (const height of [8, 12, 24, 40]) {
      const frame = t.ui.frame({width, height, now:T0});
      const lines = frame.split('\n');
      assert.equal(lines.length, height, keys.join(' ') + ' ' + width + 'x' + height);
      for (const line of lines) assert.ok(cells(line) <= width, keys.join(' ') + ' ' + width + ': ' + line);
    }
  }
});
