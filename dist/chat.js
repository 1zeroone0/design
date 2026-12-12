// Headless client-side chat projection over any agent runtime / harness (ChatApi).
// Completely independent of ClientApi (the domain kernel never holds chat state):
// monotonic `seq` + `epoch` fence, offset-checked streaming chunks that self-heal
// on whole-item settlement, automatic terminal settlement, and capability by omission.
import { STATUS_ORDER } from './grammar.js';

const STATES = new Set(STATUS_ORDER);
const KINDS = new Set(['text', 'thought', 'step', 'ask']);
const TERMINAL = new Set(['done', 'error', 'idle']);

const validState = s => {
  if (!STATES.has(s)) throw Error(`Invalid chat state "${s}". Expected one of ${STATUS_ORDER.join(', ')}.`);
  return s;
};
const validItem = item => {
  if (!item || typeof item.id !== 'string' || !item.id) throw Error('ChatItem requires a non-empty id.');
  if (!KINDS.has(item.kind)) throw Error(`Invalid ChatItem kind "${item.kind}".`);
  validState(item.state);
  return {
    id: item.id,
    kind: item.kind,
    state: item.state,
    text: String(item.text ?? ''),
    ...(item.label != null ? { label: String(item.label) } : {}),
    ...(item.input?.length ? { input: item.input } : {})
  };
};
const settleItems = (items, turnState) => {
  if (!TERMINAL.has(turnState)) return items;
  const settled = turnState === 'done' ? 'done' : 'idle';
  return items.map(it => (it.state === 'working' || it.state === 'blocked') ? { ...it, state: settled } : it);
};
const normalizeTurn = (t, prevItems = []) => {
  if (!t || typeof t.id !== 'string' || !t.id) throw Error('ChatTurn requires a non-empty id.');
  const state = validState(t.state ?? 'idle');
  const rawItems = Array.isArray(t.items) ? t.items.map(validItem) : prevItems;
  return {
    id: t.id,
    by: String(t.by ?? ''),
    ...(t.to != null ? { to: String(t.to) } : {}),
    text: String(t.text ?? ''),
    ...(t.about != null ? { about: String(t.about) } : {}),
    ...(t.at != null ? { at: t.at } : {}),
    state,
    ...(t.note != null ? { note: String(t.note) } : {}),
    items: settleItems(rawItems, state)
  };
};

export function createChat(initial) {
  let seq = -1, epoch = null, turns = [], byId = new Map();
  const retiredEpochs = new Set();
  const gapped = new Set();

  const clearTurnGaps = turnId => {
    const prefix = `${turnId}\0`;
    for (const k of gapped) if (k.startsWith(prefix)) gapped.delete(k);
  };
  const hasTurnGaps = turnId => {
    const prefix = `${turnId}\0`;
    for (const k of gapped) if (k.startsWith(prefix)) return true;
    return false;
  };

  function loadSnapshot(snap) {
    if (!snap || !Number.isInteger(snap.seq) || snap.seq < 0 || !Array.isArray(snap.turns)) {
      throw Error('ChatSnapshot requires a non-negative integer seq and turns array.');
    }
    const nextEpoch = snap.epoch ?? null;
    if (nextEpoch !== null && nextEpoch !== epoch && retiredEpochs.has(nextEpoch)) return false;
    const epochChanged = nextEpoch !== null && epoch !== null && nextEpoch !== epoch;
    if (!epochChanged && snap.seq < seq) return false;
    const nextTurns = snap.turns.map(t => normalizeTurn(t));
    const nextMap = new Map(nextTurns.map(t => [t.id, t]));
    if (epochChanged) retiredEpochs.add(epoch);
    seq = snap.seq;
    if (nextEpoch !== null) epoch = nextEpoch;
    turns = nextTurns;
    byId = nextMap;
    gapped.clear();
    return true;
  }

  function apply(event) {
    if (!event || typeof event !== 'object') return { applied: false };
    if (event.snapshot) return { applied: loadSnapshot(event.snapshot) };
    if (!Number.isInteger(event.seq) || event.seq <= seq) return { applied: false };

    if (event.turn) {
      const existing = byId.get(event.turn.id);
      const updated = normalizeTurn(event.turn, existing ? existing.items : []);
      if (existing) {
        turns = turns.map(t => t.id === updated.id ? updated : t);
      } else {
        turns = [...turns, updated];
      }
      byId.set(updated.id, updated);
      seq = event.seq;
      if (Array.isArray(event.turn.items)) clearTurnGaps(updated.id);
      const needsResync = TERMINAL.has(updated.state) && hasTurnGaps(updated.id);
      return { applied: true, ...(needsResync ? { needsResync: true } : {}), ...(gapped.size ? { unresolved: true } : {}) };
    }

    if (typeof event.on === 'string' && event.item && typeof event.item === 'object') {
      const turn = byId.get(event.on);
      if (!turn) {
        gapped.add(`${event.on}\0${event.item.id ?? ''}`);
        return { applied: false, gap: true };
      }
      const nextItem = validItem(event.item);
      const idx = turn.items.findIndex(it => it.id === nextItem.id);
      const nextItems = idx >= 0
        ? turn.items.map((it, i) => i === idx ? nextItem : it)
        : [...turn.items, nextItem];
      const updated = { ...turn, items: settleItems(nextItems, turn.state) };
      turns = turns.map(t => t.id === updated.id ? updated : t);
      byId.set(updated.id, updated);
      seq = event.seq;
      gapped.delete(`${event.on}\0${nextItem.id}`);
      return { applied: true, ...(gapped.size ? { unresolved: true } : {}) };
    }

    if (typeof event.on === 'string' && typeof event.item === 'string' && typeof event.chunk === 'string') {
      const turn = byId.get(event.on);
      if (!turn) {
        gapped.add(`${event.on}\0${event.item}`);
        return { applied: false, gap: true };
      }
      const idx = turn.items.findIndex(it => it.id === event.item);
      if (idx < 0) {
        gapped.add(`${event.on}\0${event.item}`);
        return { applied: false, gap: true };
      }
      const cur = turn.items[idx];
      if (cur.text.length !== event.offset) {
        gapped.add(`${event.on}\0${event.item}`);
        return { applied: false, gap: true };
      }
      const nextItem = { ...cur, text: cur.text + event.chunk };
      const updated = { ...turn, items: turn.items.map((it, i) => i === idx ? nextItem : it) };
      turns = turns.map(t => t.id === updated.id ? updated : t);
      byId.set(updated.id, updated);
      seq = event.seq;
      return { applied: true, ...(gapped.size ? { unresolved: true } : {}) };
    }

    return { applied: false };
  }

  function read() {
    const snapTurns = turns;
    const state = snapTurns.length ? snapTurns[snapTurns.length - 1].state : 'idle';
    const turnsFor = to => {
      if (to === undefined) return snapTurns;
      if (to === null || to === '') return snapTurns.filter(t => t.to == null);
      return snapTurns.filter(t => t.to === to);
    };
    const active = to => {
      const list = turnsFor(to);
      for (let i = list.length - 1; i >= 0; i--) {
        if (list[i].state === 'working' || list[i].state === 'blocked') return list[i];
      }
      return null;
    };
    return { seq, epoch, turns: snapTurns, state, turnsFor, active };
  }

  loadSnapshot(initial);
  return { read, apply };
}

