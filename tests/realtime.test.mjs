import test from 'node:test';
import assert from 'node:assert/strict';
import {connect, createClient} from '../dist/client.js';
import {remote, realtime} from '../dist/http.js';
import {relayServer} from '../examples/relay/serve.mjs';

function makeFakeSocket() {
  return class FakeSocket {
    static all = [];
    constructor() {
      this.readyState = 0;
      this.sent = [];
      this.listeners = new Map();
      FakeSocket.all.push(this);
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    emit(type, ev = {}) {
      if (type === 'open') this.readyState = 1;
      if (type === 'close') this.readyState = 3;
      for (const fn of this.listeners.get(type) || []) fn(ev);
    }
    send(payload) { this.sent.push(JSON.parse(payload)); }
    close() { this.emit('close'); }
  };
}

const listen = (s, port = 0) => new Promise((ok, fail) => {
  s.once('error', fail);
  s.listen(port, '127.0.0.1', () => { s.off('error', fail); ok(s.address().port); });
});
const stop = s => new Promise(ok => { s.closeAllConnections(); s.close(ok); });
const waitFor = (cond, ms = 3000) => new Promise((ok, fail) => {
  const end = Date.now() + ms;
  const tick = () => {
    if (cond()) return ok();
    if (Date.now() > end) return fail(Error('Timed out waiting for condition'));
    setTimeout(tick, 10);
  };
  tick();
});

test('client.accept resets revision fence when server epoch changes', () => {
  const c = createClient({revision: 5, epoch: 'boot-1', records: [{id: 'R-1', status: 'error', attention: true}]});
  assert.equal(c.read().revision, 5);
  // Same epoch, older revision is discarded.
  assert.equal(c.accept({revision: 3, epoch: 'boot-1', records: [{id: 'R-1', status: 'done'}]}), false);
  assert.equal(c.read().revision, 5);
  // New server epoch resets cleanly even though revision dropped back to 1.
  assert.equal(c.accept({revision: 1, epoch: 'boot-2', records: [{id: 'R-1', status: 'done'}]}), true);
  assert.equal(c.read().revision, 1);
  assert.equal(c.record('R-1').signal, 'done');
});

test('remote() resolves /events cleanly when given a relative base', () => {
  const prevLoc = globalThis.location;
  const prevES = globalThis.EventSource;
  const opened = [];
  globalThis.location = {href: 'http://127.0.0.1:4173/app/'};
  globalThis.EventSource = class { constructor(url) { opened.push(url); } close() {} };
  try {
    const stopSub = remote('/atlas').subscribe(() => {});
    stopSub();
    assert.deepEqual(opened, ['http://127.0.0.1:4173/events']);
  } finally {
    if (prevLoc === undefined) delete globalThis.location; else globalThis.location = prevLoc;
    if (prevES === undefined) delete globalThis.EventSource; else globalThis.EventSource = prevES;
  }
});

test('realtime WebSocket: queued mutation rejected on disconnect is never replayed on reconnect', async () => {
  const FakeSocket = makeFakeSocket();
  const api = realtime('ws://127.0.0.1:1/ws', {reconnect: true, WebSocket: FakeSocket});
  try {
    const readP = api.snapshot();
    const writeP = api.invoke({id: 'op.run', target: 'R-1', version: 1, confirmed: false});
    assert.equal(FakeSocket.all.length, 1);
    FakeSocket.all[0].emit('close');
    await assert.rejects(() => writeP, e => e.code === 'offline');
    await waitFor(() => FakeSocket.all.length >= 2, 1000);
    FakeSocket.all[1].emit('open');
    assert.deepEqual(FakeSocket.all[1].sent.map(m => m.method), ['snapshot']);
    FakeSocket.all[1].emit('message', {data: JSON.stringify({id: FakeSocket.all[1].sent[0].id, result: {revision: 1, records: []}})});
    assert.equal((await readP).revision, 1);
  } finally {
    api.close();
  }
});

test('realtime WebSocket: after() handles initial epoch reset, reconnect resync, and close rejection', async () => {
  const FakeSocket = makeFakeSocket();
  const api = realtime('ws://127.0.0.1:1/ws', {reconnect: true, WebSocket: FakeSocket});
  try {
    // Call after(5) before any snapshot has set lastEpoch; first snapshot establishes epoch 'e1'.
    const waitP = api.after(5);
    FakeSocket.all[0].emit('open');
    const req1 = FakeSocket.all[0].sent[0];
    FakeSocket.all[0].emit('message', {data: JSON.stringify({id: req1.id, result: {revision: 5, epoch: 'e1', records: []}})});
    // Server restarts: socket drops, reconnects, standalone waiter triggers snapshot on reconnect and resolves on epoch 'e2'.
    FakeSocket.all[0].emit('close');
    await waitFor(() => FakeSocket.all.length >= 2, 1000);
    FakeSocket.all[1].emit('open');
    assert.deepEqual(FakeSocket.all[1].sent.map(m => m.method), ['snapshot']);
    FakeSocket.all[1].emit('message', {data: JSON.stringify({id: FakeSocket.all[1].sent[0].id, result: {revision: 1, epoch: 'e2', records: []}})});
    const res = await waitP;
    assert.equal(res.epoch, 'e2');
    assert.equal(res.revision, 1);

    // Closing rejects any active waiter instead of leaving it pending.
    const pendingWait = api.after(1);
    api.close();
    await assert.rejects(() => pendingWait, e => e.code === 'offline');
  } finally {
    api.close();
  }
});

test('realtime WebSocket: dual-client live mirror, RPC catalog, and burst coalescing', async () => {
  const server = relayServer();
  const port = await listen(server);
  const wsOp = realtime(`ws://127.0.0.1:${port}/ws`, {reconnect: false});
  const wsAtlas = realtime(`ws://127.0.0.1:${port}/atlas/ws`, {reconnect: false});
  let opView, atlasView, opPaints = 0;
  const op = await connect(wsOp, v => { opView = v; opPaints++; });
  const atlas = await connect(wsAtlas, v => { atlasView = v; });
  try {
    // 1. Operation catalog works over WS.
    const {operations} = await wsAtlas.help();
    assert.ok(operations.some(o => o.id === 'run.retry'));
    assert.ok(!operations.some(o => o.id === 'run.allow'));

    // 2. Real-time dual-client mirror (phone <-> desktop simulation): Atlas reports state, Operator mirrors immediately.
    await atlas.invoke({id: 'report', target: null}, {input: {state: 'working', on: 'RUN-184', note: 'Live over WS'}});
    await waitFor(() => opView?.participants.find(p => p.id === 'atlas')?.note === 'Live over WS');

    // 3. Operator acts; Atlas hears immediately via WS push invalidation.
    await op.invoke({id: 'run.retry', target: 'RUN-184', version: 1});
    await waitFor(() => atlasView?.records?.length !== 0 && atlas.client.record('RUN-184')?.status === 'running');
    assert.equal(atlas.client.record('RUN-184').history[0].by, 'Operator');

    // 4. Error codes are preserved over WS (human-only rule).
    await assert.rejects(
      () => wsAtlas.invoke({id: 'run.allow', target: 'RUN-191', version: 1, confirmed: true}),
      e => e.code === 'forbidden'
    );

    // 5. Burst coalescing: 10 rapid presence updates converge cleanly to the final revision without dropping final state.
    const beforePaints = opPaints;
    for (let i = 0; i < 10; i++) {
      await wsAtlas.invoke({id: 'report', target: null, confirmed: false, input: {state: 'working', on: 'RUN-184', note: 'burst-' + i}});
    }
    await waitFor(() => opView?.participants.find(p => p.id === 'atlas')?.note === 'burst-9');
    assert.equal(opView.participants.find(p => p.id === 'atlas').note, 'burst-9');
    assert.ok(opPaints - beforePaints <= 11);
  } finally {
    op.close();
    atlas.close();
    await stop(server);
  }
});

test('realtime WebSocket: server restart with new epoch auto-reconnects and resyncs cleanly', async () => {
  let s1 = relayServer();
  const port = await listen(s1);
  const statuses = [];
  let view;
  const api = realtime(`ws://127.0.0.1:${port}/ws`, {reconnect: true});
  const session = await connect(api, v => { view = v; }, () => {}, s => statuses.push(s));
  let s2;
  try {
    // Advance s1 to revision 3.
    await session.invoke({id: 'run.retry', target: 'RUN-184', version: 1});
    await session.invoke({id: 'run.pause', target: 'RUN-184', version: 2});
    assert.equal(view.revision, 3);
    assert.equal(session.client.record('RUN-184').status, 'paused');

    // Simulate local Rust/Node kernel restart on the same port (revision resets to 1, new epoch).
    await stop(s1);
    s1 = null;
    await waitFor(() => statuses.includes('reconnecting'));

    s2 = relayServer();
    await listen(s2, port);
    await waitFor(() => view.revision === 1 && session.client.record('RUN-184').status === 'mismatch', 4000);
    assert.equal(statuses.at(-1), 'connected');
  } finally {
    session.close();
    if (s1) await stop(s1);
    if (s2) await stop(s2);
  }
});
