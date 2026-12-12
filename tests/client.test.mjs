import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  views, localActions, projectRecord, composeRecord, createClient, connect
} from '../dist/client.js';

// ---------------------------------------------------------------------------
// Generic fixtures (domain vocabulary deliberately unrelated to any example app)
// ---------------------------------------------------------------------------

const ontology = Object.freeze({
  failed: 'error', held: 'blocked', active: 'working', complete: 'done', parked: 'idle'
});

const rec = (id, status, extra = {}) =>
  ({ id, version: 1, title: 'Item ' + id, kind: 'task', status, ...extra });

// Records are listed out of severity order on purpose.
function fixture(revision = 1, edit = r => r, lenses) {
  const records = [
    rec('d4', 'complete'),
    rec('e5', 'parked'),
    rec('c3', 'active'),
    rec('b2', 'held', { attention: true, actions: [
      { id: 'approve', label: 'Grant access', confirm: 'Grant access to the archive?' },
      { id: 'reject', label: 'Reject' }
    ] }),
    rec('a1', 'failed', {
      attention: true, tags: ['north'],
      facts: [['Owner', 'Kim'], ['Size', 4096]],
      blocks: [{ type: 'comparison', title: 'Checksum', text: 'Replay mismatch',
        rows: [['Expected', 'abc123'], ['Observed', 'abc124']] }],
      actions: [{ id: 'retry', label: 'Retry' }]
    }),
    rec('w1', 'parked', { kind: 'agent', title: 'Worker one' })
  ];
  return {
    revision, ontology, records: records.map(edit).filter(Boolean),
    lenses: lenses ?? [{ id: 'batch', label: 'Batch', ids: ['a1', 'c3', 'd4'],
      metrics: [{ id: 'big', label: 'Large items', value: 2, ids: ['a1', 'd4'] }] }]
  };
}

const ids = view => view.rows.map(r => r.id);
const flush = () => new Promise(resolve => setImmediate(resolve));

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

// Transport double: every snapshot() call is held until the test settles it.
function manualApi() {
  const pending = [], invokes = [], listeners = new Set();
  return {
    pending, invokes, listeners,
    onInvoke: () => { throw Error('no invoke handler'); },
    snapshot() { const d = deferred(); pending.push(d); return d.promise; },
    invoke(request) { invokes.push(request); return this.onInvoke(request); },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    emit(revision) { for (const fn of [...listeners]) fn(revision); },
    resolve(i, value) { pending[i].resolve(value); },
    reject(i, error) { pending[i].reject(error); }
  };
}

async function connected(onChange = () => {}, failed) {
  const api = manualApi();
  const revisions = [];
  const pending = connect(api, view => { revisions.push(view.revision); onChange(view); }, failed);
  await flush();
  api.resolve(0, fixture(1));
  const conn = await pending;
  return { api, conn, revisions };
}

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------

test('exports built-in views and local actions', () => {
  assert.deepEqual(views.map(v => v.id), ['inbox', 'agents']);
  assert.deepEqual(localActions.map(a => a.id),
    ['search', 'filter', 'groups', 'table', 'next', 'previous', 'close', 'clear']);
  for (const a of localActions) assert.equal(typeof a.label, 'string');
});

// ---------------------------------------------------------------------------
// Ontology projection
// ---------------------------------------------------------------------------

