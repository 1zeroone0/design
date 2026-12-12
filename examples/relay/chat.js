// Standalone decoupled ChatApi demo adapter for Relay.
// Lives completely outside examples/relay/core.js: the kernel never stores chat,
// and this adapter reads the domain API snapshot only to answer questions.
export function createRelayChat(api) {
  let seq = 0;
  const turns = [];
  const events = [];
  const listeners = new Set();
  const timers = new Map();
  const emit = event => {
    events.push(event);
    for (const fn of listeners) fn(event);
  };
  const turnMeta = ({ items: _, ...rest }) => rest;

  return {
    snapshot() { return { seq, turns: structuredClone(turns) }; },
    subscribe(after, fn) {
      listeners.add(fn);
      const replay = events.filter(e => e.seq > after);
      if (replay.length) queueMicrotask(() => { if (listeners.has(fn)) for (const e of replay) fn(e); });
      return () => listeners.delete(fn);
    },
    async send({ id, to, text, about }) {
      if (turns.some(t => t.id === id)) return;
      const turn = { id, by: 'Operator', ...(to ? { to } : {}), text, ...(about ? { about } : {}), at: Date.now(), state: 'working', items: [] };
      turns.push(turn);
      emit({ seq: ++seq, turn: turnMeta(turn) });
      const stepId = id + ':step';
      const step = { id: stepId, kind: 'step', label: about ? 'Inspect ' + about : 'Read workspace', state: 'working', text: 'Reading snapshot…' };
      turn.items.push(step);
      emit({ seq: ++seq, on: id, item: { ...step } });

      let reply = 'Checked the latest snapshot.', ok = true;
      try {
        const snap = await api.snapshot();
        const rec = about && snap.records.find(r => r.id === about);
        reply = rec
          ? `${rec.id} (${rec.status}): ${rec.lead?.headline || rec.title}`
          : `${snap.records.length} records at revision ${snap.revision}.`;
      } catch {
        ok = false;
        reply = 'Unable to read the latest snapshot.';
      }
      const timer = setTimeout(() => {
        timers.delete(id);
        if (turn.state !== 'working') return;
        step.state = ok ? 'done' : 'error';
        step.text = ok ? 'Snapshot read' : 'Snapshot failed';
        emit({ seq: ++seq, on: id, item: { ...step } });
        if (ok) {
          const item = { id: id + ':text', kind: 'text', state: 'done', text: reply };
          turn.items.push(item);
          emit({ seq: ++seq, on: id, item: { ...item } });
          turn.state = 'done';
        } else {
          turn.state = 'error';
          turn.note = reply;
        }
        emit({ seq: ++seq, turn: turnMeta(turn) });
      }, 40);
      timers.set(id, timer);
    },
    stop(turnId) {
      const turn = turns.find(t => t.id === turnId);
      if (!turn || turn.state !== 'working') return;
      clearTimeout(timers.get(turnId));
      timers.delete(turnId);
      turn.state = 'idle';
      turn.note = 'Stopped by operator.';
      for (const it of turn.items) if (it.state === 'working' || it.state === 'blocked') it.state = 'idle';
      emit({ seq: ++seq, turn: turnMeta(turn) });
    },
    close() {
      for (const t of timers.values()) clearTimeout(t);
      timers.clear();
      listeners.clear();
    }
  };
}
