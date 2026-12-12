// Headless, transport-independent projection. No DOM, authority or domain writes.
import { STATUS_ORDER, isCanonicalState, computeLedgerSegments } from './grammar.js';

export const views = [
  { id: 'inbox', label: 'Inbox' }, { id: 'agents', label: 'Agents' }
];
export const localActions = [
  ['search', 'Search everything'], ['filter', 'Filter this view'],
  ['groups', 'Show groups'], ['table', 'Show table'],
  ['next', 'Next record'], ['previous', 'Previous record'],
  ['close', 'Close explorer'], ['clear', 'Clear filters']
].map(([id, label]) => ({ id, label }));

// Domain vocabulary stays in the source. Never project an unknown failure as idle.
export function projectRecord(record, ontology = {}) {
  const signal = record.signal ?? (Object.hasOwn(ontology, record.status)
    ? ontology[record.status] : record.status);
  if (!isCanonicalState(signal)) throw Error('Unmapped signal for ' + record.id);
  return { ...record, signal };
}

function index(items, type) {
  const map = new Map();
  for (const item of items) {
    if (!item.id || typeof item.id !== 'string' || map.has(item.id))
      throw Error('Missing or duplicate ' + type + ' id: ' + item.id);
    map.set(item.id, item);
  }
  return map;
}
const words = q => String(q).trim().toLowerCase().split(/\s+/);
const matches = (haystack, terms) => terms.every(w => haystack.includes(w));
const rank = record => STATUS_ORDER.indexOf(record.signal);
const bySeverity = (a, b) => rank(a) - rank(b);
const searchable = record => [
  record.id, record.title, record.kind, record.status, record.signal, record.subtitle,
  record.value, record.agentId, ...(record.history || []).flat(), ...(record.tags || []), ...(record.facts || []).flat(),
  ...(record.actions || []).flatMap(a => [a.label, a.id]),
  ...(record.blocks || []).flatMap(b => [b.title, b.text, ...(b.rows || []).flat()])
].join(' ').toLowerCase();

// A record is a small ordered set of evidence, not a dump of every field.
export function composeRecord(record) {
  const {id, version, signal, title, status, subtitle, facts = [], actions = [],
    history = [], blocks = []} = record;
  const [lead, ...more] = blocks;
  return {
    header: {id, version}, identity: {signal, status, title, subtitle},
    facts: facts.slice(0, 4), gate: {lead, actions},
    sections: [...more, ...(facts.length > 4 ? [{type:'facts',title:'Details',rows:facts.slice(4)}] : []),
      ...(history.length ? [{type:'history', title:'Activity', rows:history}] : [])]
  };
}