describe('projectRecord', () => {
  test('maps domain status through the ontology without mutating the source', () => {
    const source = rec('x', 'held');
    const projected = projectRecord(source, ontology);
    assert.equal(projected.signal, 'blocked');
    assert.equal(projected.status, 'held');
    assert.equal('signal' in source, false);
  });

  test('explicit signal wins over status', () => {
    assert.equal(projectRecord({ ...rec('x', 'failed'), signal: 'idle' }, ontology).signal, 'idle');
  });

  test('canonical status passes through without an ontology', () => {
    for (const s of ['error', 'blocked', 'working', 'done', 'idle'])
      assert.equal(projectRecord(rec('x', s)).signal, s);
  });

  test('unknown failures are never defaulted to idle', () => {
    assert.throws(() => projectRecord(rec('x', 'mystery'), ontology), /Unmapped signal for x/);
    assert.throws(() => projectRecord(rec('x', undefined), ontology), /Unmapped signal/);
  });

  test('prototype keys are not treated as ontology entries', () => {
    for (const status of ['constructor', 'toString', '__proto__', 'hasOwnProperty'])
      assert.throws(() => projectRecord(rec('x', status), ontology), /Unmapped signal/);
  });

  test('ontology entries and explicit signals must be canonical', () => {
    assert.throws(() => projectRecord(rec('x', 'held'), { held: 'Pending' }), /Unmapped signal/);
    assert.throws(() => projectRecord({ ...rec('x', 'held'), signal: 'In progress' }, ontology),
      /Unmapped signal/);
  });

  test('client applies the snapshot ontology and signal overrides', () => {
    const client = createClient(fixture(1, r => r.id === 'a1' ? { ...r, signal: 'idle' } : r));
    client.dispatch('lens', 'batch');
    const byId = Object.fromEntries(client.read().rows.map(r => [r.id, r.signal]));
    assert.deepEqual(byId, { a1: 'idle', c3: 'working', d4: 'done' });
    assert.deepEqual(ids(client.read()), ['c3', 'd4', 'a1']);
  });
});

// ---------------------------------------------------------------------------
// Snapshot acceptance, stale updates, validation
// ---------------------------------------------------------------------------

describe('accept', () => {
  test('initial read opens the inbox in severity order', () => {
    const view = createClient(fixture(1)).read();
    assert.equal(view.revision, 1);
    assert.equal(view.lens, 'inbox');
    assert.equal(view.title, 'Inbox');
    assert.equal(view.layout, 'groups');
    assert.equal(view.selected, null);
    assert.equal(view.record, null);
    assert.deepEqual(ids(view), ['a1', 'b2']);
  });

  test('stale and duplicate revisions are discarded', () => {
    const client = createClient(fixture(5));
    const before = client.read();
    assert.equal(client.accept(fixture(5, r => ({ ...r, attention: true }))), false);
    assert.equal(client.accept(fixture(4, r => ({ ...r, attention: true }))), false);
    assert.deepEqual(client.read(), before);
    assert.equal(client.accept(fixture(6, r => ({ ...r, attention: true }))), true);
    assert.equal(client.read().revision, 6);
    assert.equal(client.read().rows.length, 6);
  });

  test('revision zero is valid for the first snapshot', () => {
    assert.equal(createClient(fixture(0)).read().revision, 0);
  });

  test('invalid revisions throw', () => {
    const client = createClient(fixture(1));
    for (const revision of [-1, 1.5, '2', NaN, undefined, Number.MAX_SAFE_INTEGER + 1])
      assert.throws(() => client.accept({ ...fixture(2), revision }), /Invalid snapshot revision/);
    assert.throws(() => createClient({ ...fixture(1), revision: -1 }), /Invalid snapshot revision/);
  });

  test('a rejected snapshot leaves state and revision untouched', () => {
    const client = createClient(fixture(1));
    client.dispatch('inspect', 'a1');
    const before = client.read();
    assert.throws(() => client.accept(fixture(2, r => r.id === 'c3' ? { ...r, status: 'mystery' } : r)),
      /Unmapped signal for c3/);
    assert.deepEqual(client.read(), before);
    // The revision was not consumed by the failed attempt.
    assert.equal(client.accept(fixture(2)), true);
  });

  test('structural validation', () => {
    const client = createClient(fixture(1));
    const cases = [
      [fixture(2, r => r.id === 'e5' ? { ...r, id: 'd4' } : r), /duplicate record id: d4/],
      [fixture(2, r => r.id === 'e5' ? { ...r, id: '' } : r), /Missing or duplicate record id/],
      [fixture(2, r => r.id === 'e5' ? { ...r, id: 7 } : r), /Missing or duplicate record id/],
      [fixture(2, r => r.id === 'b2'
        ? { ...r, actions: [{ id: 'x', label: 'X' }, { id: 'x', label: 'Y' }] } : r), /duplicate action id: x/],
      [fixture(2, r => r.id === 'a1' ? { ...r, version: undefined } : r), /Missing target version/],
      [fixture(2, r => r.id === 'a1' ? { ...r, version: 1.5 } : r), /Missing target version/],
      [fixture(2, r => r, [{ id: 'results', label: 'R', ids: [] }]), /Reserved lens: results/],
      [fixture(2, r => r, [{ id: 'inbox', label: 'Mine', ids: [] }]), /duplicate lens id: inbox/],
      [fixture(2, r => r, [{ id: 'q', label: 'Q', ids: [],
        metrics: [{ id: 'm', label: 'M', value: 1, ids: [] }, { id: 'm', label: 'N', value: 2, ids: [] }] }]),
        /duplicate metric id: m/]
    ];
    for (const [snapshot, error] of cases) assert.throws(() => client.accept(snapshot), error);
    assert.equal(client.read().revision, 1);
  });

  test('records without actions do not need a version', () => {
    const client = createClient(fixture(1, r => r.id === 'e5' ? { ...r, version: undefined } : r));
    assert.equal(client.read().revision, 1);
  });

  test('a removed lens returns to the inbox; a removed metric is cleared', () => {
    const client = createClient(fixture(1));
    client.dispatch('lens', 'batch');
    client.dispatch('metric', 'big');
    client.accept(fixture(2, r => r, [{ id: 'batch', label: 'Batch', ids: ['a1', 'c3', 'd4'] }]));
    assert.equal(client.read().lens, 'batch');
    assert.equal(client.read().metric, null);
    assert.deepEqual(ids(client.read()), ['a1', 'c3', 'd4']);

    client.accept(fixture(3, r => r, []));
    assert.equal(client.read().lens, 'inbox');
    assert.deepEqual(ids(client.read()), ['a1', 'b2']);
  });
});

