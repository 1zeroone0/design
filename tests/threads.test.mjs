// Group by, newly created record focus, and participant chat: in the headless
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
const codeOf = fn => { try { fn(); } catch (e) { return e.code; } assert.fail('expected a rejection'); };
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
    participants:[{id:'Operator', kind:'human', state:'idle', you:true, chat:[]},
      {id:'atlas', kind:'agent', state:'blocked', chat:[]}, {id:'echo', kind:'agent', state:'working', chat:[]}],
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
// Composition and lint: owning, participants, workspace thread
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

describe('lint: participants and workspace thread', () => {
  const to = {name:'to', label:'To', type:'choice', options:[{value:'atlas', label:'atlas'}]};
  const text = {name:'text', label:'Message', type:'text'};
  const about = {name:'about', label:'About', type:'text', required:false};
  const sayOp = (extra = {}) => ({id:'say', label:'Message', thread:true, input:[to, text, about], ...extra});

  test('participant states must be canonical and chat entries must carry an author', () => {
    const bad = lintSnapshot({revision:1, records:[], participants:[
      {id:'atlas', kind:'agent', state:'waiting', chat:[{at:1, text:'No author', rev:2}]},
      {id:'echo', kind:'agent', state:'working', chat:[{at:1, by:'echo', kind:'agent', text:'Hi', rev:2}, ['Operator', 'Hello']]}]});
    assert.deepEqual(bad.map(f => [f.id, f.rule]), [['atlas', 'participant'], ['atlas', 'chat']]);
    assert.match(bad[1].fix, /no author/);
  });

  test('one workspace thread taking to (choice) and text (text) with no confirmation is clean', () => {
    assert.deepEqual(lintSnapshot({revision:1, records:[], actions:[sayOp()]}), []);
  });

  test('duplicate or malformed workspace thread operations fail lint', () => {
    const dup = lintSnapshot({revision:1, records:[], actions:[sayOp(), sayOp({id:'say.again'})]}).filter(f => f.rule === 'thread');
    assert.deepEqual(dup.map(f => [f.id, f.rule]), [['workspace', 'thread']]);
    for (const [why, action] of [
      ['a confirmation', sayOp({confirm:'Send it?'})],
      ['no input', sayOp({input:undefined})],
      ['missing to choice', sayOp({input:[text]})],
      ['non-choice to', sayOp({input:[{name:'to', label:'To', type:'text'}, text]})],
      ['non-text message', sayOp({input:[to, {name:'text', label:'Message', type:'number'}]})]
    ]) {
      const found = lintSnapshot({revision:1, records:[], actions:[action]}).filter(f => f.rule === 'thread');
      assert.deepEqual(found.map(f => f.rule), ['thread'], why);
    }
  });

  test('m is reserved for messaging', () => {
    assert.ok(RESERVED_KEYS.includes('m'));
    assert.deepEqual(lintSnapshot({revision:1, records:[], actions:[{id:'make', label:'Make one', key:'m'}]}).map(f => f.rule), ['key']);
  });
});

// ---------------------------------------------------------------------------
// Headless client: participant chat changes & since(after)
// ---------------------------------------------------------------------------

