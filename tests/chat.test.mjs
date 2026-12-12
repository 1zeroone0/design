import test from 'node:test';
import assert from 'node:assert/strict';
import { createChat, connectChat } from '../dist/chat.js';

test('createChat: monotonic seq, epoch reset, offset-checked streaming, and gap self-healing', () => {
  const c = createChat({ seq: 2, epoch: 'run-1', turns: [] });
  assert.equal(c.read().state, 'idle');

  // Stale event is dropped.
  assert.deepEqual(c.apply({ seq: 2, turn: { id: 't-1', by: 'Operator', text: 'Check RUN-184', state: 'working' } }), { applied: false });

  // New turn + working text item + offset-checked deltas.
  assert.equal(c.apply({ seq: 3, turn: { id: 't-1', by: 'Operator', to: 'atlas', text: 'Check RUN-184', about: 'RUN-184', state: 'working' } }).applied, true);
  const vBefore = c.read();
  assert.equal(vBefore.state, 'working');
  assert.equal(c.apply({ seq: 4, on: 't-1', item: { id: 'i-1', kind: 'text', state: 'working', text: 'Checking' } }).applied, true);
  assert.equal(c.apply({ seq: 5, on: 't-1', item: 'i-1', offset: 8, chunk: ' posting...' }).applied, true);
  assert.equal(c.read().turns[0].items[0].text, 'Checking posting...');
  // Previous view stays internally self-consistent (turnsFor/active read its captured snapshot).
  assert.equal(vBefore.turnsFor('atlas')[0].items.length, 0);

  // Offset mismatch signals a gap and does not corrupt text.
  assert.deepEqual(c.apply({ seq: 6, on: 't-1', item: 'i-1', offset: 99, chunk: 'BAD' }), { applied: false, gap: true });
  assert.equal(c.read().turns[0].items[0].text, 'Checking posting...');

  // Whole-item upsert heals any gap cleanly.
  assert.equal(c.apply({ seq: 7, on: 't-1', item: { id: 'i-1', kind: 'text', state: 'done', text: 'Missing 1 posting.' } }).applied, true);
  assert.equal(c.read().turns[0].items[0].text, 'Missing 1 posting.');

  // New epoch resets seq cleanly even when seq drops back to 1.
  assert.equal(c.apply({ snapshot: { seq: 1, epoch: 'run-2', turns: [] } }).applied, true);
  assert.equal(c.read().seq, 1);
  assert.equal(c.read().turns.length, 0);

  // Late snapshot from a retired epoch is rejected (never reverts to run-1).
  assert.equal(c.apply({ snapshot: { seq: 99, epoch: 'run-1', turns: [{ id: 'stale', by: 'Op', text: 'Old', state: 'done', items: [] }] } }).applied, false);
  assert.equal(c.read().epoch, 'run-2');
  assert.equal(c.read().turns.length, 0);
});

test('createChat: terminal turn settlement closes open items and flags unresolved gaps for resync', () => {
  const c = createChat({
    seq: 1,
    turns: [{
      id: 't-1', by: 'Operator', text: 'Investigate', state: 'working',
      items: [
        { id: 's-1', kind: 'step', label: 'Search records', state: 'working', text: 'Running…' },
        { id: 'a-1', kind: 'ask', label: 'Retry?', state: 'blocked', text: 'Confirm retry' },
        { id: 'txt-1', kind: 'text', state: 'working', text: 'Part 1' }
      ]
    }]
  });
  // Single offset gap followed immediately by terminal settlement requests snapshot resync.
  assert.deepEqual(c.apply({ seq: 2, on: 't-1', item: 'txt-1', offset: 20, chunk: 'Part 3' }), { applied: false, gap: true });
  const settled = c.apply({ seq: 3, turn: { id: 't-1', by: 'Operator', text: 'Investigate', state: 'idle', note: 'Stopped by user' } });
  assert.equal(settled.applied, true);
  assert.equal(settled.needsResync, true);
  const t = c.read().turns[0];
  assert.equal(t.state, 'idle');
  assert.equal(t.note, 'Stopped by user');
  assert.deepEqual(t.items.map(i => i.state), ['idle', 'idle', 'idle']);

  // Unseen item chunk (or item before turn) followed by terminal settlement also flags needsResync.
  const c2 = createChat({ seq: 1, turns: [] });
  assert.deepEqual(c2.apply({ seq: 2, on: 't-2', item: { id: 't-2:txt', kind: 'text', state: 'done', text: 'Early item' } }), { applied: false, gap: true });
  assert.equal(c2.apply({ seq: 3, turn: { id: 't-2', by: 'Op', text: 'Hi', state: 'done' } }).needsResync, true);
  const c3 = createChat({ seq: 1, turns: [{ id: 't-3', by: 'Op', text: 'Hi', state: 'working', items: [] }] });
  assert.deepEqual(c3.apply({ seq: 2, on: 't-3', item: 't-3:txt', offset: 0, chunk: 'Chunk for unseen item' }), { applied: false, gap: true });
  assert.equal(c3.apply({ seq: 3, turn: { id: 't-3', by: 'Op', text: 'Hi', state: 'done' } }).needsResync, true);
});