// ---------------------------------------------------------------------------
// Lenses, metrics, signals, filters
// ---------------------------------------------------------------------------

describe('dispatch', () => {
  test('lens list carries member counts for views and custom lenses', () => {
    const counts = Object.fromEntries(createClient(fixture(1)).read().lenses.map(l => [l.id, l.count]));
    assert.deepEqual(counts, { inbox: 2, agents: 1, batch: 3 });
  });

  test('built-in agents view selects agent records', () => {
    const client = createClient(fixture(1));
    assert.deepEqual(ids(client.dispatch('lens', 'agents')), ['w1']);
    assert.equal(client.read().title, 'Agents');
  });

  test('custom lens rows are severity ordered with stable ties', () => {
    const client = createClient(fixture(1, r => r, [{ id: 'all', label: 'All', ids: ['w1', 'e5', 'd4', 'c3', 'b2', 'a1'] }]));
    assert.deepEqual(ids(client.dispatch('lens', 'all')), ['a1', 'b2', 'c3', 'd4', 'e5', 'w1']);
  });

  test('unknown lens, metric, signal and action throw', () => {
    const client = createClient(fixture(1));
    assert.throws(() => client.dispatch('lens', 'nope'), /Unknown lens/);
    assert.throws(() => client.dispatch('lens', 'results'), /Unknown lens/);
    assert.throws(() => client.dispatch('metric', 'big'), /Unknown metric/); // not on inbox
    assert.throws(() => client.dispatch('signal', 'Pending'), /Invalid signal/);
    assert.throws(() => client.dispatch('explode'), /Unknown client action: explode/);
  });

  test('metric narrows the lens and resets the signal filter', () => {
    const client = createClient(fixture(1));
    client.dispatch('lens', 'batch');
    client.dispatch('signal', 'working');
    const view = client.dispatch('metric', 'big');
    assert.equal(view.signal, null);
    assert.equal(view.metric, 'big');
    assert.deepEqual(ids(view), ['a1', 'd4']);
    assert.deepEqual(view.metrics.map(m => m.id), ['big']);
    assert.equal(client.dispatch('metric', null).metric, null);
  });

  test('signal filter keeps the ledger whole', () => {
    const client = createClient(fixture(1));
    client.dispatch('lens', 'batch');
    const view = client.dispatch('signal', 'working');
    assert.deepEqual(ids(view), ['c3']);
    assert.deepEqual(view.ledger.map(s => [s.key, s.count]),
      [['all', 3], ['error', 1], ['working', 1], ['done', 1]]);
  });

  test('text filter, clear and layout', () => {
    const client = createClient(fixture(1));
    client.dispatch('lens', 'batch');
    client.dispatch('metric', 'big');
    assert.deepEqual(ids(client.dispatch('filter', 'CHECKSUM')), ['a1']);
    const cleared = client.dispatch('clear');
    assert.deepEqual([cleared.filter, cleared.metric, cleared.signal], ['', null, null]);
    assert.deepEqual(ids(cleared), ['a1', 'c3', 'd4']);
    assert.equal(client.dispatch('table').layout, 'table');
    assert.equal(client.dispatch('groups').layout, 'groups');
  });

  test('switching lens resets filters and selection', () => {
    const client = createClient(fixture(1));
    client.dispatch('inspect', 'a1');
    client.dispatch('filter', 'item');
    const view = client.dispatch('lens', 'batch');
    assert.deepEqual([view.filter, view.selected, view.metric, view.signal], ['', null, null, null]);
  });
});