describe('client: participants and chat', () => {
  const say = (core, to, text, by = 'Operator', about) =>
    core.invoke({id:'say', target:null, input:{to, text, ...(about ? {about} : {})}}, by);
  const fields = c => (({id, type, by, kind, text, about, at, mine, own}) => ({id, type, by, kind, text, about, at, mine, own}))(c);

  test('changes: new participant is joined; chat growth is said with the latest turn', () => {
    let now = T0;
    const core = relayCore({clock:() => now});
    const c = createClient(core.snapshot());
    core.snapshot('nova');
    c.accept(core.snapshot());
    assert.deepEqual(c.read().changes, [{id:'nova', type:'joined', kind:'agent', signal:'idle', own:false}]);

    now += 1000; say(core, 'atlas', 'Can you look?', 'Operator', 'RUN-184');
    now += 1000; say(core, 'Operator', 'Found the gap.', 'atlas', 'RUN-184');
    c.accept(core.snapshot());
    assert.deepEqual(c.read().changes.map(fields),
      [{id:'atlas', type:'said', by:'atlas', kind:'agent', text:'Found the gap.', about:'RUN-184', at:T0 + 2000, mine:false, own:false}]);
    assert.equal(c.record('RUN-184').version, 1, 'speaking changes no record version');
    assert.deepEqual(c.participant('atlas').chat.map(m => m.text), ['Can you look?', 'Found the gap.']);
  });

  test('mine: said by this reader on any client; own: in this client\'s own reply', () => {
    const core = relayCore({clock:() => T0});
    const here = createClient(core.snapshot()), there = createClient(core.snapshot());
    const reply = say(core, 'atlas', 'On my way.');
    here.accept(reply, true);
    there.accept(reply);
    assert.deepEqual([here.read().changes.map(x => [x.id, x.type, x.mine, x.own]), there.read().changes.map(x => [x.id, x.type, x.mine, x.own])],
      [[['atlas', 'said', true, true]], [['atlas', 'said', true, false]]]);
    const atlas = createClient(core.snapshot('atlas'));
    say(core, 'Operator', 'Checking.', 'atlas');
    atlas.accept(core.snapshot('atlas'));
    assert.deepEqual(atlas.read().changes.map(x => [x.id, x.type, x.by, x.mine]), [['Operator', 'said', 'atlas', true]]);
  });

  test('a transition and something said in one snapshot are reported side by side', () => {
    const core = relayCore({clock:() => T0});
    const c = createClient(core.snapshot());
    say(core, 'Operator', 'Retrying now.', 'atlas', 'RUN-184');
    core.invoke({id:'run.retry', target:'RUN-184', version:1}, 'atlas');
    c.accept(core.snapshot());
    const summary = c.read().changes.map(x => [x.id, x.type, x.by, x.text]).sort();
    assert.deepEqual(summary, [['RUN-184', 'changed', 'atlas', 'Retry replay'], ['atlas', 'said', 'atlas', 'Retrying now.']]);
  });

  test('unchanged chat reports no said', () => {
    const core = relayCore({clock:() => T0});
    say(core, 'atlas', 'Earlier.');
    const c = createClient(core.snapshot());
    core.invoke({id:'run.retry', target:'RUN-184', version:1});
    c.accept(core.snapshot());
    assert.deepEqual(c.read().changes.map(x => [x.id, x.type]), [['RUN-184', 'changed']]);
  });

  test('since: transitions and what others said to this participant after N, marked said', () => {
    let now = T0;
    const core = relayCore({clock:() => now});
    now += 1000; say(core, 'atlas', 'Check the tail.', 'Operator', 'RUN-184');          // rev 2 (from Operator)
    now += 1000; core.invoke({id:'run.retry', target:'RUN-184', version:1}, 'atlas');   // rev 3 (transition)
    now += 1000; say(core, 'Operator', 'Retried.', 'atlas', 'RUN-184');                 // rev 4 (from atlas)
    const op = createClient(core.snapshot());
    assert.deepEqual(op.since(1).map(x => [x.id ?? null, x.by, x.text, x.about ?? null, x.rev, !!x.said]),
      [['RUN-184', 'atlas', 'Retry replay', null, 3, false], [null, 'atlas', 'Retried.', 'RUN-184', 4, true]]);
    assert.deepEqual(op.since(3).map(x => [x.by, x.said]), [['atlas', true]]);
    assert.deepEqual(op.since(4), []);
    assert.ok(op.since(1).filter(x => !x.said).every(x => !('said' in x)));
    // Atlas hears what Operator said to it at rev 2.
    const atlas = createClient(core.snapshot('atlas'));
    assert.deepEqual(atlas.since(1).filter(x => x.said).map(x => [x.by, x.text, x.about, x.rev]),
      [['Operator', 'Check the tail.', 'RUN-184', 2]]);
  });
});

// ---------------------------------------------------------------------------
// Kernel: say is private between two participants and never invalidates a confirm
// ---------------------------------------------------------------------------