export function createClient(initial) {
  let revision = -1, records, lenses, lookup, sorted;
  let membership, summaries, cache;
  let state = { lens:'inbox', search:'', filter:'', metric:null, signal:null,
    layout:'groups', selected:null };
  function accept(snapshot) {
    if (!Number.isSafeInteger(snapshot.revision) || snapshot.revision < 0)
      throw Error('Invalid snapshot revision');
    if (snapshot.revision <= revision) return false;
    const rows = snapshot.records.map(r => projectRecord(r, snapshot.ontology));
    const next = index(rows, 'record');
    for (const r of rows) {
      index(r.actions || [], 'action');
      if (r.actions?.length && !Number.isSafeInteger(r.version)) throw Error('Missing target version');
    }
    const builtin = views.map(l => ({...l, metrics:snapshot.metrics?.[l.id] || []}));
    const defs = index([...builtin, ...(snapshot.lenses || [])], 'lens');
    if (defs.has('results')) throw Error('Reserved lens: results');
    for (const lens of defs.values()) index(lens.metrics || [], 'metric');
    const text = new Map(rows.map(r => [r.id, searchable(r)]));
    rows.sort(bySeverity);
    const groups = new Map();
    for (const lens of defs.values()) {
      const ids = new Set(lens.ids);
      groups.set(lens.id, rows.filter(r => lens.id==='inbox' ? r.attention :
        lens.id==='agents' ? r.kind==='agent' : ids.has(r.id)));
    }
    membership = groups;
    summaries = [...defs.values()].map(l=>({...l,count:groups.get(l.id).length}));
    cache = null;
    records = next;
    lenses = defs;
    lookup = text;
    sorted = rows;
    revision = snapshot.revision;
    if (!lenses.has(state.lens) && state.lens !== 'results') reset('inbox');
    if (!lenses.get(state.lens)?.metrics?.some(m => m.id === state.metric)) state.metric = null;
    reconcile();
    return true;
  }

  function reset(lens, search = '') {
    state = {...state, lens, search, metric:null, signal:null, filter:'', selected:null};
  }
  // Cache the slice independently of focus and density. Keys, stepping and
  // inspection do not rescan every lens or re-run a full text search.
  function slice() {
    const key = JSON.stringify([state.lens,state.search,state.metric,state.filter,state.signal]);
    if (cache?.key === key) return cache;
    const lens = lenses.get(state.lens) || {id:'results', label:'Results'};
    const metric = lens.metrics?.find(m => m.id === state.metric);
    const ids = metric && new Set(metric.ids);
    const terms = words(state.search+' '+state.filter).filter(Boolean);
    const base = (membership.get(state.lens) || sorted).filter(r =>
      (!ids || ids.has(r.id)) && matches(lookup.get(r.id), terms));
    const counts = {};
    for (const row of base) counts[row.signal] = (counts[row.signal] || 0) + 1;
    const rows = state.signal ? base.filter(r => r.signal === state.signal) : base;
    cache = {key, rows, ledger:computeLedgerSegments(counts),
      position:new Map(rows.map((r,i)=>[r.id,i]))};
    return cache;
  }
  function read() {
    const lens = lenses.get(state.lens) || {id:'results', label:'Results'};
    const {rows,ledger} = slice();
    return { ...state, revision, title:lens.label, metrics:lens.metrics || [],
      lenses:summaries, ledger, rows, record:records.get(state.selected) || null };
  }
  function reconcile() {
    if (state.selected && !slice().position.has(state.selected)) state.selected = null;
  }
  function search(q = '') {
    const terms = words(q);
    const hit = item => matches((item.id + ' ' + item.label).toLowerCase(), terms);
    const entries = [...lenses.values()].filter(hit).map(l => ({type:'lens', id:l.id, label:l.label}));
    const local = localActions.filter(hit).map(a => ({...a, type:'local'}));
    for (const r of sorted) {
      if (matches(lookup.get(r.id), terms)) entries.push({type:'record', id:r.id, label:r.title});
      for (const a of r.actions || []) {
        if (matches([r.id, r.title, a.id, a.label].join(' ').toLowerCase(), terms))
          entries.push({type:'action', id:a.id, label:a.label, target:r.id, version:r.version});
      }
    }
    return [...entries, ...local];
  }
  function dispatch(action, value) {
    switch (action) {
      case 'lens':
        if (!lenses.has(value)) throw Error('Unknown lens');
        reset(value); break;
      case 'search': reset('results', String(value || '').trim()); break;
      case 'filter': state.filter = String(value || ''); break;
      case 'metric':
        if (value && !read().metrics.some(m => m.id === value)) throw Error('Unknown metric');
        state.metric = value || null; state.signal = null; break;
      case 'signal':
        if (value && !isCanonicalState(value)) throw Error('Invalid signal');
        state.signal = value || null; break;
      case 'groups': case 'table': state.layout = action; break;
      case 'close': state.selected = null; break;
      case 'clear': state.filter = ''; state.metric = state.signal = null; break;
      case 'inspect':
        if (!slice().position.has(value)) throw Error('Record outside lens');
        state.selected = value; break;
      case 'next': case 'previous': {
        const rows = read().rows;
        const i = slice().position.get(state.selected) ?? -1;
        const j = i === -1 ? 0 : i + (action === 'next' ? 1 : -1);
        if (rows[j]) state.selected = rows[j].id;
        break;
      }
      default: throw Error('Unknown client action: ' + action);
    }
    reconcile();
    return read();
  }
  function prepare(id, target = state.selected, version = records.get(target)?.version) {
    const row = records.get(target);
    const action = row?.actions?.find(a => a.id === id);
    if (!action || row.version !== version) throw Error('Action no longer available. Inspect again.');
    return { ...action, target, version };
  }
  accept(initial);
  return {read, accept, search, dispatch, prepare};
}

// Invalidation events are hints. Fetch complete snapshots, coalesce bursts and
// discard late replies. Never retry a mutation or silently change its target.
export async function connect(api, changed, failed = () => {}) {
  let busy = false, dirty = false, closed = false, client;
  function publish(snapshot) {
    if (closed) return;
    if (!client) client = createClient(snapshot);
    else if (!client.accept(snapshot)) return;
    changed(client.read());
  }
  async function refresh(rev) {
    if (closed || (client && rev <= client.read().revision)) return;
    dirty = true;
    if (busy) return;
    busy = true;
    try {
      while (dirty && !closed) {
        dirty = false;
        publish(await api.snapshot());
      }
    } finally { busy = false; }
  }
  const unsubscribe = api.subscribe?.(rev => {
    if (!client) dirty = true;
    else refresh(rev).catch(failed);
  });
  try { await refresh(); } catch (e) { unsubscribe?.(); throw e; }
  return { client, refresh, close() {closed = true; unsubscribe?.();},
    async invoke(action, confirmed = false) {
      if (closed) throw Error('Connection closed');
      const {id, target, version, confirm} = client.prepare(action.id, action.target, action.version);
      if (confirm && confirmed !== true) throw Error('Confirmation required');
      try { publish(await api.invoke({id,target,version,confirmed})); }
      catch (e) { await refresh().catch(failed); throw e; }
    }
  };
}