// ---------------------------------------------------------------------------
// Selection and targeting
// ---------------------------------------------------------------------------

describe('selection and targeting', () => {
  test('inspect only accepts records inside the current lens', () => {
    const client = createClient(fixture(1));
    assert.throws(() => client.dispatch('inspect', 'c3'), /Record outside lens/);
    const view = client.dispatch('inspect', 'b2');
    assert.equal(view.selected, 'b2');
    assert.equal(view.record.id, 'b2');
    assert.equal(view.record.signal, 'blocked');
  });

  test('next and previous step within visible rows and clamp at the ends', () => {
    const client = createClient(fixture(1));
    assert.equal(client.dispatch('previous').selected, 'a1');
    assert.equal(client.dispatch('close').selected, null);
    assert.equal(client.dispatch('next').selected, 'a1');
    assert.equal(client.dispatch('next').selected, 'b2');
    assert.equal(client.dispatch('next').selected, 'b2');
    assert.equal(client.dispatch('previous').selected, 'a1');
    assert.equal(client.dispatch('previous').selected, 'a1');
  });

  test('selection is dropped when a filter hides it', () => {
    const client = createClient(fixture(1));
    client.dispatch('lens', 'batch');
    client.dispatch('inspect', 'c3');
    const view = client.dispatch('filter', 'checksum');
    assert.equal(view.selected, null);
    assert.equal(view.record, null);
  });

  test('selection is dropped when a newer snapshot moves the record out of the lens', () => {
    const client = createClient(fixture(1));
    client.dispatch('inspect', 'b2');
    client.accept(fixture(2, r => r.id === 'b2' ? { ...r, attention: false } : r));
    assert.equal(client.read().selected, null);
    assert.deepEqual(ids(client.read()), ['a1']);
  });

  test('selection survives a newer snapshot when the record stays in the lens', () => {
    const client = createClient(fixture(1));
    client.dispatch('inspect', 'b2');
    client.accept(fixture(2, r => r.id === 'b2' ? { ...r, version: 2, title: 'Renamed' } : r));
    assert.equal(client.read().record.title, 'Renamed');
  });

  test('prepare binds to the selected record and its current version', () => {
    const client = createClient(fixture(1));
    assert.throws(() => client.prepare('retry'), /no longer available/);
    client.dispatch('inspect', 'a1');
    assert.deepEqual(client.prepare('retry'), { id: 'retry', label: 'Retry', target: 'a1', version: 1 });
    assert.throws(() => client.prepare('approve'), /no longer available/);
  });

  test('prepare honours an explicit target regardless of selection', () => {
    const client = createClient(fixture(1));
    client.dispatch('inspect', 'a1');
    assert.deepEqual(client.prepare('approve', 'b2', 1), {
      id: 'approve', label: 'Grant access', confirm: 'Grant access to the archive?', target: 'b2', version: 1
    });
    assert.throws(() => client.prepare('retry', 'missing', 1), /no longer available/);
  });

  test('prepare rejects stale versions', () => {
    const client = createClient(fixture(1));
    assert.throws(() => client.prepare('retry', 'a1', 0), /no longer available/);
    client.accept(fixture(2, r => r.id === 'a1' ? { ...r, version: 2 } : r));
    assert.throws(() => client.prepare('retry', 'a1', 1), /no longer available/);
    assert.equal(client.prepare('retry', 'a1').version, 2);
  });
});

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