describe('kernel: say', () => {
  const say = (core, input, by = 'Operator') => core.invoke({id:'say', target:null, input}, by);

  test('chat between two participants is private to them, validates input, and changes no record', () => {
    let now = T0;
    const core = relayCore({clock:() => now});
    const before = find(core.snapshot(), 'RUN-184');
    now += 60000;
    const first = say(core, {to:'atlas', text:'  Can you check the tail?  ', about:'RUN-184'});
    assert.equal(first.revision, 2);
    assert.deepEqual(person(first, 'atlas').chat, [{at:now, by:'Operator', kind:'human', text:'Can you check the tail?', about:'RUN-184', rev:2}]);
    assert.deepEqual([find(first, 'RUN-184').version, find(first, 'RUN-184').history], [before.version, before.history]);

    now += 60000;
    const second = say(core, {to:'Operator', text:'Checking now.', about:'RUN-184'}, 'atlas');
    assert.deepEqual(person(second, 'Operator').chat.map(m => [m.by, m.kind, m.text, m.about, m.rev]),
      [['Operator', 'human', 'Can you check the tail?', 'RUN-184', 2], ['atlas', 'agent', 'Checking now.', 'RUN-184', 3]], 'oldest first');
    // Echo does not see the conversation between Operator and atlas.
    assert.ok(core.snapshot('echo').participants.every(p => p.chat.length === 0));

    assert.equal(codeOf(() => say(core, {to:'atlas', text:'   '})), 'invalid_input', 'blank message');
    assert.equal(codeOf(() => say(core, {to:'Operator', text:'Hi'})), 'invalid_input', 'cannot message self');
    assert.equal(codeOf(() => say(core, {to:'ghost', text:'Hi'})), 'invalid_input', 'unknown participant');
    assert.equal(codeOf(() => say(core, {to:'atlas', text:'Hi', about:'RUN-999'})), 'invalid_input', 'unknown about record');
    assert.equal(codeOf(() => say(core, {to:'atlas', text:'Hi', extra:'x'})), 'invalid_input', 'unknown field');
    assert.equal(core.revision(), 3);
    assert.deepEqual(lintSnapshot(core.snapshot()), [], 'clean after conversation');
  });

  test('speaking does not invalidate a pending confirmation; a transition does', () => {
    const core = relayCore({clock:() => T0});
    const client = createClient(core.snapshot());
    const plan = client.prepare('run.allow', 'RUN-191');
    assert.ok(plan.confirm);
    say(core, {to:'Operator', text:'Holding on.', about:'RUN-191'}, 'atlas');
    client.accept(core.snapshot());
    assert.deepEqual(client.read().changes.map(c => [c.id, c.type]), [['atlas', 'said']]);
    assert.equal(client.prepare('run.allow', 'RUN-191', plan.version).version, plan.version);
    const done = core.invoke({id:plan.id, target:'RUN-191', version:plan.version, confirmed:true});
    assert.equal(find(done, 'RUN-191').version, plan.version + 1);

    const again = relayCore({clock:() => T0});
    const stale = createClient(again.snapshot()).prepare('run.allow', 'RUN-191');
    again.invoke({id:'run.take', target:'RUN-191', version:stale.version}, 'atlas');
    assert.equal(codeOf(() => again.invoke({id:stale.id, target:'RUN-191', version:stale.version, confirmed:true})), 'stale');
  });
});

// ---------------------------------------------------------------------------
// Host and MCP: connecting under any name joins and can speak
// ---------------------------------------------------------------------------

async function listening(server) {
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  return 'http://127.0.0.1:' + server.address().port;
}
const stop = server => { server.closeAllConnections(); server.close(); };
const post = (base, path, body) => fetch(base + path, {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)});

test('relayServer: a new participant joins by connecting to /<name>/api and can speak via say', async () => {
  const core = relayCore({clock:() => T0});
  const server = relayServer(core);
  const base = await listening(server);
  try {
    const nova = await (await fetch(base + '/nova/api')).json();
    assert.deepEqual(nova.principal, {id:'nova', label:'nova', kind:'agent'});
    assert.equal(person(nova, 'nova').you, true);
    const help = (await (await fetch(base + '/nova/api/help')).json()).operations.map(o => o.id);
    assert.ok(help.includes('say') && help.includes('report') && help.includes('run.take'));
    const said = await post(base, '/nova/api', {id:'say', target:null, input:{to:'Operator', text:'Ready when you are.', about:'RUN-184'}});
    assert.equal(said.status, 200);
    const op = await (await fetch(base + '/api')).json();
    assert.deepEqual(person(op, 'nova').chat, [{at:T0, by:'nova', kind:'agent', text:'Ready when you are.', about:'RUN-184', rev:3}]);
    assert.equal(find(op, 'RUN-184').version, 1, 'speaking keeps the version');
  } finally { stop(server); }
});