export async function connectChat(api, changed, failed = () => {}, onStatus = () => {}) {
  let closed = false, busy = false, dirty = false, gaps = 0, nextTurn = 1;
  const nonce = (globalThis.crypto?.randomUUID?.() || Math.random().toString(36).slice(2, 10)).replace(/-/g, '').slice(0, 8);
  const initial = await api.snapshot();
  const chat = createChat(initial);
  const publish = () => { if (!closed) changed(chat.read()); };

  async function refresh() {
    if (closed) return;
    dirty = true;
    if (busy) return;
    busy = true;
    try {
      while (dirty && !closed) {
        dirty = false;
        const snap = await api.snapshot();
        if (chat.apply({ snapshot: snap }).applied) {
          gaps = 0;
          publish();
        }
      }
    } finally { busy = false; }
  }

  const hasSub = typeof api.subscribe === 'function';
  const unsubscribe = hasSub ? api.subscribe(chat.read().seq, event => {
    if (closed) return;
    try {
      const res = chat.apply(event);
      if (res.applied) {
        if (!res.unresolved) gaps = 0;
        publish();
        if (res.needsResync) refresh().catch(failed);
      } else if (res.gap) {
        gaps++;
        if (gaps >= 2) refresh().catch(failed);
      }
    } catch (e) {
      failed(e);
    }
  }, state => {
    if (closed) return;
    onStatus(state);
    if (state === 'connected') refresh().catch(failed);
  }) : undefined;

  publish();
  const canStop = typeof api.stop === 'function';
  const canAnswer = typeof api.answer === 'function';

  return {
    chat,
    canStop,
    canAnswer,
    async send({ to, text, about }) {
      if (closed) throw Error('Chat connection closed');
      const id = `chat-${nonce}-${Date.now().toString(36)}-${nextTurn++}`;
      const req = { id, text: String(text ?? ''), ...(to ? { to } : {}), ...(about ? { about } : {}) };
      await api.send(req);
      if (!hasSub && !closed) await refresh();
      return id;
    },
    async stop(turnId) {
      if (closed) throw Error('Chat connection closed');
      if (!canStop) throw Error('Chat runtime does not support stopping turns.');
      await api.stop(turnId);
      if (!hasSub && !closed) await refresh();
    },
    async answer(itemId, input) {
      if (closed) throw Error('Chat connection closed');
      if (!canAnswer) throw Error('Chat runtime does not support answering prompts.');
      await api.answer(itemId, input);
      if (!hasSub && !closed) await refresh();
    },
    refresh,
    close() {
      closed = true;
      if (typeof unsubscribe === 'function') unsubscribe();
      api.close?.();
    }
  };
}