describe('search', () => {
  test('global search reaches nested block rows', () => {
    const client = createClient(fixture(1));
    const view = client.dispatch('search', '  abc124 ');
    assert.equal(view.lens, 'results');
    assert.equal(view.title, 'Results');
    assert.equal(view.search, 'abc124');
    assert.deepEqual(view.metrics, []);
    assert.deepEqual(ids(view), ['a1']);
  });

  test('numeric fact values, tags, block titles and action labels are indexed', () => {
    const client = createClient(fixture(1));
    assert.deepEqual(ids(client.dispatch('search', '4096')), ['a1']);
    assert.deepEqual(ids(client.dispatch('search', 'north')), ['a1']);
    assert.deepEqual(ids(client.dispatch('search', 'replay mismatch')), ['a1']);
    assert.deepEqual(ids(client.dispatch('search', 'grant')), ['b2']);
  });

  test('terms are case-insensitive and all must match', () => {
    const client = createClient(fixture(1));
    assert.deepEqual(ids(client.dispatch('search', 'CHECKSUM kim')), ['a1']);
    assert.deepEqual(ids(client.dispatch('search', 'checksum nobody')), []);
  });

  test('results are re-evaluated against newer snapshots', () => {
    const client = createClient(fixture(1));
    client.dispatch('search', 'abc124');
    client.accept({ ...fixture(2), records: [...fixture(2).records, rec('f6', 'parked', { tags: ['ABC124'] })] });
    const view = client.read();
    assert.equal(view.lens, 'results');
    assert.deepEqual(ids(view), ['a1', 'f6']);
  });

  test('search entries cover lenses, records, targeted actions and local actions in order', () => {
    const client = createClient(fixture(1));
    assert.deepEqual(client.search('batch'), [{ type: 'lens', id: 'batch', label: 'Batch' }]);
    assert.deepEqual(client.search('filter'), [
      { type: 'local', id: 'filter', label: 'Filter this view' },
      { type: 'local', id: 'clear', label: 'Clear filters' }
    ]);
    assert.deepEqual(client.search('b2 reject'), [
      { type: 'record', id: 'b2', label: 'Item b2' },
      { type: 'action', id: 'reject', label: 'Reject', target: 'b2', version: 1 }
    ]);
  });

  test('action entries are only offered for the record that owns them', () => {
    const client = createClient(fixture(1));
    assert.equal(client.search('a1 reject').some(e => e.type === 'action'), false);
    const retry = client.search('retry').filter(e => e.type === 'action');
    assert.deepEqual(retry, [{ type: 'action', id: 'retry', label: 'Retry', target: 'a1', version: 1 }]);
  });
});

// ---------------------------------------------------------------------------
// Composition
// ---------------------------------------------------------------------------