test('examples/relay/mcp.mjs connects under the named participant, speaks via relay_say, and waits for changes', async () => {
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
    const [said, reported, people] = await run(['echo'], [
      ['relay_say', {to:'Operator', text:'Echo here.'}],
      ['relay_report', {state:'working'}],
      ['relay_participants', {}]
    ]);
    assert.ok(!said.isError, said.content[0].text);
    assert.ok(!reported.isError, reported.content[0].text);
    const list = JSON.parse(people.content[0].text);
    assert.deepEqual(list.find(p => p.id === 'Operator').chat.map(({by, kind, text}) => ({by, kind, text})),
      [{by:'echo', kind:'agent', text:'Echo here.'}]);
    // Operator speaks to atlas and atlas retries RUN-184; atlas's wait sees both.
    core.invoke({id:'say', target:null, input:{to:'atlas', text:'Can you check the tail?', about:'RUN-184'}});
    core.invoke({id:'run.retry', target:'RUN-184', version:1}, 'atlas');
    const [wait] = await run([], [['relay_wait', {after:3}]]);
    assert.ok(!wait.isError, wait.content[0].text);
    const {revision, changes} = JSON.parse(wait.content[0].text);
    assert.equal(revision, 5);
    assert.deepEqual(changes.map(c => [c.id ?? null, c.by, c.text, c.about ?? null, c.rev, !!c.said]),
      [[null, 'Operator', 'Can you check the tail?', 'RUN-184', 4, true], ['RUN-184', 'atlas', 'Retry replay', null, 5, false]]);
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

describe('terminal: m messages the owner or asks whom', () => {
  test('chat with the owner sits apart from activity, and say is not a record action', async () => {
    const t = await boot();
    assert.equal(t.view().record.id, 'RUN-184');
    const frame = t.frame(118, 80);
    assert.match(frame, /│ chat with ◇ atlas  \[m\] message\s*$/m, 'the key is on the owner chat block');
    assert.match(frame, /│ activity\s*$/m, 'and not on activity');
    assert.ok(!/\[a\][^\n]*message/.test(frame), 'not on the [a] line');
    assert.match(lastLine(frame), /^\[a\] retry replay  \+4 /, 'five actions (including ownership ops), not say');
    await t.press('a');
    const drawer = t.frame().split('\n').filter(l => /^[› ] [A-Z]/.test(l)).map(l => l.slice(2).split(/\s{2,}/)[0]);
    assert.deepEqual(drawer, ['Retry replay', 'Take', 'Give…', 'Release', 'Ask for a decision…']);
  });

  test('m messages the open record\'s owner directly; turns show oldest first under chat with', async () => {
    const t = await boot();
    t.time.now = T0 + 60000;
    await t.press('m');
    assert.match(lastLine(t.frame()), /^› message +↵ message   esc cancel$/);
    await t.press(...'Look at the tail'.split(''), 'enter');
    const atlas = person(t.core.snapshot(), 'atlas');
    assert.deepEqual(atlas.chat, [{at:T0 + 60000, by:'Operator', kind:'human', text:'Look at the tail', about:'RUN-184', rev:2}]);
    assert.deepEqual([find(t.core.snapshot(), 'RUN-184').version, find(t.core.snapshot(), 'RUN-184').history.length], [1, 1], 'not a transition');
    t.core.invoke({id:'say', target:null, input:{to:'Operator', text:'On it.', about:'RUN-184'}}, 'atlas');
    await settle(); await settle();
    // Another participant's message arrives as a toast with their state stem and words.
    assert.match(lastLine(t.frame()), /^┃ ◇ atlas  On it\. /);
    const lines = t.frame(118, 80).split('\n').map(l => (l.split('│ ')[1] ?? '').trimEnd());
    const act = lines.indexOf('activity'), chat = lines.indexOf('chat with ◇ atlas  [m] message');
    assert.ok(act > 0 && chat > act, 'chat is its own block, after activity');
    assert.deepEqual(lines.slice(act + 1, chat), [lines[act + 1], ''], 'activity is one transition, then a gap');
    assert.match(lines[act + 1], /^System  Recorded mismatch/);
    assert.match(lines[chat + 1], /^Operator  Look at the tail +now$/, 'oldest first');
    assert.match(lines[chat + 2], /^◇ atlas  On it\. +now$/);
    assert.ok(!lines.slice(lines.indexOf('details'), chat).some(l => /Look at the tail|On it\./.test(l)), 'nothing said in a section');
  });

  test('without an owner (or when no record is open, or you own it), m asks whom', async () => {
    const t = await boot();
    await t.press('j', 'j');
    assert.equal(t.view().record.id, 'RUN-191');
    const pane = t.frame(118, 80).split('\n').map(l => (l.split('│ ')[1] ?? '').trimEnd());
    assert.ok(!pane.some(l => l.startsWith('chat with ')), 'unowned record has no owner chat block');
    await t.press('m');
    const drawer = t.frame();
    assert.ok(drawer.includes('message  to'), drawer);
    assert.match(drawer, /^› ┃ atlas +Waiting on the mismatch$/m);
    assert.match(drawer, /^  ╵ echo +Replaying the write log$/m);
    await t.press('down', 'enter', ...'Take a look'.split(''), 'enter');
    assert.deepEqual(person(t.core.snapshot(), 'echo').chat.map(({by, text, about}) => ({by, text, about})),
      [{by:'Operator', text:'Take a look', about:'RUN-191'}]);

    // With no record open, m also opens the choice drawer and sends without `about`.
    await t.press('escape', 'm');
    assert.equal(t.view().record, null);
    assert.ok(t.frame().includes('message  to'));
    await t.press('1', ...'General note'.split(''), 'enter');
    assert.deepEqual(person(t.core.snapshot(), 'atlas').chat.map(({by, text, about}) => ({by, text, about})),
      [{by:'Operator', text:'General note', about:undefined}]);

    // When the open record is owned by you, no chat block for self and m asks whom.
    const atlas = await boot('atlas');
    assert.equal(atlas.view().record.id, 'RUN-184');
    assert.ok(!atlas.frame(118, 80).includes('chat with '));
    await atlas.press('m');
    assert.ok(atlas.frame().includes('message  to'));
    assert.match(atlas.frame(), /^› ◦ Operator +idle$/m);
  });

  test('an empty message is not sent; when alone, m says nobody to message', async () => {
    const t = await boot();
    await t.press('m', ' ', 'enter');
    assert.match(lastLine(t.frame()), /message is required/);
    assert.equal(t.core.revision(), 1);

    const alone = {revision:1, now:T0, ontology,
      participants:[{id:'Operator', kind:'human', state:'idle', you:true, chat:[]}],
      records:[rec('r1', 'held', {attention:true})]};
    const session = await connect({snapshot:() => alone, invoke:() => { throw Error('no'); }}, () => {});
    const ui = createTerminal(session, {});
    ui.press('m');
    assert.match(lastLine(ui.frame({width:118, height:24, now:T0})), /^◦ nobody to message /);
  });
});

test('terminal: layout drawer and chat frames keep the cell budget at 24–160 cells', async () => {
  const scripts = [
    [['g']], [['g', 'down', 'down', 'down', 'enter']], [['g', '1', 'g']],
    [['m']], [['m', ...'a long message that will not fit a narrow pane'.split('')]],
    [['m', 'h', 'i', 'enter']], [['m', 'h', 'i', 'enter', 'enter']], [['j', 'j', 'm']],
    [['m', ...'first'.split(''), 'enter'], 'long']
  ];
  for (const [keys, long] of scripts) {
    const t = await boot();
    await t.press(...keys);
    if (long) for (let i = 0; i < 12; i++)
      t.core.invoke({id:'say', target:null, input:{to:i % 2 ? 'Operator' : 'atlas', text:'Turn ' + i + ': ' + 'a word that runs on '.repeat(i + 1) + '仮名テキスト', about:'RUN-184'}}, i % 2 ? 'atlas' : 'Operator');
    await settle(); await settle();
    for (const width of [24, 32, 40, 54, 80, 96, 118, 160]) for (const height of [8, 12, 24, 40]) {
      const frame = t.ui.frame({width, height, now:T0});
      const lines = frame.split('\n');
      assert.equal(lines.length, height, keys.join(' ') + ' ' + width + 'x' + height);
      for (const line of lines) assert.ok(cells(line) <= width, keys.join(' ') + ' ' + width + ': ' + line);
    }
  }
});
