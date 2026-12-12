import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  views, localActions, projectRecord, composeRecord, composeBlock, evidence, createClient, connect,
  checkInput, toEvent, formatAge, cell, lintSnapshot, toField, fieldsOf, fieldText, groupKey
} from '../dist/client.js';
import { createKernel } from '../examples/kernel.js';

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
    lenses: lenses ?? [{ id: 'batch', label: 'Batch', ids: ['a1', 'c3', 'd4'] }]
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
  assert.deepEqual(views, [{ id: 'inbox', label: 'Inbox' }]);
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
      [fixture(2, r => r, [{ id: 'batch', label: 'Batch', ids: [] }, { id: 'batch', label: 'Again', ids: [] }]), /duplicate lens id: batch/],
      [{ ...fixture(2), actions: [{ id: 'make', label: 'Make' }, { id: 'make', label: 'Again' }] }, /duplicate action id: make/]
    ];
    for (const [snapshot, error] of cases) assert.throws(() => client.accept(snapshot), error);
    assert.equal(client.read().revision, 1);
  });

  test('records without actions do not need a version', () => {
    const client = createClient(fixture(1, r => r.id === 'e5' ? { ...r, version: undefined } : r));
    assert.equal(client.read().revision, 1);
  });

  test('a removed lens returns to the inbox', () => {
    const client = createClient(fixture(1));
    client.dispatch('lens', 'batch');
    client.accept(fixture(2, r => r, [{ id: 'batch', label: 'Batch', ids: ['a1', 'c3', 'd4'] }]));
    assert.equal(client.read().lens, 'batch');
    assert.deepEqual(ids(client.read()), ['a1', 'c3', 'd4']);

    client.accept(fixture(3, r => r, []));
    assert.equal(client.read().lens, 'inbox');
    assert.deepEqual(ids(client.read()), ['a1', 'b2']);
  });
});

// ---------------------------------------------------------------------------
// Lenses, signals, filters
// ---------------------------------------------------------------------------

describe('dispatch', () => {
  test('lens list carries member counts for views and custom lenses', () => {
    const counts = Object.fromEntries(createClient(fixture(1)).read().lenses.map(l => [l.id, l.count]));
    assert.deepEqual(counts, { inbox: 2, batch: 3 });
  });

  test('custom lens rows are severity ordered with stable ties', () => {
    const client = createClient(fixture(1, r => r, [{ id: 'all', label: 'All', ids: ['w1', 'e5', 'd4', 'c3', 'b2', 'a1'] }]));
    assert.deepEqual(ids(client.dispatch('lens', 'all')), ['a1', 'b2', 'c3', 'd4', 'e5', 'w1']);
  });

  test('unknown lens, signal and action throw; metric is no longer an action', () => {
    const client = createClient(fixture(1));
    assert.throws(() => client.dispatch('lens', 'nope'), /Unknown lens/);
    assert.throws(() => client.dispatch('lens', 'results'), /Unknown lens/);
    assert.throws(() => client.dispatch('metric', 'big'), /Unknown client action: metric/);
    assert.throws(() => client.dispatch('signal', 'Pending'), /Invalid signal/);
    assert.throws(() => client.dispatch('explode'), /Unknown client action: explode/);
  });

  // A number worth a click is a lens of its own; the view carries no metrics.
  test('lens metrics in a snapshot are ignored and never reach the view', () => {
    const client = createClient(fixture(1, r => r, [{ id: 'batch', label: 'Batch', ids: ['a1', 'c3', 'd4'],
      metrics: [{ id: 'big', label: 'Large items', value: 2, ids: ['a1', 'd4'] }] }]));
    const view = client.dispatch('lens', 'batch');
    assert.equal('metrics' in view, false);
    assert.equal('metric' in view, false);
    assert.deepEqual(ids(view), ['a1', 'c3', 'd4']);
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
    client.dispatch('signal', 'error');
    assert.deepEqual(ids(client.dispatch('filter', 'CHECKSUM')), ['a1']);
    const cleared = client.dispatch('clear');
    assert.deepEqual([cleared.filter, cleared.signal], ['', null]);
    assert.deepEqual(ids(cleared), ['a1', 'c3', 'd4']);
    assert.equal(client.dispatch('table').layout, 'table');
    assert.equal(client.dispatch('groups').layout, 'groups');
  });

  test('switching lens resets filters and selection', () => {
    const client = createClient(fixture(1));
    client.dispatch('inspect', 'a1');
    client.dispatch('filter', 'item');
    const view = client.dispatch('lens', 'batch');
    assert.deepEqual([view.filter, view.selected, view.signal], ['', null, null]);
  });
});

// ---------------------------------------------------------------------------
// Selection and targeting
// ---------------------------------------------------------------------------