describe('composeRecord', () => {
  test('orders evidence: identity, four facts, gate, then sections', () => {
    const facts = [['A', 1], ['B', 'two'], ['C', 3], ['D', 4], ['E', 5], ['F', 'six']];
    const blocks = [
      { type: 'decision', title: 'Lead', text: 'Choose' },
      { type: 'trace', title: 'Timing', rows: [['Load', 12]] },
      { type: 'links', title: 'Related', rows: [['x', 'y']] }
    ];
    const actions = [{ id: 'go', label: 'Go' }];
    const history = [['System', 'Created']];
    const record = projectRecord(rec('z', 'held', { subtitle: 'Sub', facts, blocks, actions, history }), ontology);
    const composed = composeRecord(record);
    assert.deepEqual(composed.header, { id: 'z', version: 1 });
    assert.deepEqual(composed.identity, { signal: 'blocked', status: 'held', title: 'Item z', subtitle: 'Sub' });
    assert.deepEqual(composed.facts, facts.slice(0, 4));
    assert.deepEqual(composed.gate, { lead: blocks[0], actions });
    assert.deepEqual(composed.sections, [
      blocks[1], blocks[2],
      { type: 'facts', title: 'Details', rows: facts.slice(4) },
      { type: 'history', title: 'Activity', rows: history }
    ]);
  });

  test('sparse records compose without empty sections', () => {
    const composed = composeRecord({ id: 'y' });
    assert.deepEqual(composed.facts, []);
    assert.deepEqual(composed.gate, { lead: undefined, actions: [] });
    assert.deepEqual(composed.sections, []);
  });
});

// ---------------------------------------------------------------------------
// connect: async subscriptions, races, stale replies, invocation
// ---------------------------------------------------------------------------