test('createChat: turnsFor isolates targeted and untargeted turns strictly', () => {
  const c = createChat({
    seq: 2,
    turns: [
      { id: 't-solo', by: 'Op', text: 'Solo prompt', state: 'working', items: [] },
      { id: 't-atlas', by: 'Op', to: 'atlas', text: 'Atlas prompt', state: 'done', items: [] }
    ]
  });
  const v = c.read();
  assert.deepEqual(v.turnsFor().map(t => t.id), ['t-solo', 't-atlas']);
  assert.deepEqual(v.turnsFor(null).map(t => t.id), ['t-solo']);
  assert.deepEqual(v.turnsFor('atlas').map(t => t.id), ['t-atlas']);
  assert.equal(v.active('atlas'), null, 'untargeted working turn does not appear active for atlas');
  assert.equal(v.active(null)?.id, 't-solo');
});

test('connectChat: capability by omission, collision-free turn ids, single-gap terminal resync, and snapshot-only refresh', async () => {
  let listener;
  let snap = { seq: 1, turns: [] };
  const sent = [];
  let snapshotsRead = 0;
  const api = {
    snapshot: async () => { snapshotsRead++; return snap; },
    subscribe(after, fn) { listener = fn; return () => { listener = null; }; },
    send: async req => { sent.push(req); }
  };
  let latest;
  const conn = await connectChat(api, v => { latest = v; });
  try {
    assert.equal(conn.canStop, false);
    assert.equal(conn.canAnswer, false);
    await assert.rejects(() => conn.stop('t-1'), /does not support stopping/);
    await assert.rejects(() => conn.answer('a-1', {}), /does not support answering/);

    const id = await conn.send({ to: 'atlas', text: 'Find mismatches', about: 'RUN-184' });
    assert.equal(sent.length, 1);
    assert.equal(sent[0].id, id);
    assert.equal(sent[0].to, 'atlas');
    assert.equal(sent[0].about, 'RUN-184');

    // Single offset gap followed by terminal settlement triggers automatic snapshot resync.
    listener({ seq: 2, turn: { id, by: 'Operator', to: 'atlas', text: 'Find mismatches', about: 'RUN-184', state: 'working' } });
    listener({ seq: 3, on: id, item: { id: 'i-1', kind: 'text', state: 'working', text: 'Found ' } });
    snap = {
      seq: 5,
      turns: [{ id, by: 'Operator', to: 'atlas', text: 'Find mismatches', about: 'RUN-184', state: 'done',
        items: [{ id: 'i-1', kind: 'text', state: 'done', text: 'Found 2 mismatches.' }] }]
    };
    listener({ seq: 4, on: id, item: 'i-1', offset: 12, chunk: 'mismatches.' });
    listener({ seq: 5, turn: { id, by: 'Operator', to: 'atlas', text: 'Find mismatches', about: 'RUN-184', state: 'done' } });
    await new Promise(r => setTimeout(r, 20));
    assert.ok(snapshotsRead >= 2, 'single gap + terminal settlement triggered resync');
    assert.equal(latest.seq, 5);
    assert.equal(latest.turns[0].items[0].text, 'Found 2 mismatches.');
  } finally {
    conn.close();
  }

  // Snapshot-only adapter (subscribe omitted) refreshes automatically after send/stop/answer,
  // and two concurrent connections never mint colliding turn IDs.
  let pollSeq = 0;
  const pollTurns = [];
  const pollApi = {
    snapshot: () => ({ seq: pollSeq, turns: structuredClone(pollTurns) }),
    send(req) { pollSeq++; pollTurns.push({ ...req, by: 'Op', state: 'working', items: [] }); },
    stop(id) { pollSeq++; const t = pollTurns.find(x => x.id === id); if (t) t.state = 'idle'; }
  };
  let viewA, viewB;
  const connA = await connectChat(pollApi, v => { viewA = v; });
  const connB = await connectChat(pollApi, v => { viewB = v; });
  try {
    const [idA, idB] = await Promise.all([
      connA.send({ text: 'First' }),
      connB.send({ text: 'Second' })
    ]);
    assert.notEqual(idA, idB, 'concurrent connections mint distinct turn IDs');
    assert.ok(viewA.turns.some(t => t.id === idA), 'snapshot-only adapter refreshes after send');
    assert.ok(viewB.turns.some(t => t.id === idB));
    await connA.stop(idA);
    assert.equal(viewA.turns.find(t => t.id === idA).state, 'idle', 'snapshot-only adapter refreshes after stop');
  } finally {
    connA.close();
    connB.close();
  }
});