describe('selection and targeting', () => {
  test('inspect accepts any record in the snapshot without leaving the lens', () => {
    const client = createClient(fixture(1));
    assert.throws(() => client.dispatch('inspect', 'missing'), /Record not found/);
    const view = client.dispatch('inspect', 'b2');
    assert.equal(view.selected, 'b2');
    assert.equal(view.record.id, 'b2');
    assert.equal(view.record.signal, 'blocked');
    assert.equal(view.position, 1);
    assert.equal(view.detached, false);
    const outside = client.dispatch('inspect', 'c3');
    assert.equal(outside.lens, 'inbox');
    assert.deepEqual(ids(outside), ['a1', 'b2']);
    assert.equal(outside.record.id, 'c3');
    assert.equal(outside.position, -1);
    assert.equal(outside.detached, true);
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

  test('a remote change that moves the selected record out of the lens keeps it inspected and detached', () => {
    const client = createClient(fixture(1));
    client.dispatch('inspect', 'b2');
    client.accept(fixture(2, r => r.id === 'b2' ? { ...r, version: 2, attention: false, status: 'active' } : r));
    const view = client.read();
    assert.deepEqual(ids(view), ['a1']);
    assert.equal(view.selected, 'b2');
    assert.equal(view.record.id, 'b2');
    assert.equal(view.record.signal, 'working');
    assert.equal(view.detached, true);
    assert.equal(view.position, -1);
    // Stepping from a detached record re-enters the rows at the top.
    assert.equal(client.dispatch('next').selected, 'a1');
    assert.equal(client.read().detached, false);
  });

  test('a detached record re-attaches when it returns to the lens', () => {
    const client = createClient(fixture(1));
    client.dispatch('inspect', 'b2');
    client.accept(fixture(2, r => r.id === 'b2' ? { ...r, version: 2, attention: false } : r));
    assert.equal(client.read().detached, true);
    client.accept(fixture(3, r => r.id === 'b2' ? { ...r, version: 3 } : r));
    assert.equal(client.read().detached, false);
    assert.equal(client.read().position, 1);
  });

  test("the operator's own filter or signal closes a record it excludes", () => {
    for (const narrow of [
      c => c.dispatch('filter', 'checksum'),
      c => c.dispatch('signal', 'error')
    ]) {
      const client = createClient(fixture(1));
      client.dispatch('lens', 'batch');
      client.dispatch('inspect', 'c3');
      const view = narrow(client);
      assert.equal(view.selected, null);
      assert.equal(view.record, null);
    }
  });

  test('a narrowing that still includes the selected record keeps it', () => {
    const client = createClient(fixture(1));
    client.dispatch('lens', 'batch');
    client.dispatch('inspect', 'a1');
    assert.equal(client.dispatch('filter', 'checksum').selected, 'a1');
    assert.equal(client.dispatch('signal', 'error').selected, 'a1');
    assert.equal(client.dispatch('filter', 'kim').selected, 'a1');
  });

  // Only narrowing that excludes a record it was showing closes it. A record
  // already outside the rows stays through any filter or signal change.
  test('clearing a signal filter does not close a detached record', () => {
    const client = createClient(fixture(1));
    client.dispatch('signal', 'error');
    client.dispatch('inspect', 'c3');
    assert.equal(client.read().detached, true);
    assert.equal(client.dispatch('signal', null).selected, 'c3');
  });

  test('lost access: a record removed from the snapshot closes and is reported removed', () => {
    const client = createClient(fixture(1));
    client.dispatch('inspect', 'b2');
    client.accept(fixture(2, r => r.id === 'b2' ? null : r));
    const view = client.read();
    assert.equal(view.selected, null);
    assert.equal(view.record, null);
    assert.equal(view.detached, false);
    assert.deepEqual(view.changes.map(c => [c.id, c.type]), [['b2', 'removed']]);
    assert.throws(() => client.prepare('reject', 'b2', 1), /no longer available/);
    assert.equal(client.record('b2'), null);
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
    assert.equal('metrics' in view, false);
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
      { type: 'record', id: 'b2', label: 'Item b2', signal: 'blocked' },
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

// Evidence is rows: every block, whatever its type, becomes labelled rows.
describe('evidence and composeBlock', () => {
  test('built-in kinds are pure functions of the block', () => {
    assert.deepEqual(Object.keys(evidence).sort(), ['change', 'comparison', 'links', 'meter', 'trace']);
    const block = Object.freeze({ type: 'change', rows: Object.freeze([Object.freeze(['W', 'a', 'b'])]) });
    assert.deepEqual(evidence.change(block), evidence.change(block));
  });

  test('comparison: text first, then expected, observed and a strong difference', () => {
    assert.deepEqual(evidence.comparison({ type: 'comparison', text: 'One short.',
      rows: [['Source', '12,480'], ['Replay', '12,479'], ['Difference', '−1']] }), [
      { text: 'One short.' },
      { label: 'Source', value: '12,480', strong: false },
      { label: 'Replay', value: '12,479', strong: false },
      { label: 'Difference', value: '−1', strong: true }]);
  });

  test('meter: percent by default; a target row is strong and its track has next', () => {
    assert.deepEqual(evidence.meter({ type: 'meter', rows: [['Staging', 100], ['Production', 25, 50]] }), [
      { label: 'Staging', strong: false, value: '100%', track: { from: 0, to: 100 } },
      { label: 'Production', strong: true, value: '25% → 50%', track: { from: 0, to: 25, next: 50 } }]);
  });

  test('meter: max and unit belong to the block; the track is clamped to 0–100', () => {
    assert.deepEqual(evidence.meter({ type: 'meter', max: 200, unit: ' ms', rows: [['p95', 150], ['p99', 400], ['Floor', 'n/a']] }), [
      { label: 'p95', strong: false, value: '150 ms', track: { from: 0, to: 75 } },
      { label: 'p99', strong: false, value: '400 ms', track: { from: 0, to: 100 } },
      { label: 'Floor', strong: false, value: 'n/a ms', track: { from: 0, to: 0 } }]);
    assert.equal(evidence.meter({ rows: [['Empty', 5]], unit: '' })[0].value, '5', 'an empty unit is kept');
  });

  test('change: what, then from → to, strong', () => {
    assert.deepEqual(evidence.change({ type: 'change', rows: [['Replay window', '6 hours', '24 hours']] }),
      [{ label: 'Replay window', value: '6 hours → 24 hours', strong: true }]);
  });

  test('trace: each phase\'s track is its span of the whole, in order', () => {
    assert.deepEqual(evidence.trace({ type: 'trace', rows: [['Read', 10], ['Build', 30], ['Bad', -5], ['Compare', 60]] }), [
      { label: 'Read', value: 10, track: { from: 0, to: 10 } },
      { label: 'Build', value: 30, track: { from: 10, to: 40 } },
      { label: 'Bad', value: -5, track: { from: 40, to: 40 } },
      { label: 'Compare', value: 60, track: { from: 40, to: 100 } }]);
    assert.deepEqual(evidence.trace({ rows: [['Idle', 0]] }), [{ label: 'Idle', value: 0, track: { from: 0, to: 0 } }],
      'a zero total does not divide by zero');
  });

  test('links: {record, label}; the block text is not a row', () => {
    assert.deepEqual(evidence.links({ type: 'links', text: 'Ignored', rows: [['l1', 'First'], ['l2', 'Second']] }),
      [{ record: 'l1', label: 'First' }, { record: 'l2', label: 'Second' }]);
  });

  test('composeBlock: {type, title, rows}; an unknown type is text then label/value pairs', () => {
    assert.deepEqual(composeBlock({ type: 'request', title: 'Echo asks', text: 'Replay past the gap?', rows: [['Asked', '2m']] }),
      { type: 'request', title: 'Echo asks', rows: [{ text: 'Replay past the gap?' }, { label: 'Asked', value: '2m' }] });
    assert.deepEqual(composeBlock({ type: 'note' }), { type: 'note', title: undefined, rows: [] });
    assert.deepEqual(composeBlock({ type: 'comparison', title: 'T', rows: [['A', 1]] }).rows, [{ label: 'A', value: 1, strong: false }]);
  });

  test('a custom kind is a function from the block to rows', () => {
    const quota = b => [{ label: 'Used', value: b.used + ' of ' + b.limit, strong: true, track: { from: 0, to: 100 * b.used / b.limit } }];
    const block = { type: 'quota', title: 'Quota', used: 3, limit: 4 };
    assert.deepEqual(composeBlock(block, { quota }),
      { type: 'quota', title: 'Quota', rows: [{ label: 'Used', value: '3 of 4', strong: true, track: { from: 0, to: 75 } }] });
    assert.deepEqual(composeBlock(block).rows, [], 'without the kind, the generic fallback has nothing to show');
  });

  test('a custom kind overrides a built-in of the same name, without changing evidence', () => {
    const before = evidence.meter;
    const meter = b => b.rows.map(([label, value]) => ({ label, value: value + ' units' }));
    assert.deepEqual(composeBlock({ type: 'meter', rows: [['Load', 3]] }, { meter }).rows, [{ label: 'Load', value: '3 units' }]);
    assert.equal(evidence.meter, before);
    assert.equal(composeBlock({ type: 'meter', rows: [['Load', 3]] }).rows[0].value, '3%');
  });
});

describe('composeRecord', () => {
  const facts = [['Team', 'Ledger'], { label: 'Size', value: 4096, unit: 'KB' }, { label: 'Done', value: 25, type: 'percent' }];
  const history = [{ by: 'kim', text: 'Held', at: 2000, kind: 'human' }, ['System', 'Created']];
  const activity = { type: 'activity', title: 'Activity',
    rows: [{ by: 'kim', text: 'Held', at: 2000, kind: 'human' }, { by: 'System', text: 'Created' }] };
  const details = record => ({ type: 'fields', title: 'Details', rows: fieldsOf(record).map(field => ({ label: field.label, field })) });
  const types = composed => composed.sections.map(s => s.type);

  test('header, identity, sections, owning and gate', () => {
    const figure = { type: 'change', title: 'Window', rows: [['Window', '6 hours', '24 hours']] };
    const lead = { headline: 'Extend the window?', detail: 'Adds 18 hours of writes.', figure };
    const blocks = [
      { type: 'trace', title: 'Timing', unit: 'ms', rows: [['Load', 12], ['Build', 36]] },
      { type: 'links', title: 'Related', rows: [['x', 'y']] }
    ];
    const actions = [{ id: 'go', label: 'Go' }];
    const record = projectRecord(rec('z', 'held', { since: 1000, owner: 'w1', lead, facts, blocks, actions, history }), ontology);
    const composed = composeRecord(record);
    assert.deepEqual(Object.keys(composed), ['header', 'identity', 'sections', 'owning', 'gate']);
    assert.deepEqual(composed.owning, {}, 'no ownership actions offered');
    assert.deepEqual(composed.header, { id: 'z', version: 1 }, 'the id is the head; nothing else rides on it');
    assert.deepEqual(composed.identity, { signal: 'blocked', title: 'Item z' });
    assert.deepEqual(composed.gate, { actions, unavailable: [] });
    assert.deepEqual(composed.sections, [
      { type: 'change', title: 'Window', rows: [
        { text: 'Extend the window?', detail: 'Adds 18 hours of writes.' },
        { label: 'Window', value: '6 hours → 24 hours', strong: true }] },
      { type: 'fields', title: 'Details', rows: [
        { label: 'Status', field: { key: 'status', label: 'Status', value: 'held', type: 'status' } },
        { label: 'Age', field: { key: 'age', label: 'Age', value: 1000, type: 'time' } },
        { label: 'Owner', field: { key: 'owner', label: 'Owner', value: 'w1', type: 'participant' } },
        { label: 'Team', field: { key: 'Team', label: 'Team', value: 'Ledger' } },
        { label: 'Size', field: { key: 'Size', label: 'Size', value: 4096, unit: 'KB' } },
        { label: 'Done', field: { key: 'Done', label: 'Done', value: 25, type: 'percent' } }] },
      { type: 'trace', title: 'Timing', rows: [
        { label: 'Load', value: '12 ms', track: { from: 0, to: 25 } },
        { label: 'Build', value: '36 ms', track: { from: 25, to: 100 } }] },
      { type: 'links', title: 'Related', rows: [{ record: 'x', label: 'y' }] },
      activity
    ], 'lead, Details, blocks in order, then Activity');
  });

  test('the lead section: headline and detail as one row, then the figure', () => {
    const figure = { type: 'meter', title: 'Progress', rows: [['', 40]] };
    const meter = { label: '', strong: false, value: '40%', track: { from: 0, to: 40 } };
    const lead = l => composeRecord(rec('z', 'held', { lead: l })).sections[0];
    assert.deepEqual(lead({ headline: 'H.', detail: 'D.', figure }), { type: 'meter', title: 'Progress', rows: [{ text: 'H.', detail: 'D.' }, meter] });
    assert.deepEqual(lead({ headline: 'H.', figure }), { type: 'meter', title: 'Progress', rows: [{ text: 'H.' }, meter] });
    assert.deepEqual(lead({ detail: 'D.', figure }), { type: 'meter', title: 'Progress', rows: [{ text: 'D.' }, meter] },
      'a detail without a headline is the line to read');
    assert.deepEqual(lead({ figure }), { type: 'meter', title: 'Progress', rows: [meter] }, 'a figure alone has no text row');
    assert.deepEqual(lead({ headline: 'H.', detail: 'D.' }), { type: 'lead', rows: [{ text: 'H.', detail: 'D.' }] },
      'without a figure the section is the lead itself, untitled');
    assert.deepEqual(lead({ headline: 'H.' }), { type: 'lead', rows: [{ text: 'H.' }] });
  });

  test('section order with and without headline, figure and facts', () => {
    const blocks = [{ type: 'trace', title: 'Timing', rows: [['Load', 12]] }];
    const figure = { type: 'comparison', title: 'Count', rows: [['A', 1], ['B', 2], ['Diff', 1]] };
    const shape = extra => types(composeRecord(rec('z', 'held', { blocks, history, ...extra })));
    assert.deepEqual(shape({ lead: { headline: 'H.', figure }, facts }), ['comparison', 'fields', 'trace', 'activity']);
    assert.deepEqual(shape({ lead: { headline: 'H.' }, facts }), ['lead', 'fields', 'trace', 'activity']);
    assert.deepEqual(shape({ lead: { figure } }), ['comparison', 'fields', 'trace', 'activity'], 'no headline');
    assert.deepEqual(shape({ lead: { headline: 'H.', figure } }), ['comparison', 'fields', 'trace', 'activity'],
      'without facts, Details still lists the status');
    assert.deepEqual(shape({ status: undefined, signal: 'blocked', lead: { headline: 'H.' } }), ['lead', 'trace', 'activity'],
      'no field at all: no Details');
    assert.deepEqual(shape({ status: undefined, signal: 'blocked', lead: {}, blocks: [], history: [] }), [], 'nothing to say');
  });

  test('Details lists every field, from the record and its facts', () => {
    const record = rec('z', 'held', { since: 0, owner: 'w1', facts });
    const fields = composeRecord(record).sections.find(s => s.type === 'fields');
    assert.deepEqual(fields, details(record));
    assert.deepEqual(fields.rows.map(r => r.label), ['Status', 'Age', 'Owner', 'Team', 'Size', 'Done']);
    assert.ok(fields.rows.every(r => r.label === r.field.label), 'every value under its own label');
  });

  test('custom kinds reach every section built from a block', () => {
    const tag = b => [{ text: 'custom ' + b.type }];
    const composed = composeRecord(rec('z', 'held', { lead: { headline: 'H.', figure: { type: 'meter', rows: [['A', 1]] } },
      blocks: [{ type: 'trace', rows: [['A', 1]] }] }), { meter: tag, trace: tag });
    assert.deepEqual(composed.sections.map(s => s.rows), [[{ text: 'H.' }, { text: 'custom meter' }],
      details(rec('z', 'held')).rows, [{ text: 'custom trace' }]]);
  });

  test('a lead without a figure keeps every block, in order', () => {
    const blocks = [{ type: 'trace', rows: [['Load', 12]] }, { type: 'note', text: 'Hi' }];
    const composed = composeRecord(rec('z', 'held', { lead: { headline: 'Paused.' }, blocks }));
    assert.deepEqual(types(composed), ['lead', 'fields', 'trace', 'note']);
  });

  test('without a lead: the first block leads, its text as the line to read', () => {
    const blocks = [
      { type: 'decision', title: 'Lead', text: 'Choose', rows: [['Required', 'Operator']] },
      { type: 'trace', title: 'Timing', rows: [['Load', 12]] },
      { type: 'links', title: 'Related', rows: [['x', 'y']] }
    ];
    const record = projectRecord(rec('z', 'held', { since: 1000, facts, blocks, history }), ontology);
    const composed = composeRecord(record);
    assert.deepEqual(composed.sections[0], { type: 'decision', title: 'Lead', rows: [{ text: 'Choose' }, { label: 'Required', value: 'Operator' }] });
    assert.deepEqual(types(composed), ['decision', 'fields', 'trace', 'links', 'activity']);
    assert.equal(blocks[0].text, 'Choose', 'the source block is not mutated');
  });

  test('empty sections are dropped wherever they fall', () => {
    const composed = composeRecord(rec('z', 'held', {
      lead: { figure: { type: 'comparison', title: 'Nothing', rows: [] } },
      facts: [['Size', 4]],
      blocks: [{ type: 'trace', title: 'Empty' }, { type: 'links', title: 'None', rows: [] }, { type: 'note', title: 'Said', text: 'Yes.' }],
      history: []
    }));
    assert.deepEqual(composed.sections.map(s => s.title), ['Details', 'Said']);
    assert.ok(composed.sections.every(s => s.rows.length > 0));
    assert.deepEqual(composeRecord(rec('z', 'held', { lead: { headline: 'H.', figure: { type: 'comparison', title: 'Nothing', rows: [] } } }))
      .sections[0], { type: 'comparison', title: 'Nothing', rows: [{ text: 'H.' }] }, 'an empty figure under a headline keeps the headline');
  });

  test('withheld actions are separated from the actions that may be taken', () => {
    const actions = [{ id: 'go', label: 'Go' }, { id: 'stop', label: 'Stop', unavailable: 'Requires operator' }];
    const composed = composeRecord(rec('z', 'held', { actions }));
    assert.deepEqual(composed.gate.actions, [actions[0]]);
    assert.deepEqual(composed.gate.unavailable, [actions[1]]);
  });

  test('ownership actions go to owning and are excluded from gate', () => {
    const take = { id: 'r.take', label: 'Take', owns: 'take' };
    const give = { id: 'r.give', label: 'Give', owns: 'give', unavailable: 'Nobody else' };
    const release = { id: 'r.release', label: 'Release', owns: 'release' };
    const go = { id: 'go', label: 'Go' };
    const stop = { id: 'stop', label: 'Stop', unavailable: 'Needs a person' };
    const composed = composeRecord(rec('z', 'held', { actions: [go, take, give, release, stop] }));
    assert.deepEqual(composed.owning, { take, release });
    assert.deepEqual(composed.gate, { actions: [go], unavailable: [stop] });
  });

  test('sparse records compose without empty sections', () => {
    const composed = composeRecord({ id: 'y' });
    assert.deepEqual(composed, { header: { id: 'y', version: undefined }, identity: { signal: undefined, title: undefined },
      sections: [], owning: {}, gate: { actions: [], unavailable: [] } });
  });

  test('subtitle and value are not part of a record any more', () => {
    const composed = composeRecord(rec('z', 'held', { subtitle: 'North · east', value: '3 GB' }));
    assert.equal(JSON.stringify(composed).includes('North'), false);
    assert.equal(JSON.stringify(composed).includes('3 GB'), false);
  });
});

describe('participants', () => {
  const sayAction = { id: 'say', label: 'Message', thread: true, input: [
    { name: 'to', label: 'To', type: 'choice', options: [{ value: 'atlas', label: 'atlas' }] },
    { name: 'text', label: 'Message', type: 'text' }] };
  const reportAction = { id: 'report', label: 'Report state', presence: true, input: [
    { name: 'state', label: 'State', type: 'choice', options: [{ value: 'idle', label: 'idle' }] }] };
  const connectBlock = { title: 'Plug in', rows: [['MCP', 'node mcp.mjs']] };
  const roster = [
    { id: 'Operator', kind: 'human', state: 'idle', you: true, chat: [] },
    { id: 'atlas', kind: 'agent', state: 'working', on: 'a1', note: 'Checking replay', chat: [] }
  ];

  test('view exposes participants, say, connect, and lookup by id', () => {
    const client = createClient({ ...fixture(1), participants: roster, connect: connectBlock,
      actions: [sayAction, reportAction, { id: 'start', label: 'Start batch' }] });
    const view = client.read();
    assert.deepEqual(view.participants, roster);
    assert.deepEqual(client.participant('atlas'), roster[1]);
    assert.equal(client.participant('nobody'), null);
    assert.deepEqual(view.say, sayAction);
    assert.deepEqual(view.connect, connectBlock);
    assert.deepEqual(client.search('atlas'), [
      { type: 'participant', id: 'atlas', label: 'Checking replay', signal: 'working' }
    ]);
    assert.equal(client.search('operator').some(e => e.type === 'participant'), false, 'you are not listed to message');
    assert.equal(client.search('message').some(e => e.type === 'action'), false, 'thread action is excluded from search');
    assert.equal(client.search('report').some(e => e.type === 'action'), false, 'presence action is excluded from search');

    client.accept({ ...fixture(2), participants: roster, actions: [{ ...sayAction, unavailable: 'Nobody else' }] });
    assert.equal(client.read().say, null);
    assert.equal(client.read().connect, null);
  });

  test('changes reports joined participants and chat messages', () => {
    const client = createClient({ ...fixture(1), participants: roster });
    const incoming = { at: 200, by: 'atlas', kind: 'agent', text: 'Ready to run', about: 'a1', rev: 2 };
    client.accept({ ...fixture(2), participants: [
      roster[0],
      { ...roster[1], chat: [incoming] },
      { id: 'echo', kind: 'agent', state: 'idle', chat: [] }
    ] });
    assert.deepEqual(client.read().changes, [
      { id: 'atlas', type: 'said', signal: 'working', by: 'atlas', kind: 'agent', text: 'Ready to run',
        about: 'a1', at: 200, mine: false, own: false },
      { id: 'echo', type: 'joined', kind: 'agent', signal: 'idle', own: false }
    ]);

    const outgoing = { at: 300, by: 'Operator', kind: 'human', text: 'Go ahead', rev: 3 };
    client.accept({ ...fixture(3), participants: [
      roster[0],
      { ...roster[1], chat: [incoming, outgoing] },
      { id: 'echo', kind: 'agent', state: 'idle', chat: [] }
    ] }, true);
    assert.deepEqual(client.read().changes, [
      { id: 'atlas', type: 'said', signal: 'working', by: 'Operator', kind: 'human', text: 'Go ahead',
        about: undefined, at: 300, mine: true, own: true }
    ]);
  });
});

// ---------------------------------------------------------------------------
// lintSnapshot: one failing and one passing fixture per rule
// ---------------------------------------------------------------------------

describe('lintSnapshot', () => {
  const good = (extra = {}) => ({ id: 'r1', version: 1, title: 'Rebuild cache', status: 'held',
    attention: true, since: 1000, lead: { headline: 'Waiting on a decision.' }, actions: [{ id: 'go', label: 'Go' }],
    history: [{ by: 'kim', text: 'Held' }], ...extra });
  const lint = (...records) => lintSnapshot({ revision: 1, records });
  const rules = (...records) => lint(...records).map(f => f.rule);
  // Sentence case: an initial capital, then lower case.
  const long = n => 'X' + 'x'.repeat(n - 1);

  test('a well composed record, and a quiet record with nothing to say, are clean', () => {
    assert.deepEqual(lint(good()), []);
    assert.deepEqual(lint({ id: 'q', title: 'Quiet', status: 'parked' }), []);
  });

  test('every finding is {id, rule, fix}', () => {
    const [finding] = lint(good({ lead: undefined }));
    assert.deepEqual(Object.keys(finding), ['id', 'rule', 'fix']);
    assert.equal(finding.id, 'r1');
    assert.equal(finding.rule, 'headline');
    assert.match(finding.fix, /lead\.headline/);
  });

  const cases = [
    ['headline: attention without a headline', 'headline', good({ lead: undefined }), good()],
    ['headline: repeats the title', 'headline', good({ lead: { headline: 'Rebuild cache ' } }), good({ lead: { headline: 'Rebuild the cache.' } })],
    ['headline: repeats the status', 'headline', good({ lead: { headline: 'Held' } }), good({ lead: { headline: 'Held for review.' } })],
    ['headline: over 90 characters', 'headline', good({ lead: { headline: long(91) } }), good({ lead: { headline: long(90) } })],
    ['detail: over 220 characters', 'detail', good({ lead: { headline: 'H.', detail: long(221) } }), good({ lead: { headline: 'H.', detail: long(220) } })],
    ['lead: evidence only in blocks[0]', 'lead', { id: 'r2', title: 'T', blocks: [{ type: 'trace', rows: [] }] },
      { id: 'r2', title: 'T', lead: { headline: 'H.' }, blocks: [{ type: 'trace', rows: [] }] }],
    ...['comparison', 'change'].map(type => [`figure: ${type} over three rows`, 'figure',
      good({ lead: { headline: 'H.', figure: { type, rows: [['A', 1, 2], ['B', 1, 2], ['C', 1, 2], ['D', 1, 2]] } } }),
      good({ lead: { headline: 'H.', figure: { type, rows: [['A', 1, 2], ['B', 1, 2], ['C', 1, 2]] } } })]),
    ['figure: meter over four rows', 'figure',
      good({ lead: { headline: 'H.', figure: { type: 'meter', rows: [['A', 1], ['B', 1], ['C', 1], ['D', 1], ['E', 1]] } } }),
      good({ lead: { headline: 'H.', figure: { type: 'meter', rows: [['A', 1], ['B', 1], ['C', 1], ['D', 1]] } } })],
    ['facts: more than eight', 'facts', good({ facts: [1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => ['F' + n, n]) }),
      good({ facts: [1, 2, 3, 4, 5, 6, 7, 8].map(n => ['F' + n, n]) })],
    ['facts: repeats the title', 'facts', good({ facts: [['Name', 'Rebuild cache']] }), good({ facts: [['Name', 'Rebuild']] })],
    ['facts: repeats the status', 'facts', good({ facts: [['State', 'Held']] }), good({ facts: [['State', 'Holding']] })],
    ['facts: repeats the owner', 'facts', good({ owner: 'w1', facts: [['Delegate', 'W1']] }), good({ owner: 'w1', facts: [['Delegate', 'w2']] })],
    ['facts: an object fact is compared by its value', 'facts', good({ facts: [{ label: 'Name', value: 'Rebuild cache' }] }),
      good({ kind: 'cache', facts: [{ label: 'Type', value: 'Cache' }], owner: 'w1' })],
    ['field: an unlabelled subtitle', 'field', good({ subtitle: 'North · east' }), good({ subtitle: '', facts: [['Region', 'North']] })],
    ['field: an unlabelled value', 'field', good({ value: '3 GB' }), good({ facts: [{ label: 'Size', value: 3, unit: 'GB' }] })],
    ...[' · ', ' | ', ' / ', ' • '].flatMap(sep => [
      [`label: a fact label joined by "${sep.trim()}"`, 'label', good({ facts: [['Service' + sep + 'region', 'x']] }),
        good({ facts: [['Service', 'x'], ['Region', 'y']] })],
      [`label: a figure title joined by "${sep.trim()}"`, 'label',
        good({ lead: { headline: 'H.', figure: { type: 'meter', title: 'Trace' + sep + 'size', rows: [] } } }),
        good({ lead: { headline: 'H.', figure: { type: 'meter', title: 'Size', rows: [] } } })]
    ]),
    ['label: a block title naming two things', 'label', good({ blocks: [{ type: 'note', title: 'Load · build' }] }),
      good({ blocks: [{ type: 'note', title: 'Read/write' }] })],
    ['label: an action label naming two things', 'label', good({ actions: [{ id: 'go', label: 'Pause / resume' }] }),
      good({ actions: [{ id: 'go', label: 'Pause' }] })],
    ['blocks: more than four', 'blocks', good({ blocks: [1, 2, 3, 4, 5].map(() => ({ type: 'trace' })) }),
      good({ blocks: [1, 2, 3, 4].map(() => ({ type: 'trace' })) })],
    ['since: attention without since', 'since', good({ since: undefined }), good({ since: 0 })],
    ['action: an id ending in a record id', 'action', good({ actions: [{ id: 'assign.w1', label: 'Assign' }] }, ),
      good({ actions: [{ id: 'assign', label: 'Assign', input: [{ name: 'agent', label: 'Agent', type: 'choice', options: [] }] }] })],
    ['action: an id that is a record id', 'action', good({ actions: [{ id: 'w1', label: 'Assign' }] }),
      good({ actions: [{ id: 'r1.go', label: 'Go' }] })],
    ['action: label over four words', 'action', good({ actions: [{ id: 'go', label: 'Go and do it now' }] }),
      good({ actions: [{ id: 'go', label: 'Go and do it' }] })],
    ['action: danger without confirm or input', 'action', good({ actions: [{ id: 'drop', label: 'Drop', tone: 'danger' }] }),
      good({ actions: [{ id: 'drop', label: 'Drop', tone: 'danger', confirm: 'It is gone.' }] })],
    ['activity: an entry with no author', 'activity', good({ history: [{ by: 'kim', text: 'a' }, { text: 'b' }, ['', 'c']] }),
      good({ history: [{ by: 'kim', text: 'a' }, ['System', 'b']] })]
  ];
  // Another record `w1` exists so an id-in-action can be detected.
  const other = { id: 'w1', title: 'W1', status: 'parked' };
  for (const [name, rule, failing, passing] of cases) {
    test(name, () => {
      assert.deepEqual(rules(failing, other), [rule], name);
      assert.deepEqual(rules(passing, other), [], name + ' (passing)');
    });
  }

  test('a danger action with typed input needs no separate confirm', () => {
    assert.deepEqual(lint(good({ actions: [{ id: 'drop', label: 'Drop', tone: 'danger',
      input: [{ name: 'reason', label: 'Reason', type: 'text' }] }] })), []);
  });

  test('an action id may end in its own record id', () => {
    assert.deepEqual(lint(good({ actions: [{ id: 'open.r1', label: 'Open' }] })), []);
  });

  test('field: subtitle and value are each reported, with what to do instead', () => {
    const found = lint(good({ subtitle: 'North', value: 4 }));
    assert.deepEqual(found.map(f => [f.id, f.rule]), [['r1', 'field'], ['r1', 'field']]);
    assert.match(found[0].fix, /record\.subtitle is unlabelled/);
    assert.match(found[1].fix, /record\.value is unlabelled.*fact with its own label/);
    assert.deepEqual(lint(good({ value: 0 })).map(f => f.rule), ['field'], 'a zero is still a value');
  });

  test('label: only spaced separators name two things; the record title is not checked', () => {
    assert.deepEqual(rules(good({ facts: [['Read/write', 1], ['p95·p99', 2], ['Load - build', 3]] })), []);
    assert.deepEqual(rules(good({ title: 'Ledger · eu-west' })), [], 'a title is a name');
    assert.match(lint(good({ facts: [['Service · region', 1]] }))[0].fix, /"Service · region" names two things/);
  });

  test('facts: repeating owner names owner in the fix', () => {
    const [finding] = lint(good({ owner: 'w1', facts: [['Delegate', 'w1']] }));
    assert.equal(finding.rule, 'facts');
    assert.match(finding.fix, /owner/);
  });

  describe('column', () => {
    const records = [good({ facts: [['Team', 'Core'], { label: 'Size', value: 3, unit: 'GB' }] }), { id: 'q', title: 'Quiet', status: 'parked' }];
    const columns = snapshot => lintSnapshot({ revision: 1, records, ...snapshot }).filter(f => f.rule === 'column').map(f => [f.id, f.fix]);
    test('a column key that is no record\'s field is reported where it is declared', () => {
      assert.deepEqual(columns({ columns: ['status', 'Region'] }).map(([id]) => id), ['snapshot']);
      assert.match(columns({ columns: ['Region'] })[0][1], /Column "Region" is not a field of any record/);
      assert.deepEqual(columns({ lenses: [{ id: 'inbox', columns: ['Role'] }, { id: 'big', label: 'Big', ids: [], columns: [{ key: 'Weight', label: 'Weight' }] }] })
        .map(([id]) => id), ['inbox', 'big']);
    });
    test('title, status, age, owner and any fact label of any record pass', () => {
      assert.deepEqual(columns({ columns: ['title', 'status', 'age', 'owner', 'Team', { key: 'Size', label: 'Size' }],
        lenses: [{ id: 'inbox', columns: ['Size', 'title'] }, { id: 'big', label: 'Big', ids: [], columns: ['status', { key: 'title', label: 'Name' }] }] }), []);
      assert.deepEqual(columns({ columns: ['team'] }).length, 1, 'keys are case-sensitive');
      assert.deepEqual(columns({ columns: ['Title'] }).length, 1, 'the title key is lower case');
      assert.match(columns({ columns: ['Region'] })[0][1], /Use `title`, `status`, `age`, `owner`/, 'the fix names built-in keys');
    });
  });

  describe('participants and thread', () => {
    const threadAction = (extra = {}) => ({
      id: 'say', label: 'Message', thread: true,
      input: [
        { name: 'to', label: 'To', type: 'choice', options: [] },
        { name: 'text', label: 'Message', type: 'text' }
      ],
      ...extra
    });
    const check = extra => lintSnapshot({ revision: 1, records: [], ...extra }).map(f => [f.id, f.rule]);

    test('thread: one workspace action taking choice to, text, and no confirm', () => {
      assert.deepEqual(check({ actions: [threadAction()] }), []);
      assert.deepEqual(check({ actions: [threadAction(), threadAction({ id: 'say2' })] }), [['workspace', 'thread']]);
      assert.deepEqual(check({ actions: [threadAction({ confirm: 'Send?' })] }), [['say', 'thread']]);
      assert.deepEqual(check({ actions: [threadAction({ input: [{ name: 'to', label: 'To', type: 'text' }, { name: 'text', label: 'Message', type: 'text' }] })] }), [['say', 'thread']]);
      assert.deepEqual(check({ actions: [threadAction({ input: [{ name: 'to', label: 'To', type: 'choice', options: [] }] })] }), [['say', 'thread']]);
    });

    test('participant: state must be one of the canonical five', () => {
      assert.deepEqual(check({ participants: [{ id: 'atlas', state: 'working' }, { id: 'echo' }] }), []);
      assert.deepEqual(check({ participants: [{ id: 'atlas', state: 'Pending' }] }), [['atlas', 'participant']]);
    });

    test('chat: every message in a participant chat requires an author', () => {
      assert.deepEqual(check({ participants: [{ id: 'atlas', state: 'idle', chat: [{ by: 'atlas', text: 'Hi' }, ['Operator', 'Hello']] }] }), []);
      assert.deepEqual(check({ participants: [{ id: 'atlas', state: 'idle', chat: [{ text: 'No author' }] }] }), [['atlas', 'chat']]);
    });
  });

  // Sentence case: what the adapter says starts with a capital and is otherwise lower case.
  describe('case', () => {
    const labelled = label => good({ actions: [{ id: 'go', label }] });
    const caseOf = (...records) => lint(...records).filter(f => f.rule === 'case');
    test('a label starting in lower case', () => {
      const [finding] = caseOf(labelled('retry replay'));
      assert.equal(finding.id, 'r1');
      assert.match(finding.fix, /"retry replay" starts in lower case/);
      assert.deepEqual(caseOf(labelled('Retry replay')), []);
    });
    test('a label in all capitals', () => {
      assert.match(caseOf(labelled('RETRY NOW'))[0].fix, /is all capitals/);
      assert.deepEqual(caseOf(labelled('Retry now')), []);
    });
    test('a label in title case', () => {
      assert.match(caseOf(labelled('Retry The Replay'))[0].fix, /is title case/);
      assert.match(caseOf(good({ facts: [['Last Known Good', 'x']] }))[0].fix, /Last Known Good/);
    });
    test('every place a label is supplied is checked', () => {
      const bad = 'Bad Title Case';
      const record = good({ title: 'rebuild cache', lead: { headline: 'waiting on a decision.', figure: { type: 'comparison', title: bad, rows: [[bad, 1]] } },
        facts: [[bad, 1]], blocks: [{ type: 'trace', title: bad }],
        actions: [{ id: 'go', label: bad, input: [{ name: 'n', label: bad, type: 'text' }] }] });
      assert.equal(caseOf(record).length, 8);
      const snapshot = { revision: 1, records: [good()], actions: [{ id: 'new', label: 'NEW RECORD' }],
        lenses: [{ id: 'queue', label: 'release queue', ids: [], columns: [{ key: 'k', label: 'Owner Team Name' }], signals: { done: 'Ready To Ship' } }],
        signals: { error: 'needs you' } };
      assert.deepEqual(lintSnapshot(snapshot).filter(f => f.rule === 'case').map(f => f.id).sort(), ['done', 'error', 'k', 'new', 'queue']);
    });
    test('record titles, participant names, the principal, identifiers and units pass', () => {
      const participants = [{ id: 'Atlas', kind: 'agent', state: 'idle' }];
      const record = good({ title: 'Checkout Tax Engine', owner: 'Atlas',
        facts: [['Team', 'x'], ['p95 latency', '84 ms'], ['84 ms budget', 'x'], ['checkout.tax-engine', 'x'], ['RUN-184', 'x'], ['Region EU', 'x']],
        lead: { headline: 'Atlas owns Checkout Tax Engine.', figure: { type: 'meter', title: 'Load on Atlas', rows: [['p99', 1]] } },
        actions: [{ id: 'ask', label: 'Ask Atlas' }, { id: 'hand', label: 'Hand to Sam Lee', input: [{ name: 'why', label: 'Note for Sam Lee', type: 'text' }] }] });
      assert.deepEqual(lintSnapshot({ revision: 1, principal: { id: 'sam', label: 'Sam Lee' }, participants, records: [record] }), []);
      assert.ok(lintSnapshot({ revision: 1, participants, records: [record] }).some(f => f.rule === 'case' && /Sam Lee/.test(f.fix)),
        'without the principal, its name is just title case');
    });
    test('a link row label naming a record id is not checked', () => {
      assert.deepEqual(caseOf(good({ blocks: [{ type: 'links', title: 'Depends on', rows: [['w1', 'W1']] }] }),
        { id: 'w1', title: 'W1', status: 'parked' }), []);
    });
  });

  test('a record that breaks several rules reports each', () => {
    const found = lint({ id: 'bad', title: 'T', attention: true, blocks: [{ type: 'x' }], actions: [] });
    assert.deepEqual(found.map(f => f.rule), ['headline', 'lead', 'since']);
    assert.ok(found.every(f => f.id === 'bad' && f.fix.length > 0));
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

// ---------------------------------------------------------------------------
// v2 contract: typed input, withheld and workspace actions, attribution, time,
// grouping and replay
// ---------------------------------------------------------------------------

const agentField = { name: 'agent', label: 'Agent', type: 'choice',
  options: [{ value: 'w1', label: 'Worker one', hint: '0 assigned', state: 'idle' }, { value: 'w2', label: 'Worker two' }] };
const noteField = { name: 'note', label: 'Note', type: 'text' };
const hoursField = { name: 'hours', label: 'Hours', type: 'number', min: 1, max: 72, value: 6 };

// b2 gains a typed action and a withheld one; the workspace offers two operations.
function v2(revision = 1, edit = r => r, extra = {}) {
  const base = fixture(revision, r => edit(r.id === 'b2' ? { ...r, actions: [...r.actions,
    { id: 'assign', label: 'Delegate', input: [agentField] },
    { id: 'purge', label: 'Purge', tone: 'danger', unavailable: 'Requires operator authorization' }
  ] } : r));
  return { ...base, actions: [
    { id: 'start', label: 'Start a batch', input: [agentField, hoursField] },
    { id: 'wipe', label: 'Wipe workspace', unavailable: 'Requires owner' }
  ], ...extra };
}

describe('helpers', () => {
  test('toEvent normalizes tuple activity and passes objects through', () => {
    assert.deepEqual(toEvent(['kim', 'Retried']), { by: 'kim', text: 'Retried' });
    const e = { by: 'kim', text: 'Retried', at: 5, kind: 'human' };
    assert.equal(toEvent(e), e);
  });

  test('formatAge renders compact ages from caller-supplied instants', () => {
    const m = 60000, h = 60 * m, d = 24 * h;
    assert.equal(formatAge(0, 59999), 'now');
    assert.equal(formatAge(0, 5 * m), '5m');
    assert.equal(formatAge(0, h), '1h');
    assert.equal(formatAge(0, h + 2 * m), '1h 2m');
    assert.equal(formatAge(0, 2 * d), '2d');
    assert.equal(formatAge(0, 2 * d + 3 * h + 59 * m), '2d 3h');
    assert.equal(formatAge(10 * m, 0), 'now', 'future instants clamp');
    assert.equal(formatAge(undefined, 0), '');
    assert.equal(formatAge(0, null), '');
  });

});

// A record is an id and fields: Status, Age and Owner from the record, then its facts.
describe('fields', () => {
  test('toField: a pair is a text field; an object keeps its type and unit; the label is the key', () => {
    assert.deepEqual(toField(['Team', 'Ledger']), { key: 'Team', label: 'Team', value: 'Ledger' });
    assert.deepEqual(toField(['Size', 0]), { key: 'Size', label: 'Size', value: 0 });
    assert.deepEqual(toField({ label: 'Duration', value: 112, unit: 'ms' }), { key: 'Duration', label: 'Duration', value: 112, unit: 'ms' });
    for (const type of ['text', 'percent', 'time', 'participant', 'status'])
      assert.deepEqual(toField({ label: 'F', value: 1, type }), { key: 'F', label: 'F', value: 1, type });
  });

  test('fieldsOf: Status, Age, Owner, then the facts, in order', () => {
    const r = rec('a', 'failed', { since: 1000, owner: 'w1', facts: [['Team', 'Ledger'], { label: 'Progress', value: 25, type: 'percent' }] });
    assert.deepEqual(fieldsOf(r), [
      { key: 'status', label: 'Status', value: 'failed', type: 'status' },
      { key: 'age', label: 'Age', value: 1000, type: 'time' },
      { key: 'owner', label: 'Owner', value: 'w1', type: 'participant' },
      { key: 'Team', label: 'Team', value: 'Ledger' },
      { key: 'Progress', label: 'Progress', value: 25, type: 'percent' }]);
  });

  test('fieldsOf: a field the record does not have is absent, never blank', () => {
    assert.deepEqual(fieldsOf({ id: 'x' }), []);
    assert.deepEqual(fieldsOf(rec('x', 'parked')).map(f => f.key), ['status']);
    assert.deepEqual(fieldsOf(rec('x', 'parked', { since: 0 })).map(f => f.key), ['status', 'age'], 'since 0 is a time');
    assert.deepEqual(fieldsOf(rec('x', 'parked', { since: NaN, owner: '' })).map(f => f.key), ['status']);
    assert.deepEqual(fieldsOf({ id: 'x', facts: [['A', 1]] }).map(f => f.key), ['A']);
    assert.ok(!fieldsOf(rec('x', 'parked', { subtitle: 'S', value: 'V', title: 'T', kind: 'k' })).some(f => ['S', 'V', 'T', 'k'].includes(f.value)),
      'title, kind, subtitle and value are not fields');
  });

  test('cell: the title is a column; fieldsOf never lists it', () => {
    const r = rec('a', 'failed', { title: 'Payments retry', facts: [['Title', 'shadowed']] });
    assert.deepEqual(cell(r, 'title'), { key: 'title', label: 'Title', value: 'Payments retry' });
    assert.ok(!fieldsOf(r).some(f => f.key === 'title' || f.value === 'Payments retry'), 'Details never repeats the title');
    assert.equal(fieldText(cell(r, 'title')), 'Payments retry');
    assert.deepEqual(cell(rec('b', 'parked', { title: '' }), 'title'), { key: 'title', label: 'Title', value: '' }, 'an empty title is still the title cell');
  });

  test('cell: the field a column shows, or null', () => {
    const r = rec('a', 'failed', { since: 5, owner: 'w1', facts: [['Team', 'Ledger'], ['status', 'shadowed']] });
    assert.deepEqual(cell(r, 'status'), { key: 'status', label: 'Status', value: 'failed', type: 'status' }, 'the record field comes first');
    assert.deepEqual(cell(r, 'age'), { key: 'age', label: 'Age', value: 5, type: 'time' });
    assert.deepEqual(cell(r, 'owner'), { key: 'owner', label: 'Owner', value: 'w1', type: 'participant' });
    assert.deepEqual(cell(r, 'Team'), { key: 'Team', label: 'Team', value: 'Ledger' });
    for (const key of ['kind', 'id', 'team', 'Nope']) assert.equal(cell(r, key), null, key);
    assert.equal(cell(rec('b', 'parked'), 'owner'), null, 'no owner');
  });

  test('fieldText: every type as plain text', () => {
    const m = 60000;
    assert.equal(fieldText({ key: 'a', label: 'A', value: 'Kim' }), 'Kim', 'text');
    assert.equal(fieldText({ key: 'a', label: 'A', value: 'Kim', type: 'text' }), 'Kim');
    assert.equal(fieldText({ key: 'a', label: 'A', value: 112, unit: 'ms' }), '112 ms', 'a unit after a space');
    assert.equal(fieldText({ key: 'a', label: 'A', value: 0 }), '0', 'zero is a value');
    assert.equal(fieldText({ key: 'a', label: 'A', value: 25, type: 'percent' }), '25%');
    assert.equal(fieldText({ key: 'age', label: 'Age', value: 0, type: 'time' }, 90 * m), '1h 30m');
    assert.equal(fieldText({ key: 'age', label: 'Age', value: 0, type: 'time' }), '', 'a time needs a clock');
    assert.equal(fieldText({ key: 'owner', label: 'Owner', value: 'atlas', type: 'participant' }), 'atlas', 'the id; surfaces add the icon');
    assert.equal(fieldText({ key: 'status', label: 'Status', value: 'mismatch', type: 'status' }), 'mismatch', 'surfaces apply sentence case');
    assert.equal(fieldText(null), '');
    assert.equal(fieldText(undefined), '');
    assert.equal(fieldText({ key: 'a', label: 'A', value: null }), '');
    assert.equal(fieldText(cell(rec('a', 'failed'), 'Team')), '', 'a missing cell is empty');
  });
});

describe('checkInput', () => {
  const action = { id: 'x', label: 'X', input: [agentField, noteField, hoursField] };

  test('returns trimmed, coerced values and applies defaults via value', () => {
    assert.deepEqual(checkInput(action, { agent: 'w2', note: '  why?  ' }), { agent: 'w2', note: 'why?', hours: 6 });
    assert.deepEqual(checkInput(action, { agent: 'w1', note: 'n', hours: '12' }), { agent: 'w1', note: 'n', hours: 12 });
  });

  test('required fields reject missing and blank values', () => {
    assert.throws(() => checkInput(action, { note: 'n' }), /Agent is required/);
    assert.throws(() => checkInput(action, { agent: 'w1', note: '   ' }), /Note is required/);
    assert.throws(() => checkInput({ input: [{ name: 'n', type: 'text' }] }), /n is required/, 'falls back to the name');
  });

  test('unknown keys are rejected', () => {
    assert.throws(() => checkInput(action, { agent: 'w1', note: 'n', principal: 'root' }), /Unknown input: principal/);
    assert.throws(() => checkInput({ id: 'bare', label: 'Bare' }, { x: 1 }), /Unknown input: x/);
    assert.deepEqual(checkInput({ id: 'bare', label: 'Bare' }), {});
  });

  test('numbers must be finite and within range', () => {
    for (const hours of [0, 73, 'abc', Infinity])
      assert.throws(() => checkInput(action, { agent: 'w1', note: 'n', hours }), /Hours is out of range/, String(hours));
    assert.equal(checkInput(action, { agent: 'w1', note: 'n', hours: 72 }).hours, 72);
    assert.equal(checkInput(action, { agent: 'w1', note: 'n', hours: 1 }).hours, 1);
  });

  test('choices must be offered', () => {
    assert.throws(() => checkInput(action, { agent: 'w3', note: 'n' }), /Agent is not an offered choice/);
  });

  test('required:false fields may be omitted and are left out', () => {
    const optional = { input: [{ ...noteField, required: false }, { ...hoursField, value: undefined, required: false }] };
    assert.deepEqual(checkInput(optional, {}), {});
    assert.deepEqual(checkInput(optional, { note: '  ' }), {});
    assert.deepEqual(checkInput(optional, { note: 'x', hours: 3 }), { note: 'x', hours: 3 });
    assert.throws(() => checkInput(optional, { hours: 99 }), /out of range/, 'still validated when present');
  });
});

describe('withheld and workspace actions', () => {
  test('a withheld record action is listed but cannot be prepared or searched', () => {
    const client = createClient(v2());
    client.dispatch('inspect', 'b2');
    assert.throws(() => client.prepare('purge'), /^Error: Requires operator authorization$/);
    assert.equal(client.search('purge').some(e => e.type === 'action'), false);
    assert.deepEqual(ids(client.dispatch('search', 'purge')), [], 'withheld labels are not indexed');
    assert.equal(client.record('b2').actions.find(a => a.id === 'purge').unavailable, 'Requires operator authorization');
    assert.deepEqual(composeRecord(client.record('b2')).gate.unavailable.map(a => a.id), ['purge']);
  });

  test('workspace actions are listed, prepared without a target and searched', () => {
    const client = createClient(v2());
    assert.deepEqual(client.read().actions.map(a => a.id), ['start', 'wipe']);
    const plan = client.prepare('start', null);
    assert.equal(plan.target, null);
    assert.equal(plan.version, undefined);
    assert.deepEqual(plan.input, [agentField, hoursField]);
    assert.deepEqual(client.search('start batch'), [{ type: 'action', id: 'start', label: 'Start a batch', target: null }]);
    assert.deepEqual(client.search('wipe'), [], 'withheld workspace actions are not searchable');
    assert.throws(() => client.prepare('wipe', null), /Requires owner/);
    assert.throws(() => client.prepare('gone', null), /no longer available/);
    assert.throws(() => client.prepare('retry', null), /no longer available/, 'record actions are not workspace actions');
    assert.throws(() => client.prepare('start', 'a1'), /no longer available/, 'workspace actions have no record target');
  });

  test('snapshots without workspace actions read an empty list', () => {
    assert.deepEqual(createClient(fixture(1)).read().actions, []);
  });

  test('client.record returns a projected record or null', () => {
    const client = createClient(fixture(1));
    assert.equal(client.record('c3').signal, 'working');
    assert.equal(client.record('zz'), null);
  });
});

describe('typed invocation', () => {
  async function v2Connection() {
    const api = manualApi();
    const pending = connect(api, () => {});
    await flush();
    api.resolve(0, v2(1));
    return { api, conn: await pending };
  }

  test('workspace action payload: null target, no version, checked input', async () => {
    const { api, conn } = await v2Connection();
    api.onInvoke = () => v2(2);
    const entry = conn.client.search('start').find(e => e.type === 'action');
    await conn.invoke(entry, { confirmed: false, input: { agent: 'w2', hours: '8' } });
    assert.deepEqual(api.invokes, [{ id: 'start', target: null, version: undefined, confirmed: false,
      input: { agent: 'w2', hours: 8 } }]);
    assert.deepEqual(JSON.parse(JSON.stringify(api.invokes[0])),
      { id: 'start', target: null, confirmed: false, input: { agent: 'w2', hours: 8 } });
  });

  test('record action input is validated locally and never sent when invalid', async () => {
    const { api, conn } = await v2Connection();
    api.onInvoke = () => v2(2);
    await assert.rejects(conn.invoke({ id: 'assign', target: 'b2', version: 1 }), /Agent is required/);
    await assert.rejects(conn.invoke({ id: 'assign', target: 'b2', version: 1 }, { input: { agent: 'nobody' } }),
      /not an offered choice/);
    await assert.rejects(conn.invoke({ id: 'assign', target: 'b2', version: 1 }, { input: { agent: 'w1', x: 1 } }),
      /Unknown input: x/);
    assert.equal(api.invokes.length, 0);
    await conn.invoke({ id: 'assign', target: 'b2', version: 1 }, { input: { agent: 'w1' } });
    assert.deepEqual(api.invokes, [{ id: 'assign', target: 'b2', version: 1, confirmed: false, input: { agent: 'w1' } }]);
  });

  test('input is only added when the action declares fields', async () => {
    const { api, conn } = await v2Connection();
    api.onInvoke = () => v2(2);
    await conn.invoke({ id: 'approve', target: 'b2', version: 1 }, { confirmed: true, input: { ignored: 1 } });
    assert.deepEqual(api.invokes, [{ id: 'approve', target: 'b2', version: 1, confirmed: true }]);
  });

  test('the object form still requires confirmation for guarded actions', async () => {
    const { api, conn } = await v2Connection();
    await assert.rejects(conn.invoke({ id: 'approve', target: 'b2', version: 1 }, {}), /Confirmation required/);
    await assert.rejects(conn.invoke({ id: 'approve', target: 'b2', version: 1 }, { confirmed: 'yes' }),
      /Confirmation required/);
    assert.equal(api.invokes.length, 0);
  });

  test('withheld actions are refused locally with their reason', async () => {
    const { api, conn } = await v2Connection();
    await assert.rejects(conn.invoke({ id: 'purge', target: 'b2', version: 1 }, true), /Requires operator authorization/);
    await assert.rejects(conn.invoke({ id: 'wipe', target: null }, true), /Requires owner/);
    assert.equal(api.invokes.length, 0);
  });
});

describe('change attribution', () => {
  const who = { id: 'kim', label: 'Kim', kind: 'human' };

  test('the first snapshot reports no changes', () => {
    const client = createClient(v2(1, r => r, { principal: who }));
    assert.deepEqual(client.read().changes, []);
    assert.deepEqual(client.read().principal, who);
  });

  test('added, changed and removed records are attributed from the newest activity', () => {
    const client = createClient(fixture(1));
    const snapshot = fixture(2, r => r.id === 'e5' ? null
      : r.id === 'c3' ? { ...r, version: 2, status: 'complete',
        history: [{ by: 'echo', text: 'Finished', at: 900, kind: 'agent' }, ['System', 'Created']] }
      : r.id === 'a1' ? { ...r, title: 'Renamed without a new version' } : r);
    snapshot.records.push(rec('f6', 'active', { history: [['kim', 'Created']] }));
    client.accept(snapshot);
    // Current records in severity order, then removals.
    assert.deepEqual(client.read().changes, [
      { id: 'f6', type: 'added', title: 'Item f6', signal: 'working', by: 'kim', kind: undefined,
        text: 'Created', at: undefined, mine: false, own: false },
      { id: 'c3', type: 'changed', title: 'Item c3', signal: 'done', by: 'echo', kind: 'agent',
        text: 'Finished', at: 900, mine: false, own: false },
      { id: 'e5', type: 'removed', title: 'Item e5', signal: 'idle', by: undefined, kind: undefined,
        text: undefined, at: undefined, mine: false, own: false }
    ]);
  });

  test('a status change without a version bump still counts as changed', () => {
    const client = createClient(fixture(1));
    client.accept(fixture(2, r => r.id === 'd4' ? { ...r, status: 'failed' } : r));
    assert.deepEqual(client.read().changes.map(c => [c.id, c.type, c.signal]), [['d4', 'changed', 'error']]);
  });

  test('mine matches the principal by id or label', () => {
    const client = createClient({ ...fixture(1), principal: who });
    client.accept({ ...fixture(2, r =>
      r.id === 'a1' ? { ...r, version: 2, history: [{ by: 'kim', text: 'Retried' }] }
      : r.id === 'b2' ? { ...r, version: 2, history: [['Kim', 'Approved access']] }
      : r.id === 'c3' ? { ...r, version: 2, history: [['echo', 'Paused']] } : r), principal: who });
    assert.deepEqual(client.read().changes.map(c => [c.id, c.mine]), [['a1', true], ['b2', true], ['c3', false]]);
  });

  test('without a principal nothing is mine', () => {
    const client = createClient(fixture(1));
    client.accept(fixture(2, r => r.id === 'a1' ? { ...r, version: 2, history: [['kim', 'Retried']] } : r));
    assert.equal(client.read().changes[0].mine, false);
    assert.equal(client.read().principal, null);
  });

  test('changes describe only the last accepted revision; stale snapshots keep them', () => {
    const client = createClient(fixture(1));
    client.accept(fixture(2, r => r.id === 'a1' ? { ...r, version: 2 } : r));
    assert.deepEqual(client.read().changes.map(c => c.id), ['a1']);
    assert.equal(client.accept(fixture(1, r => r.id === 'c3' ? { ...r, version: 9 } : r)), false);
    assert.deepEqual(client.read().changes.map(c => c.id), ['a1']);
    client.accept(fixture(3, r => r.id === 'a1' ? { ...r, version: 2 } : r));
    assert.deepEqual(client.read().changes, []);
  });
});

describe('time', () => {
  test('view.now is the snapshot clock, never a local one', () => {
    const client = createClient(fixture(1));
    assert.equal(client.read().now, null);
    client.accept({ ...fixture(2), now: 1234 });
    assert.equal(client.read().now, 1234);
    client.accept(fixture(3));
    assert.equal(client.read().now, null);
  });

  test('record.since is carried through projection', () => {
    const client = createClient(fixture(1, r => ({ ...r, since: 77 })));
    assert.equal(client.record('a1').since, 77);
  });
});

describe('grouping and columns', () => {
  test('groups follow signal by default, in severity order', () => {
    const client = createClient(fixture(1, r => r, [{ id: 'all', label: 'All', ids: ['w1', 'e5', 'd4', 'c3', 'b2', 'a1'] }]));
    const view = client.dispatch('lens', 'all');
    assert.equal(view.groupBy, 'signal');
    assert.deepEqual(view.columns, [{ key: 'title', label: 'Title' }, { key: 'status', label: 'Status' }, { key: 'age', label: 'Age' }, { key: 'owner', label: 'Owner' }]);
    assert.deepEqual(view.groups.map(g => [g.key, g.state, g.rows.map(r => r.id)]), [
      ['error', 'error', ['a1']], ['blocked', 'blocked', ['b2']], ['working', 'working', ['c3']],
      ['done', 'done', ['d4']], ['idle', 'idle', ['e5', 'w1']]
    ]);
    for (const g of view.groups) assert.equal(typeof g.label, 'string');
    assert.notEqual(view.groups[0].label, 'error', 'signal groups carry the state label');
  });

  test('lens.groupBy groups by a record field and lens.columns pass through', () => {
    const columns = [{ key: 'status', label: 'Status' }, { key: 'Owner', label: 'Owner' }];
    const client = createClient(fixture(1, r => r.id === 'e5' ? { ...r, kind: undefined } : r,
      [{ id: 'all', label: 'All', ids: ['w1', 'e5', 'd4', 'c3', 'b2', 'a1'], groupBy: 'kind', columns }]));
    const view = client.dispatch('lens', 'all');
    assert.equal(view.groupBy, 'kind');
    assert.deepEqual(view.columns, columns);
    assert.deepEqual(view.groups.map(g => [g.key, g.label, g.state, g.rows.map(r => r.id)]), [
      ['task', 'task', 'error', ['a1', 'b2', 'c3', 'd4']], ['—', 'None', 'idle', ['e5']], ['agent', 'agent', 'idle', ['w1']]
    ]);
    assert.equal(cell(view.rows[0], columns[1].key).value, 'Kim');
  });

  test('with groupBy, rows and stepping follow the group order', () => {
    // Groups appear in the order of their most severe row; rows follow the groups.
    const client = createClient(fixture(1, r => r.id === 'c3' ? { ...r, kind: 'batch' } : r,
      [{ id: 'all', label: 'All', ids: ['w1', 'e5', 'd4', 'c3', 'b2', 'a1'], groupBy: 'kind' }]));
    const view = client.dispatch('lens', 'all');
    assert.deepEqual(view.groups.map(g => [g.key, g.rows.map(r => r.id)]),
      [['task', ['a1', 'b2', 'd4', 'e5']], ['batch', ['c3']], ['agent', ['w1']]]);
    assert.deepEqual(ids(view), ['a1', 'b2', 'd4', 'e5', 'c3', 'w1'], 'not severity order (c3 is working)');
    client.dispatch('inspect', 'b2');
    assert.equal(client.dispatch('next').selected, 'd4');
    assert.equal(client.dispatch('next').selected, 'e5');
    assert.equal(client.dispatch('next').selected, 'c3');
    assert.equal(client.read().position, 4);
  });

  test('groups reflect the signal filter while the ledger stays whole', () => {
    const client = createClient(fixture(1));
    client.dispatch('lens', 'batch');
    const view = client.dispatch('signal', 'done');
    assert.deepEqual(view.groups.map(g => g.key), ['done']);
    assert.equal(view.ledger[0].count, 3);
  });

  test('dispatch group switches grouping per lens and rejects unknown keys', () => {
    const client = createClient(fixture(1, r => r.id === 'a1' ? { ...r, owner: 'atlas' } : r));
    assert.deepEqual(client.read().grouping.map(g => g.key), ['signal', 'status', 'owner']);
    client.dispatch('table');
    const grouped = client.dispatch('group', 'owner');
    assert.equal(grouped.layout, 'groups');
    assert.equal(grouped.groupBy, 'owner');
    assert.deepEqual(grouped.groups.map(g => [g.label, g.rows.map(r => r.id)]), [['atlas', ['a1']], ['None', ['b2']]]);
    assert.equal(client.dispatch('lens', 'batch').groupBy, 'signal', 'grouping is kept per lens');
    assert.equal(client.dispatch('lens', 'inbox').groupBy, 'owner');
    assert.throws(() => client.dispatch('group', 'title'), /Unknown grouping/);
  });
});

describe('column resolution', () => {
  const builtin = [{ key: 'title', label: 'Title' }, { key: 'status', label: 'Status' }, { key: 'age', label: 'Age' }, { key: 'owner', label: 'Owner' }];
  const columnsIn = (client, lens) => (lens === 'results' ? client.dispatch('search', 'item') : client.dispatch('lens', lens)).columns;

  test('default: Title, Status, Age, Owner in every view', () => {
    const client = createClient(fixture(1));
    for (const lens of ['inbox', 'batch', 'results']) assert.deepEqual(columnsIn(client, lens), builtin, lens);
  });

  test('title is a column key: first, later, absent, or no columns at all', () => {
    const shapes = [
      [['title', 'Owner'], [{ key: 'title', label: 'Title' }, { key: 'Owner', label: 'Owner' }]],
      [['status', 'title'], [{ key: 'status', label: 'Status' }, { key: 'title', label: 'Title' }]],
      [['Owner', 'age'], [{ key: 'Owner', label: 'Owner' }, { key: 'age', label: 'Age' }]],
      [[{ key: 'title', label: 'Name' }], [{ key: 'title', label: 'Name' }]],
      [[], []]
    ];
    for (const [columns, want] of shapes) {
      const client = createClient(fixture(1, r => ({ ...r, since: 1 }), [{ id: 'batch', label: 'Batch', ids: ['a1', 'c3'], columns }]));
      const view = client.dispatch('lens', 'batch');
      assert.deepEqual(view.columns, want, JSON.stringify(columns));
      assert.deepEqual(view.columns.map(c => cell(view.rows[0], c.key)?.key ?? null),
        want.map(c => ['title', 'Owner', 'status', 'age'].includes(c.key) ? c.key : null), 'every column resolves through cell');
    }
    const snap = createClient({ ...fixture(1), columns: ['status'] });
    assert.deepEqual(snap.read().columns, [{ key: 'status', label: 'Status' }], 'snapshot columns without title leave it out');
  });

  test('snapshot.columns: keys and {key, label}, resolved to {key, label} in order', () => {
    const client = createClient({ ...fixture(1), columns: ['Team', 'owner', { key: 'Size', label: 'Bytes' }, 'status'] });
    const want = [{ key: 'Team', label: 'Team' }, { key: 'owner', label: 'Owner' }, { key: 'Size', label: 'Bytes' }, { key: 'status', label: 'Status' }];
    for (const lens of ['inbox', 'batch', 'results']) assert.deepEqual(columnsIn(client, lens), want, lens);
  });

  test('lens.columns override the snapshot in that lens only', () => {
    const client = createClient({ ...fixture(1, r => r, [{ id: 'batch', label: 'Batch', ids: ['a1'], columns: ['age', { key: 'Owner', label: 'Who' }] }]),
      columns: ['status'] });
    assert.deepEqual(columnsIn(client, 'batch'), [{ key: 'age', label: 'Age' }, { key: 'Owner', label: 'Who' }]);
    assert.deepEqual(columnsIn(client, 'inbox'), [{ key: 'status', label: 'Status' }]);
    assert.deepEqual(columnsIn(client, 'results'), [{ key: 'status', label: 'Status' }]);
  });

  test('a lens with the id inbox configures that view instead of clashing with it', () => {
    const lenses = [
      { id: 'inbox', label: 'Queue', ids: ['c3'], columns: ['age', 'status'], signals: { error: 'Broken' } },
      { id: 'batch', label: 'Batch', ids: ['a1', 'c3', 'd4'] }
    ];
    const client = createClient(fixture(1, r => r, lenses));
    const view = client.read();
    assert.deepEqual(view.lenses.map(l => [l.id, l.label, l.count]), [['inbox', 'Inbox', 2], ['batch', 'Batch', 3]],
      'one entry each; the built-in label and membership stay');
    assert.deepEqual(ids(view), ['a1', 'b2'], 'membership is still attention, not ids');
    assert.deepEqual(view.columns, [{ key: 'age', label: 'Age' }, { key: 'status', label: 'Status' }]);
    assert.equal(view.signals.error, 'Broken');
    assert.equal(client.dispatch('lens', 'batch').signals.error, createClient(fixture(1)).read().signals.error, 'signal names stay in their view');
    assert.deepEqual(client.read().columns, builtin);
  });
});

describe('connect v2', () => {
  test('a stale reply after a newer revision changes neither rows nor attribution', async () => {
    const { api, conn, revisions } = await connected();
    api.emit(2);
    await flush();
    api.onInvoke = () => fixture(4, r => r.id === 'a1' ? { ...r, version: 2, history: [['kim', 'Retried']] } : r);
    await conn.invoke({ id: 'retry', target: 'a1', version: 1 });
    const before = conn.client.read();
    api.resolve(1, fixture(3, r => r.id === 'c3' ? { ...r, version: 5, status: 'failed' } : r));
    await flush();
    assert.deepEqual(revisions, [1, 4]);
    assert.deepEqual(conn.client.read(), before);
    assert.deepEqual(conn.client.read().changes.map(c => [c.id, c.by]), [['a1', 'kim']]);
  });
});

describe('deterministic replay', () => {
  test('two clients fed the same snapshots and dispatches read equal views', () => {
    const snapshots = [
      v2(1, r => r, { now: 1000, principal: { id: 'kim', label: 'Kim' } }),
      v2(2, r => r.id === 'b2' ? { ...r, version: 2, attention: false, history: [['echo', 'Took it']] } : r,
        { now: 2000, principal: { id: 'kim', label: 'Kim' } }),
      v2(3, r => r.id === 'a1' ? null : r, { now: 3000 }),
      v2(4, r => r.id === 'c3' ? { ...r, version: 2, attention: true } : r, { now: 4000 })
    ];
    const script = [
      ['inspect', 'b2'], ['accept', 1], ['filter', 'item'], ['table'], ['accept', 0], ['accept', 2],
      ['lens', 'batch'], ['signal', 'error'], ['clear'], ['inspect', 'c3'], ['accept', 3], ['next'],
      ['search', 'item'], ['signal', 'working'], ['groups']
    ];
    const run = () => {
      const client = createClient(snapshots[0]);
      const views = [client.read()];
      for (const [op, value] of script) {
        if (op === 'accept') client.accept(structuredClone(snapshots[value]));
        else client.dispatch(op, value);
        views.push(client.read());
      }
      return { views, search: client.search('item'), plan: client.prepare('start', null) };
    };
    const a = run(), b = run();
    assert.deepEqual(a, b);
    // The trace really did exercise detachment and attribution.
    assert.ok(a.views.some(v => v.detached));
    assert.ok(a.views.some(v => v.changes.some(c => c.by === 'echo')));
  });
});

// ---------------------------------------------------------------------------
// since(): who changed what after a revision, from one snapshot
// ---------------------------------------------------------------------------

describe('since', () => {
  const entry = (rev, by, text, kind = 'human') => ({ by, text, at: rev * 1000, kind, rev });
  const snapshot = (revision, extra = {}) => ({
    revision, ontology, records: [
      rec('d4', 'complete', { history: [entry(4, 'kim', 'Closed'), entry(1, 'System', 'Recorded', 'system')] }),
      rec('a1', 'failed', { history: [entry(2, 'echo', 'Broke', 'agent'), entry(1, 'System', 'Recorded', 'system')] }),
      rec('c3', 'active', { history: [entry(1, 'System', 'Recorded', 'system')] }),
      rec('e5', 'parked', { history: [['kim', 'Legacy pair']] }),
      rec('b2', 'held', { history: [{ by: 'kim', text: 'No revision' }] }),
      rec('f6', 'parked'),
      ...(extra.records || [])
    ]
  });

  test('reports records whose newest entry is after the revision, sorted by rev', () => {
    const client = createClient(snapshot(4));
    assert.deepEqual(client.since(1), [
      { id: 'a1', title: 'Item a1', signal: 'error', by: 'echo', kind: 'agent', text: 'Broke', at: 2000, rev: 2 },
      { id: 'd4', title: 'Item d4', signal: 'done', by: 'kim', kind: 'human', text: 'Closed', at: 4000, rev: 4 }
    ]);
    assert.deepEqual(client.since(2).map(c => c.id), ['d4']);
    assert.deepEqual(client.since(4), []);
    assert.deepEqual(client.since(0).map(c => c.id), ['c3', 'a1', 'd4'], 'fixture entries count after 0, in rev order');
    assert.deepEqual(client.since(-1).map(c => c.id), ['c3', 'a1', 'd4'], 'entries without rev are never reported');
  });

  test('includes incoming participant chat after the revision, sorted by rev', () => {
    const client = createClient({
      ...snapshot(5),
      participants: [
        { id: 'kim', kind: 'human', state: 'idle', you: true, chat: [] },
        { id: 'atlas', kind: 'agent', state: 'working', chat: [
          { by: 'atlas', kind: 'agent', text: 'Old note', at: 1000, rev: 1 },
          { by: 'kim', kind: 'human', text: 'Outgoing reply', at: 2500, rev: 3 },
          { by: 'atlas', kind: 'agent', text: 'Check a1', about: 'a1', at: 3000, rev: 3 },
          { by: 'atlas', kind: 'agent', text: 'All set', at: 5000, rev: 5 }
        ] }
      ]
    });
    assert.deepEqual(client.since(1), [
      { id: 'a1', title: 'Item a1', signal: 'error', by: 'echo', kind: 'agent', text: 'Broke', at: 2000, rev: 2 },
      { said: true, by: 'atlas', kind: 'agent', text: 'Check a1', about: 'a1', at: 3000, rev: 3 },
      { id: 'd4', title: 'Item d4', signal: 'done', by: 'kim', kind: 'human', text: 'Closed', at: 4000, rev: 4 },
      { said: true, by: 'atlas', kind: 'agent', text: 'All set', at: 5000, rev: 5 }
    ]);
  });

  test('needs no baseline: a fresh client answers for any earlier revision', () => {
    const fresh = createClient(snapshot(4));
    const old = createClient({ ...snapshot(1), records: snapshot(1).records.map(r => ({ ...r, history: r.history?.slice(-1) })) });
    old.accept(snapshot(4));
    assert.deepEqual(fresh.since(1), old.since(1));
    // changes are relative to the previous accept; since() is not.
    assert.deepEqual(fresh.read().changes, []);
    assert.ok(fresh.since(1).length > 0);
  });

  test('reads only the newest entry of the current snapshot', () => {
    const client = createClient(snapshot(4));
    // a1 is touched again at 5; the older entry at 2 is no longer reported separately.
    client.accept({ ...snapshot(5), records: snapshot(5).records.map(r => r.id === 'a1'
      ? { ...r, version: 2, status: 'complete', history: [entry(5, 'kim', 'Fixed'), ...r.history] } : r) });
    assert.deepEqual(client.since(1).map(c => [c.id, c.rev, c.text, c.signal]),
      [['d4', 4, 'Closed', 'done'], ['a1', 5, 'Fixed', 'done']]);
    // A removed record has no entry left to report.
    client.accept({ ...snapshot(6), records: snapshot(6).records.filter(r => r.id !== 'd4') });
    assert.deepEqual(client.since(1).map(c => c.id), ['a1']);
  });
});

// ---------------------------------------------------------------------------
// own vs mine, and the reply to an operation before any hint
// ---------------------------------------------------------------------------

function tinyKernel() {
  const all = ['t1', 't2', 't3', 't4'].map((id, i) =>
    ({ id, title: 'Task ' + id, status: 'held', version: 1, rank: i, history: [{ at: 0, by: 'System', kind: 'system', rev: 1, text: 'Recorded' }] }));
  return createKernel({
    clock: () => 1000, ontology,
    records: () => all,
    ops: { 'task.finish': { label: 'Finish', on: 'task', about: 'Finish a task.', when: r => r.status === 'held',
      apply: r => { r.status = 'complete'; } } },
    kind: () => 'task',
    describe: r => ({ ...r, attention: r.status === 'held' }),
    may: () => true,
    participants: [{ id: 'kim', kind: 'human' }],
    view: () => ({})
  });
}

describe('own and mine across two sessions of one principal', () => {
  test('the acting session advances; the other stays pinned on the record, detached', async () => {
    const core = tinyKernel();
    const api = { snapshot: () => core.snapshot('kim'), invoke: r => core.invoke(r, 'kim'), subscribe: fn => core.subscribe(fn) };
    const seen = { a: [], b: [] };
    const a = await connect(api, v => seen.a.push(v));
    const b = await connect(api, v => seen.b.push(v));
    for (const s of [a, b]) s.client.dispatch('inspect', 't2');
    assert.deepEqual(a.client.read().rows.map(r => r.id), ['t1', 't2', 't3', 't4']);

    await a.invoke({ id: 'task.finish' });
    await flush(); await flush();

    const va = a.client.read(), vb = b.client.read();
    assert.equal(va.revision, 2);
    assert.equal(vb.revision, 2);
    assert.deepEqual(va.changes.map(c => [c.id, c.by, c.mine, c.own]), [['t2', 'kim', true, true]]);
    assert.deepEqual(vb.changes.map(c => [c.id, c.by, c.mine, c.own]), [['t2', 'kim', true, false]],
      'the same identity on another client is mine, not own');
    // The acting client moves on to the row now at that position.
    assert.equal(va.selected, 't3');
    assert.equal(va.detached, false);
    // The other client keeps the record it was reading.
    assert.equal(vb.selected, 't2');
    assert.equal(vb.detached, true);
    assert.equal(vb.record.status, 'complete');
    assert.deepEqual([seen.a.length, seen.b.length], [2, 2], 'each published the new revision once');
    a.close(); b.close();
  });

  test('acting on the last row selects the new last row, and an emptied view closes', async () => {
    const core = tinyKernel();
    const api = { snapshot: () => core.snapshot('kim'), invoke: r => core.invoke(r, 'kim') };
    const conn = await connect(api, () => {});
    conn.client.dispatch('inspect', 't4');
    await conn.invoke({ id: 'task.finish' });
    assert.equal(conn.client.read().selected, 't3');
    for (const id of ['t3', 't2']) { await conn.invoke({ id: 'task.finish', target: id, version: 1 }); }
    assert.equal(conn.client.read().selected, 't1');
    await conn.invoke({ id: 'task.finish' });
    assert.equal(conn.client.read().rows.length, 0);
    assert.equal(conn.client.read().selected, null);
  });

  test('a plain accept is never own, even with the same principal', () => {
    const core = tinyKernel();
    const client = createClient(core.snapshot('kim'));
    client.dispatch('inspect', 't1');
    client.accept(core.invoke({ id: 'task.finish', target: 't1', version: 1 }, 'kim'));
    assert.deepEqual(client.read().changes.map(c => [c.mine, c.own]), [[true, false]]);
    assert.equal(client.read().selected, 't1', 'without own, the record stays under inspection');
    client.accept(core.invoke({ id: 'task.finish', target: 't2', version: 1 }, 'kim'), true);
    assert.equal(client.read().selected, 't1', 'own advances only a record its operation moved out of view');
  });
});

describe('connect applies its own reply before a hint that arrived meanwhile', () => {
  test('a hint during the invoke fetches nothing until the reply is applied', async () => {
    const order = [];
    const { api, conn, revisions } = await connected(v => order.push([v.revision, v.changes.map(c => c.own)]));
    let reply;
    api.onInvoke = () => new Promise(r => { reply = r; });
    const invoking = conn.invoke({ id: 'retry', target: 'a1', version: 1 });
    await flush();
    api.emit(2);
    await flush();
    assert.equal(api.pending.length, 1, 'no snapshot fetched while the operation is in flight');
    reply(fixture(2, r => r.id === 'a1' ? { ...r, version: 2, history: [{ by: 'me', text: 'Retried', rev: 2 }] } : r));
    await invoking;
    assert.deepEqual(order, [[1, []], [2, [true]]], 'the reply is published as own, first');
    // The hint is then honoured once; an equal revision is not republished.
    await flush();
    assert.equal(api.pending.length, 2);
    api.resolve(1, fixture(2));
    await flush();
    assert.deepEqual(revisions, [1, 2]);
  });

  test('a newer snapshot asked for by the hint lands after the reply, as someone else\'s', async () => {
    const { api, conn, revisions } = await connected();
    let reply;
    api.onInvoke = () => new Promise(r => { reply = r; });
    const invoking = conn.invoke({ id: 'retry', target: 'a1', version: 1 });
    await flush();
    api.emit(3);
    reply(fixture(2, r => r.id === 'a1' ? { ...r, version: 2 } : r));
    await invoking;
    await flush();
    assert.equal(api.pending.length, 2);
    api.resolve(1, fixture(3, r => r.id === 'a1' ? { ...r, version: 2 }
      : r.id === 'c3' ? { ...r, version: 2, history: [{ by: 'echo', text: 'Moved', rev: 3 }] } : r));
    await flush();
    assert.deepEqual(revisions, [1, 2, 3]);
    assert.deepEqual(conn.client.read().changes.map(c => [c.id, c.by, c.own]), [['c3', 'echo', false]]);
  });
});

test('a lens grouped by a field: the field is each group\'s heading and is not repeated as a column', () => {
  const records = [
    { id: 'a', version: 1, title: 'A', status: 'ok', facts: [['Owner', 'Search'], ['Kind', 'Release']] },
    { id: 'b', version: 1, title: 'B', status: 'ok', facts: [['Owner', 'Payments'], ['Kind', 'Ops']] },
    { id: 'c', version: 1, title: 'C', status: 'ok', facts: [['Owner', 'Search'], ['Kind', 'Ops']] }];
  const client = createClient({ revision: 1, ontology: { ok: 'done' }, records, columns: ['status', 'Owner', 'Kind'],
    lenses: [{ id: 'all', label: 'All', ids: ['a', 'b', 'c'], groupBy: 'Owner' }] });
  client.dispatch('lens', 'all');
  const grouped = client.read();
  assert.equal(grouped.groupBy, 'Owner');
  assert.deepEqual(grouped.groups.map(g => [g.label, g.rows.map(r => r.id)]), [['Search', ['a', 'c']], ['Payments', ['b']]]);
  assert.deepEqual(grouped.columns.map(c => c.key), ['status', 'Kind'], 'Owner is the heading');
  assert.deepEqual(grouped.rows.map(r => groupKey(r, 'Owner')), ['Search', 'Search', 'Payments']);
  client.dispatch('table');
  assert.deepEqual(client.read().columns.map(c => c.key), ['status', 'Owner', 'Kind'], 'a table has no headings, so the column returns');
});

test('connect().invoke executes mutations in strict per-session FIFO order', async () => {
  let rev = 1, v1 = 1, v2 = 1;
  const order = [];
  const gates = [];
  const snap = () => ({
    revision: rev,
    records: [
      { id: 'R-1', version: v1, title: 'First', status: 'error', attention: true, actions: [{ id: 'a.one', label: 'One' }] },
      { id: 'R-2', version: v2, title: 'Second', status: 'blocked', attention: true, actions: [{ id: 'a.two', label: 'Two' }] }
    ]
  });
  const api = {
    snapshot: async () => snap(),
    invoke: req => new Promise(resolve => {
      order.push('start:' + req.id);
      gates.push(() => {
        rev++;
        if (req.target === 'R-1') v1++; else v2++;
        order.push('end:' + req.id);
        resolve(snap());
      });
    })
  };
  const session = await connect(api, () => {});
  const p1 = session.invoke({ id: 'a.one', target: 'R-1' });
  const p2 = session.invoke({ id: 'a.two', target: 'R-2' });
  await new Promise(r => setTimeout(r, 10));
  assert.deepEqual(order, ['start:a.one'], 'second mutation waits behind first in FIFO lane');
  gates.shift()();
  await p1;
  await new Promise(r => setTimeout(r, 10));
  assert.deepEqual(order, ['start:a.one', 'end:a.one', 'start:a.two']);
  gates.shift()();
  await p2;
  assert.deepEqual(order, ['start:a.one', 'end:a.one', 'start:a.two', 'end:a.two']);
  session.close();
});