describe('connect', () => {
  test('publishes the first snapshot and exposes the client', async () => {
    const { conn, revisions, api } = await connected();
    assert.deepEqual(revisions, [1]);
    assert.equal(conn.client.read().revision, 1);
    assert.equal(api.pending.length, 1);
    assert.equal(api.listeners.size, 1);
  });

  test('works without a subscribe stream and with synchronous snapshots', async () => {
    const seen = [];
    const conn = await connect({ snapshot: () => fixture(3), invoke: () => fixture(4) }, v => seen.push(v.revision));
    assert.deepEqual(seen, [3]);
    await conn.invoke({ id: 'retry', target: 'a1', version: 1 });
    assert.deepEqual(seen, [3, 4]);
    conn.close();
  });

  test('invalidations during the initial load trigger exactly one follow-up fetch', async () => {
    const api = manualApi();
    const revisions = [];
    const pending = connect(api, v => revisions.push(v.revision));
    await flush();
    api.emit(2); api.emit(3); api.emit(4);
    api.resolve(0, fixture(1));
    await flush();
    assert.equal(api.pending.length, 2);
    api.resolve(1, fixture(4));
    const conn = await pending;
    assert.deepEqual(revisions, [1, 4]);
    assert.equal(conn.client.read().revision, 4);
    assert.equal(api.pending.length, 2);
  });

  test('bursts of invalidations coalesce and stale hints are ignored', async () => {
    const { api, revisions } = await connected();
    api.emit(2);
    await flush();
    assert.equal(api.pending.length, 2);
    api.emit(3); api.emit(4); api.emit(5);
    await flush();
    assert.equal(api.pending.length, 2, 'no parallel fetch while one is in flight');
    api.resolve(1, fixture(3));
    await flush();
    assert.equal(api.pending.length, 3, 'one trailing fetch for the whole burst');
    api.resolve(2, fixture(5));
    await flush();
    assert.deepEqual(revisions, [1, 3, 5]);
    api.emit(5); api.emit(2);
    await flush();
    assert.equal(api.pending.length, 3, 'hints at or below the applied revision do not fetch');
  });

  test('a late snapshot reply cannot roll back a newer invoke result', async () => {
    const { api, conn, revisions } = await connected();
    api.emit(2);
    await flush();
    assert.equal(api.pending.length, 2);
    api.onInvoke = () => fixture(5, r => r.id === 'a1' ? { ...r, version: 2 } : r);
    await conn.invoke({ id: 'retry', target: 'a1', version: 1 });
    assert.deepEqual(revisions, [1, 5]);
    api.resolve(1, fixture(3));
    await flush();
    assert.deepEqual(revisions, [1, 5]);
    assert.equal(conn.client.read().revision, 5);
    assert.equal(conn.client.prepare('retry', 'a1').version, 2);
  });

  test('identical-revision replies do not republish', async () => {
    const { api, conn, revisions } = await connected();
    const refreshing = conn.refresh();
    api.resolve(1, fixture(1));
    await refreshing;
    assert.deepEqual(revisions, [1]);
  });

  test('invoke targets the action target, not the current selection', async () => {
    const { api, conn, revisions } = await connected();
    conn.client.dispatch('inspect', 'a1');
    api.onInvoke = () => fixture(2);
    const entry = conn.client.search('b2 reject').find(e => e.type === 'action');
    await conn.invoke(entry);
    assert.deepEqual(api.invokes, [{ id: 'reject', target: 'b2', version: 1, confirmed: false }]);
    assert.deepEqual(revisions, [1, 2]);
    assert.equal(conn.client.read().selected, 'a1');
  });

  test('invoke without a target uses the selected record', async () => {
    const { api, conn } = await connected();
    conn.client.dispatch('inspect', 'a1');
    api.onInvoke = () => fixture(2);
    await conn.invoke({ id: 'retry' });
    assert.deepEqual(api.invokes, [{ id: 'retry', target: 'a1', version: 1, confirmed: false }]);
  });

  test('confirmation is required before a guarded mutation is sent', async () => {
    const { api, conn } = await connected();
    api.onInvoke = () => fixture(2);
    const ref = { id: 'approve', target: 'b2', version: 1 };
    await assert.rejects(conn.invoke(ref), /Confirmation required/);
    await assert.rejects(conn.invoke(ref, 'yes'), /Confirmation required/);
    assert.equal(api.invokes.length, 0);
    await conn.invoke(ref, true);
    assert.deepEqual(api.invokes, [{ id: 'approve', target: 'b2', version: 1, confirmed: true }]);
  });

  test('stale or foreign targets are rejected locally and never sent', async () => {
    const { api, conn } = await connected();
    await assert.rejects(conn.invoke({ id: 'retry', target: 'a1', version: 0 }), /no longer available/);
    await assert.rejects(conn.invoke({ id: 'retry', target: 'b2', version: 1 }), /no longer available/);
    await assert.rejects(conn.invoke({ id: 'retry', target: 'gone', version: 1 }), /no longer available/);
    assert.equal(api.invokes.length, 0);
  });

  test('a failed mutation refreshes once, rethrows and is never retried', async () => {
    const { api, conn, revisions } = await connected();
    api.onInvoke = () => Promise.reject(Error('conflict'));
    const invoking = conn.invoke({ id: 'retry', target: 'a1', version: 1 });
    await flush();
    assert.equal(api.pending.length, 2, 'refresh after failure');
    api.resolve(1, fixture(2, r => r.id === 'a1' ? { ...r, version: 2 } : r));
    await assert.rejects(invoking, /conflict/);
    assert.equal(api.invokes.length, 1);
    assert.deepEqual(revisions, [1, 2]);
    assert.throws(() => conn.client.prepare('retry', 'a1', 1), /no longer available/);
  });

  test('subscription fetch errors go to the failed callback and do not wedge refresh', async () => {
    const errors = [];
    const { api, revisions } = await connected(undefined, e => errors.push(e.message));
    api.emit(2);
    await flush();
    api.reject(1, Error('offline'));
    await flush();
    assert.deepEqual(errors, ['offline']);
    api.emit(2);
    await flush();
    assert.equal(api.pending.length, 3);
    api.resolve(2, fixture(2));
    await flush();
    assert.deepEqual(revisions, [1, 2]);
  });

  test('initial failure unsubscribes and rejects', async () => {
    const api = manualApi();
    const pending = connect(api, () => assert.fail('should not publish'));
    await flush();
    assert.equal(api.listeners.size, 1);
    api.reject(0, Error('down'));
    await assert.rejects(pending, /down/);
    assert.equal(api.listeners.size, 0);
  });

  test('close unsubscribes and drops in-flight replies', async () => {
    const { api, conn, revisions } = await connected();
    api.emit(2);
    await flush();
    conn.close();
    assert.equal(api.listeners.size, 0);
    api.resolve(1, fixture(2));
    await flush();
    assert.deepEqual(revisions, [1]);
    await conn.refresh(9);
    assert.equal(api.pending.length, 2);
  });
});
