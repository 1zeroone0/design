// Headless, transport-independent projection. No DOM, clock, authority or domain writes.
import { STATUS_ORDER, STATE_META, BANNED_SYNONYMS, isCanonicalState, computeLedgerSegments } from './grammar.js';

export const views = [
  { id: 'inbox', label: 'Inbox' }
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

// Activity is `[actor, text]` or `{by, text, at, kind}`. Renderers read one shape.
export function toEvent(entry) {
  return Array.isArray(entry) ? { by: entry[0], text: entry[1] } : entry;
}
// Elapsed time as a compact label. The caller supplies both instants.
export function formatAge(from, now) {
  if (!Number.isFinite(from) || !Number.isFinite(now)) return '';
  const m = Math.floor(Math.max(0, now - from) / 60000), h = Math.floor(m / 60), d = Math.floor(h / 24);
  if (m < 1) return 'now';
  if (h < 1) return m + 'm';
  if (d < 1) return h + 'h' + (m % 60 ? ' ' + (m % 60) + 'm' : '');
  return d + 'd' + (h % 24 ? ' ' + (h % 24) + 'h' : '');
}
// A record is an id and fields. A field is a label, a value and a type that says
// how to draw it: text, number (with a unit), percent, time, participant, record, status.
// Three fields come from the record itself; the rest are its `facts`, each
// `[label, value]` or `{label, value, type?, unit?}`. Nothing is shown unlabelled.
export const toField = f => Array.isArray(f) ? {key:f[0], label:f[0], value:f[1]} : {key:f.label, ...f};
export function fieldsOf(record) {
  return [
    ...(record.status != null ? [{key:'status', label:'Status', value:record.status, type:'status'}] : []),
    ...(Number.isFinite(record.since) ? [{key:'age', label:'Age', value:record.since, type:'time'}] : []),
    // Who is on the record. A participant, human or agent: the contract does not tell them apart.
    ...(record.owner ? [{key:'owner', label:'Owner', value:record.owner, type:'participant'}] : []),
    ...(record.facts || []).map(toField)
  ];
}
// The field a column shows for a record, or null when the record has none.
// The title is a column like any other, so a list may show it, move it or leave it out.
export const cell = (record, key) => key === 'title' ? {key, label:'Title', value:record.title}
  : fieldsOf(record).find(f => f.key === key) || null;
// Which group a record falls in: its signal, or the value of the field a lens groups by.
export const groupKey = (record, by = 'signal') => by === 'signal' ? record.signal : String(cell(record, by)?.value ?? record[by] ?? '—');
// A field's value as plain text. Surfaces that can draw more (an icon, a link) do.
export function fieldText(field, now) {
  if (!field || field.value == null) return '';
  if (field.type === 'time') return formatAge(field.value, now);
  if (field.type === 'percent') return field.value + '%';
  return field.value + (field.unit ? ' ' + field.unit : '');
}
// Typed operation input. The application validates again; this only saves a round trip.
export function checkInput(action, input = {}) {
  const fields = action.input || [], out = {};
  for (const key of Object.keys(input)) {
    if (!fields.some(f => f.name === key)) throw Error('Unknown input: ' + key);
  }
  for (const f of fields) {
    let value = input[f.name] ?? f.value;
    if (typeof value === 'string') value = value.trim();
    if (value == null || value === '') {
      if (f.required === false) continue;
      throw Error((f.label || f.name) + ' is required');
    }
    if (f.type === 'number') {
      value = Number(value);
      if (!Number.isFinite(value) || value < (f.min ?? -Infinity) || value > (f.max ?? Infinity))
        throw Error((f.label || f.name) + ' is out of range');
    } else if (f.type === 'choice') {
      if (!f.options?.some(o => o.value === value)) throw Error((f.label || f.name) + ' is not an offered choice');
    } else value = String(value);
    out[f.name] = value;
  }
  return out;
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
const offered = record => (record.actions || []).filter(a => !a.unavailable);
const searchable = record => [
  record.id, record.title, record.kind, record.status, record.signal,
  record.owner, ...(record.tags || []), ...(record.facts || []).map(toField).flatMap(f => [f.label, f.value, f.unit]),
  ...(record.history || []).flatMap(h => Array.isArray(h) ? h : [h.by, h.text]),
  ...offered(record).flatMap(a => [a.label, a.id]),
  record.lead?.headline, record.lead?.detail,
  ...[record.lead?.figure, ...(record.blocks || [])].filter(Boolean).flatMap(b => [b.title, b.text, ...(b.rows || []).flat()])
].join(' ').toLowerCase();

// Evidence is rows. Each kind is a pure function from a block to rows, so every
// surface draws one thing and a new kind cannot change how a record is built.
// A row is {label, value, strong?, track?: {from, to, next?}} (track in percent),
// {text}, or {record, label} for another record shown with its own state.
const share = (n, max) => Math.max(0, Math.min(100, 100 * (Number(n) || 0) / max));
const pair = ([label, value]) => ({label, value});
const said = b => b.text ? [{text:b.text}] : [];
export const evidence = {
  // Rows: expected, observed, difference.
  comparison: b => [...said(b), ...(b.rows || []).map(([label, value], i) => ({label, value, strong:i === 2}))],
  // Rows: label, value, and optionally the value it would move to. `max` and `unit` belong to the block.
  meter(b) {
    const max = Number(b.max) || 100, unit = b.unit ?? '%';
    return [...said(b), ...(b.rows || []).map(([label, now, next]) => ({label, strong:next != null,
      value:next == null ? now + unit : now + unit + ' → ' + next + unit,
      track:{from:0, to:share(now, max), ...(next == null ? {} : {next:share(next, max)})}}))];
  },
  // Rows: what, from, to.
  change: b => [...said(b), ...(b.rows || []).map(([label, from, to]) => ({label, value:from + ' → ' + to, strong:true}))],
  // Rows: phase, size. Each phase sits where it fell in the whole.
  trace(b) {
    const rows = b.rows || [], total = rows.reduce((n, [, v]) => n + Math.max(0, Number(v) || 0), 0) || 1;
    let at = 0;
    return [...said(b), ...rows.map(([label, value]) => {
      const from = at;
      at += Math.max(0, Number(value) || 0);
      return {label, value:b.unit ? value + ' ' + b.unit : value, track:{from:share(from, total), to:share(at, total)}};
    })];
  },
  // Rows: record id, title.
  links: b => (b.rows || []).map(([record, label]) => ({record, label}))
};
export function composeBlock(block, kinds = {}) {
  const rows = (kinds[block.type] || evidence[block.type] || (b => [...said(b), ...(b.rows || []).map(pair)]))(block);
  return {type:block.type, title:block.title, rows};
}

// A record is an id, a title and fields, in the same order for every kind: what
// may be done, where it stands (`lead`: one sentence, one detail, one figure),
// its fields, supporting blocks, and its activity. Each part is a section of rows.
export function composeRecord(record, kinds = {}) {
  const {id, version, signal, title, actions = [], history = [], blocks = []} = record;
  // A record without `lead` leads with its first block, as evidence only.
  const first = !record.lead && blocks[0], rest = actions.filter(a => !a.owns);
  const lead = record.lead || (first ? {detail:first.text, figure:{...first, text:undefined}} : {});
  const figure = lead.figure ? composeBlock(lead.figure, kinds) : {type:'lead', rows:[]};
  const said = lead.headline || lead.detail ? [{text:lead.headline ?? lead.detail, ...(lead.headline && lead.detail ? {detail:lead.detail} : {})}] : [];
  const sections = [
    {...figure, rows:[...said, ...figure.rows]},
    {type:'fields', title:'Details', rows:fieldsOf(record).map(field => ({label:field.label, field}))},
    ...(first ? blocks.slice(1) : blocks).map(b => composeBlock(b, kinds)),
    ...(history.length ? [{type:'activity', title:'Activity', rows:history.map(toEvent)}] : [])
  ].filter(x => x.rows.length);
  return {
    header: {id, version}, identity: {signal, title}, sections,
    // Who is on the record is changed where the owner is shown: take it, give it, release it.
    owning: Object.fromEntries(actions.filter(a => a.owns && !a.unavailable).map(a => [a.owns, a])),
    gate: {actions: rest.filter(a => !a.unavailable), unavailable: rest.filter(a => a.unavailable)}
  };
}

// Composition rules an adapter can be checked against. Each finding says what
// to change. An explorer that passes has one place to look.
const figureRows = {comparison:3, change:3, meter:4};
// Letters the workbench and the terminal already use.
export const RESERVED_KEYS = 'afgjkmoqx';
// Why a label is not sentence case, or nothing. Known names (record titles, participants,
// the principal) and short acronyms may be capitalized anywhere.
function caseOf(label, names) {
  if (typeof label !== 'string' || !label.trim()) return '';
  const wordsIn = label.trim().split(/\s+/), letters = label.replace(/[^\p{L}]/gu, '');
  if (/^\p{Ll}/u.test(wordsIn[0]) && !/[\p{L}\d][.\-_][\p{L}\d]|\d/u.test(wordsIn[0])) return 'starts in lower case.';
  if (letters.length > 5 && letters === letters.toUpperCase()) return 'is all capitals.';
  const raised = wordsIn.slice(1).filter(w => /^\p{Lu}\p{Ll}/u.test(w) && !names.has(w.replace(/[^\p{L}\d]/gu, '').toLowerCase()));
  // A short label with any capitalized later word is a title-cased button or heading.
  return raised.length > (wordsIn.length <= 3 ? 0 : 1) ? 'is title case.' : '';
}
export function lintSnapshot(snapshot) {
  const out = [], ids = new Set(snapshot.records.map(r => r.id));
  const names = new Set([snapshot.principal?.label, ...snapshot.records.flatMap(r => [r.title, r.owner]), ...(snapshot.participants || []).map(p => p.id)]
    .flatMap(n => String(n ?? '').split(/[^\p{L}\d]+/u)).filter(Boolean).map(n => n.toLowerCase()));
  const say = (id, rule, fix) => out.push({id, rule, fix});
  const text = v => String(v ?? '').trim().toLowerCase();
  for (const r of snapshot.records) {
    const lead = r.lead || {}, shown = [r.title, r.owner, r.status].map(text), facts = (r.facts || []).map(toField);
    // Every value has a label. Text beside a title with no field name means nothing to a reader.
    for (const loose of ['subtitle', 'value']) {
      if (r[loose] != null && r[loose] !== '') say(r.id, 'field', 'record.' + loose + ' is unlabelled. Supply each value as a fact with its own label.');
    }
    if (r.attention && !lead.headline) say(r.id, 'headline', 'Needs attention but has no lead.headline. Say in one sentence why.');
    if (lead.headline && [text(r.title), text(r.status)].includes(text(lead.headline)))
      say(r.id, 'headline', 'lead.headline repeats the title or status. State what is wrong, asked or happening.');
    if (String(lead.headline ?? '').length > 90) say(r.id, 'headline', 'lead.headline is over 90 characters. Keep one sentence and move the rest to lead.detail.');
    if (String(lead.detail ?? '').length > 220) say(r.id, 'detail', 'lead.detail is over 220 characters. Move supporting evidence into a block.');
    if (!r.lead && r.blocks?.length) say(r.id, 'lead', 'Evidence is in blocks[0]. Use lead: {headline, detail, figure} so the explorer has one line to read.');
    const rows = lead.figure?.rows?.length, most = figureRows[lead.figure?.type];
    if (most && rows > most) say(r.id, 'figure', 'A ' + lead.figure.type + ' figure shows at most ' + most + ' rows. Move the rest to a block.');
    if (facts.length > 8) say(r.id, 'facts', 'More than eight facts. Keep what a decision needs; the rest is a block or belongs in the kernel.');
    for (const {label, value} of facts) {
      if (text(value) && shown.includes(text(value))) say(r.id, 'facts', 'Fact "' + label + '" repeats the title, status or owner.');
    }
    if ((r.blocks || []).length > 4) say(r.id, 'blocks', 'More than four supporting blocks. An explorer is not a report.');
    if (r.attention && !Number.isFinite(r.since)) say(r.id, 'since', 'Needs attention but has no since. Say how long it has waited.');
    for (const a of r.actions || []) {
      const tail = a.id.split(/[.:/]/).pop();
      if (ids.has(tail) && tail !== r.id || ids.has(a.id)) say(r.id, 'action', 'Action "' + a.id + '" carries a record id. Declare a choice input instead.');
      if (a.label.trim().split(/\s+/).length > 4) say(r.id, 'action', 'Action label "' + a.label + '" is over four words. Name the verb; put the consequence in confirm.');
      if (a.tone === 'danger' && !a.confirm && !a.input?.length) say(r.id, 'action', 'Destructive action "' + a.id + '" has no confirm consequence.');
    }
    for (const h of r.history || []) {
      if (!toEvent(h).by) { say(r.id, 'activity', 'An activity entry has no author (by).'); break; }
    }
    // Sentence case, everywhere: every label the adapter supplies is checked.
    const labels = [r.title, lead.headline, lead.figure?.title, ...facts.map(f => f.label), ...(r.blocks || []).map(b => b.title),
      ...[lead.figure, ...(r.blocks || [])].flatMap(b => (b?.rows || []).map(row => typeof row[0] === 'string' && !ids.has(row[0]) ? row[0] : null)),
      ...(r.actions || []).flatMap(a => [a.label, ...(a.input || []).map(f => f.label)])];
    // A label names one thing. Two things joined by a dot are two fields.
    for (const label of [lead.figure?.title, ...facts.map(f => f.label), ...(r.blocks || []).map(b => b.title), ...(r.actions || []).map(a => a.label)]) {
      if (/\s[·•|/]\s/.test(String(label ?? ''))) say(r.id, 'label', '"' + label + '" names two things. Use one label per field; put a unit in the field\'s unit.');
    }
    for (const label of labels) {
      const why = caseOf(label, names);
      if (why) say(r.id, 'case', '"' + label + '" ' + why + ' Use sentence case; only names, identifiers and units keep their own.');
    }
  }
  // A lens is a place in the rail: a kind of record, or another way to see one.
  // One that only narrows another view (a status, "unassigned", "overdue") is a
  // condition, and conditions are the ledger's and the filter's job.
  const waiting = new Set(snapshot.records.filter(r => r.attention).map(r => r.id));
  const places = [{label:'Inbox', ids:waiting}, ...(snapshot.lenses || []).map(l => ({id:l.id, label:l.label, ids:new Set(l.ids || [])}))];
  for (const lens of snapshot.lenses || []) {
    const own = lens.ids || [];
    const wider = own.length && places.find(p => p.id !== lens.id && p.ids.size > own.length && own.every(id => p.ids.has(id)));
    if (wider) say(lens.id, 'lens', '"' + lens.label + '" only narrows ' + wider.label + '. A condition is a filter or a signal, not a lens. Make it findable with the filter (a status or a tag).');
  }
  // Speaking is one workspace operation: to whom, the words, and optionally the record it is about.
  const threads = (snapshot.actions || []).filter(x => x.thread);
  if (threads.length > 1) say('workspace', 'thread', 'There is one way to speak. Offer a single thread operation, not ' + threads.length + '.');
  for (const t of threads) {
    const fields = Object.fromEntries((t.input || []).map(f => [f.name, f.type]));
    if (t.confirm || fields.to !== 'choice' || fields.text !== 'text')
      say(t.id, 'thread', '"' + t.label + '" is the thread operation: it takes `to` (a choice of participants) and `text`, and no confirmation.');
  }
  for (const p of snapshot.participants || []) {
    if (!isCanonicalState(p.state ?? 'idle')) say(p.id, 'participant', '"' + p.state + '" is not one of the five states a participant can report.');
    if ((p.chat || []).some(m => !toEvent(m).by)) say(p.id, 'chat', 'Something said in a chat has no author (by).');
  }
  // The five signals keep their order, stems and colours. An application may give
  // each its own word, but not one of the vague ones the grammar bans.
  const named = [snapshot.signals, ...(snapshot.lenses || []).map(l => l.signals)].flatMap(m => Object.entries(m || {}));
  for (const [signal, label] of named) {
    if (!isCanonicalState(signal)) say(signal, 'signal', '"' + signal + '" is not one of the five signals.');
    if (BANNED_SYNONYMS.some(w => w.toLowerCase() === String(label).trim().toLowerCase()))
      say(signal, 'signal', '"' + label + '" is a banned vague state word. Name what the records in this state are waiting for.');
  }
  // A core action's key is one letter that no built-in key already uses.
  const keys = new Map();
  for (const a of snapshot.actions || []) {
    if (a.key == null) continue;
    if (!/^[a-z]$/.test(a.key) || RESERVED_KEYS.includes(a.key)) say(a.id, 'key', 'Key "' + a.key + '" is not a free single letter. Reserved: ' + RESERVED_KEYS.split('').join(' ') + '.');
    else if (keys.has(a.key)) say(a.id, 'key', 'Key "' + a.key + '" is also used by ' + keys.get(a.key) + '.');
    keys.set(a.key, a.id);
  }
  // A column shows one field every record in the lens could have.
  const known = new Set(snapshot.records.flatMap(r => fieldsOf(r).map(f => f.key)).concat(['title', 'status', 'age', 'owner']));
  for (const [owner, columns] of [['snapshot', snapshot.columns], ...(snapshot.lenses || []).map(l => [l.id, l.columns])]) {
    for (const c of columns || []) {
      const key = typeof c === 'string' ? c : c.key;
      if (!known.has(key)) say(owner, 'column', 'Column "' + key + '" is not a field of any record. Use `title`, `status`, `age`, `owner` or a fact label.');
    }
  }
  for (const item of [...(snapshot.lenses || []), ...(snapshot.lenses || []).flatMap(l => (l.columns || []).filter(c => typeof c === 'object')),
    ...named.map(([id, label]) => ({id, label})), ...(snapshot.actions || [])]) {
    const why = caseOf(item.label, names);
    if (why) say(item.id ?? item.key, 'case', '"' + item.label + '" ' + why + ' Use sentence case; only names, identifiers and units keep their own.');
  }
  return out;
}

export function createClient(initial) {
  let revision = -1, epoch = null, records, lenses, lookup, sorted;
  let membership, summaries, cache, changes = [], principal = null, workspace = [], now = null, signalNames = null, defaults = null;
  const groupings = new Map();
  let people = new Map(), joining = null;
  let state = { lens:'inbox', search:'', filter:'', signal:null,
    layout:'groups', selected:null };
  // `own` marks the reply to this client's own operation.
  function accept(snapshot, own = false) {
    if (!Number.isSafeInteger(snapshot.revision) || snapshot.revision < 0)
      throw Error('Invalid snapshot revision');
    // A new server epoch (e.g. local kernel restart) resets the revision fence cleanly.
    const nextEpoch = snapshot.epoch ?? null;
    if (nextEpoch !== null && epoch !== null && nextEpoch !== epoch) {
      revision = -1;
      records = undefined;
      people = new Map();
    }
    if (snapshot.revision <= revision) return false;
    const held = records && state.selected ? slice().position.get(state.selected) : undefined;
    const rows = snapshot.records.map(r => projectRecord(r, snapshot.ontology));
    const next = index(rows, 'record');
    for (const r of rows) {
      index(r.actions || [], 'action');
      if (r.actions?.length && !Number.isSafeInteger(r.version)) throw Error('Missing target version');
    }
    index(snapshot.actions || [], 'action');
    // A lens with a built-in id configures that view (its columns, its names) without replacing it.
    const mine = new Map((snapshot.lenses || []).map(l => [l.id, l]));
    const builtin = views.map(l => ({...mine.get(l.id), ...l}));
    const defs = index([...builtin, ...(snapshot.lenses || []).filter(l => !views.some(v => v.id === l.id))], 'lens');
    if (defs.has('results')) throw Error('Reserved lens: results');
    const text = new Map(rows.map(r => [r.id, searchable(r)]));
    rows.sort(bySeverity);
    const groups = new Map();
    for (const lens of defs.values()) {
      const ids = new Set(lens.ids);
      groups.set(lens.id, rows.filter(r => lens.id==='inbox' ? r.attention : ids.has(r.id)));
    }
    // What another participant just did, derived from versions. Nothing is replayed.
    const who = snapshot.principal;
    const delta = [];
    if (records) {
      // Only a new version carries an author. A derived status change and a
      // removal are reported without one.
      const note = (r, type, authored) => {
        const e = authored ? toEvent(r.history?.[0] || {}) : {};
        // `mine`: made by this identity, on any client. `own`: made by this client.
        delta.push({id:r.id, type, title:r.title, signal:r.signal, by:e.by, kind:e.kind, text:e.text, at:e.at,
          mine:!!who && e.by != null && (e.by === who.id || e.by === who.label), own});
      };
      for (const r of rows) {
        const old = records.get(r.id);
        if (!old) note(r, 'added', true);
        else if (old.version !== r.version) note(r, 'changed', true);
        else if (old.status !== r.status || old.signal !== r.signal) note(r, 'changed', false);
      }
      for (const old of records.values()) if (!next.has(old.id)) note(old, 'removed', false);
      // Who joined, and what a participant said to this one. Neither is a change to a record.
      for (const p of snapshot.participants || []) {
        const old = people.get(p.id), last = toEvent(p.chat?.at(-1) || {});
        if (!old) delta.push({id:p.id, type:'joined', kind:p.kind, signal:p.state, own:false});
        if ((p.chat?.length || 0) > (old?.chat?.length || 0))
          delta.push({id:p.id, type:'said', signal:p.state, by:last.by, kind:last.kind, text:last.text, about:last.about, at:last.at,
            mine:last.by !== p.id, own});
      }
    }
    people = new Map((snapshot.participants || []).map(p => [p.id, p]));
    changes = delta;
    membership = groups;
    summaries = [...defs.values()].map(l=>({...l,count:groups.get(l.id).length}));
    cache = null;
    records = next;
    lenses = defs;
    lookup = text;
    sorted = rows;
    revision = snapshot.revision;
    if (nextEpoch !== null) epoch = nextEpoch;
    principal = who || null;
    workspace = snapshot.actions || [];
    signalNames = snapshot.signals || null;
    joining = snapshot.connect || null;
    defaults = snapshot.columns || null;
    now = snapshot.now ?? null;
    if (!lenses.has(state.lens) && state.lens !== 'results') reset('inbox');
    // A record someone else moved stays under inspection; only a deleted one
    // closes. One this client just acted out of the view gives way to the next.
    if (state.selected && !records.has(state.selected)) state.selected = null;
    // A record this client just created is the one to look at next.
    const made = own ? delta.filter(d => d.type === 'added') : [];
    if (made.length === 1) state.selected = made[0].id;
    else if (own && held !== undefined && !slice().position.has(state.selected)) {
      const rest = slice().rows;
      state.selected = rest[Math.min(held, rest.length - 1)]?.id ?? null;
    }
    return true;
  }

  // Every column a lens lists after the id.
  const columnsOf = lens => (lens.columns || defaults || ['title', 'status', 'age', 'owner']).map(c => typeof c === 'string'
    ? {key:c, label:{title:'Title', status:'Status', age:'Age', owner:'Owner'}[c] || c} : c);
  function reset(lens, search = '') {
    state = {...state, lens, search, signal:null, filter:'', selected:null};
  }
  // Cache the slice independently of focus and density. Keys, stepping and
  // inspection do not rescan every lens or re-run a full text search.
  function slice() {
    const key = JSON.stringify([state.lens,state.search,state.filter,state.signal,groupings.get(state.lens)]);
    if (cache?.key === key) return cache;
    const lens = lenses.get(state.lens) || {id:'results', label:'Results'};
    // The application's word for each signal in this lens, else the grammar's.
    const names = Object.fromEntries(STATUS_ORDER.map(k => [k, lens.signals?.[k] || signalNames?.[k] || STATE_META[k].label]));
    const terms = words(state.search+' '+state.filter).filter(Boolean);
    const base = (membership.get(state.lens) || sorted).filter(r =>
      matches(lookup.get(r.id), terms));
    const counts = {};
    for (const row of base) counts[row.signal] = (counts[row.signal] || 0) + 1;
    const rows = state.signal ? base.filter(r => r.signal === state.signal) : base;
    // Group once. Signal is the default; a lens may name a field instead, and the
    // operator may pick any column of the lens.
    const all = columnsOf(lens);
    const typeOf = key => base.map(r => cell(r, key)).find(Boolean)?.type;
    const grouping = [{key:'signal', label:'State'}, ...all.filter(c => c.key !== 'title' && c.key !== 'age' && typeOf(c.key) !== 'time')];
    const chosen = groupings.get(state.lens);
    const by = grouping.some(g => g.key === chosen) ? chosen : lens.groupBy || 'signal', groups = new Map();
    for (const r of rows) {
      const k = groupKey(r, by);
      if (!groups.has(k)) groups.set(k, {key:k, label:by === 'signal' ? names[k] : k === '—' ? 'None' : k, state:r.signal, rows:[]});
      groups.get(k).rows.push(r);
    }
    // Rows follow the order they are shown in, so stepping never jumps between groups.
    const ordered = by === 'signal' ? rows : [...groups.values()].flatMap(g => g.rows);
    const ledger = computeLedgerSegments(counts).map(seg => seg.state ? {...seg, label:names[seg.state]} : seg);
    cache = {key, rows:ordered, ledger, names, groups:[...groups.values()], by, all, grouping,
      position:new Map(ordered.map((r,i)=>[r.id,i]))};
    return cache;
  }
  function read() {
    const lens = lenses.get(state.lens) || {id:'results', label:'Results'};
    const {rows,ledger,groups,names,position,by,all,grouping} = slice();
    const record = records.get(state.selected) || null;
    return { ...state, revision, title:lens.label, signals:names,
      lenses:summaries, ledger, rows, groups, groupBy:by,
      // What the list may be grouped by: the five states, or any column but the title and a time.
      grouping,
      // Every column this lens shows after the id, in priority order.
      // A field the list is grouped by is already its heading, so it is not also a column.
      columns:all.filter(c => state.layout === 'table' || c.key !== by),
      // Who is connected: every participant, what each says it is doing, and what was
      // said between it and this one. The way to speak is one workspace operation.
      participants:[...people.values()], say:workspace.find(a => a.thread && !a.unavailable) || null,
      // How anything joins, in the application's words, as a block of rows. Presence follows from connecting.
      connect:joining,
      record, position:record ? position.get(record.id) ?? -1 : -1, detached:!!record && !position.has(record.id),
      changes, principal, actions:workspace, now };
  }
  // The operator's own narrowing closes a record it excludes. One that was
  // already outside the rows (moved by someone else, or opened by link) stays.
  function narrow(change) {
    const shown = state.selected && slice().position.has(state.selected);
    change();
    if (shown && !slice().position.has(state.selected)) state.selected = null;
  }
  function search(q = '') {
    const terms = words(q);
    const hit = item => matches((item.id + ' ' + item.label).toLowerCase(), terms);
    const entries = [...lenses.values()].filter(hit).map(l => ({type:'lens', id:l.id, label:l.label}));
    const local = localActions.filter(hit).map(a => ({...a, type:'local'}));
    for (const a of workspace) {
      if (!a.unavailable && !a.thread && !a.presence && hit(a)) entries.push({type:'action', id:a.id, label:a.label, target:null});
    }
    for (const p of people.values()) {
      if (!p.you && hit({id:p.id, label:'chat '+(p.note || '')})) entries.push({type:'participant', id:p.id, label:p.note || '', signal:p.state});
    }
    for (const r of sorted) {
      if (matches(lookup.get(r.id), terms)) entries.push({type:'record', id:r.id, label:r.title, signal:r.signal});
      for (const a of offered(r)) {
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
      case 'filter': narrow(() => { state.filter = String(value || ''); }); break;
      case 'signal':
        if (value && !isCanonicalState(value)) throw Error('Invalid signal');
        narrow(() => { state.signal = value || null; }); break;
      case 'groups': case 'table': state.layout = action; break;
      // Group this lens by the five states or by one of its columns.
      case 'group':
        if (!slice().grouping.some(g => g.key === value)) throw Error('Unknown grouping');
        groupings.set(state.lens, value); state.layout = 'groups'; break;
      case 'close': state.selected = null; break;
      case 'clear': state.filter = ''; state.signal = null; break;
      // Any authorized record can be inspected in place, without leaving the lens.
      case 'inspect':
        if (!records.has(value)) throw Error('Record not found');
        state.selected = value; break;
      case 'next': case 'previous': {
        const {rows, position} = slice();
        const i = position.get(state.selected) ?? -1;
        const j = i === -1 ? 0 : i + (action === 'next' ? 1 : -1);
        if (rows[j]) state.selected = rows[j].id;
        break;
      }
      default: throw Error('Unknown client action: ' + action);
    }
    return read();
  }
  // Bind an offered action to its target and version. A null target is the workspace.
  function prepare(id, target = state.selected, version) {
    if (target === null) {
      const action = workspace.find(a => a.id === id);
      if (!action) throw Error('Action no longer available.');
      if (action.unavailable) throw Error(action.unavailable);
      return { ...action, target:null };
    }
    const row = records.get(target);
    const action = row?.actions?.find(a => a.id === id);
    if (!action || row.version !== (version ?? row.version)) throw Error('Action no longer available. Inspect again.');
    if (action.unavailable) throw Error(action.unavailable);
    return { ...action, target, version:row.version };
  }
  // Who changed what after a revision, from this snapshot alone. Needs activity
  // entries that carry `rev`; a caller that never saw that revision can still ask.
  function since(after) {
    const moved = sorted.map(r => [r, toEvent(r.history?.[0] || {})]).filter(([, e]) => e.rev > after)
      .map(([r, e]) => ({id:r.id, title:r.title, signal:r.signal, by:e.by, kind:e.kind, text:e.text, at:e.at, rev:e.rev}));
    // What others said to this participant is reported beside the transitions, marked as said.
    const heard = [...people.values()].flatMap(p => (p.chat || []).map(toEvent).filter(m => m.by === p.id && m.rev > after)
      .map(m => ({said:true, by:m.by, kind:m.kind, text:m.text, at:m.at, rev:m.rev, ...(m.about ? {about:m.about} : {})})));
    return [...moved, ...heard].sort((a, b) => a.rev - b.rev);
  }
  accept(initial);
  return {read, accept, search, dispatch, prepare, since, record:id => records.get(id) || null,
    participant:id => people.get(id) || null};
}

// Invalidation events are hints. Fetch complete snapshots, coalesce bursts and
// discard late replies. Never retry a mutation or silently change its target.
export async function connect(api, changed, failed = () => {}, onStatus = () => {}) {
  let busy = false, dirty = false, closed = false, writing = 0, client, writeLane = Promise.resolve();
  function publish(snapshot, own) {
    if (closed) return;
    if (!client) client = createClient(snapshot);
    else if (!client.accept(snapshot, own)) return;
    changed(client.read());
  }
  // An operation's own reply is applied before any snapshot a hint asked for
  // meanwhile, so what this client did is never mistaken for someone else's.
  // Passing no revision (e.g. after transport reconnect) forces a fresh bootstrap.
  async function refresh(rev) {
    if (closed || (client && rev != null && rev <= client.read().revision)) return;
    dirty = true;
    if (busy || writing) return;
    busy = true;
    try {
      while (dirty && !closed && !writing) {
        dirty = false;
        const snapshot = await api.snapshot();
        if (writing) dirty = true; else publish(snapshot);
      }
    } finally { busy = false; }
  }
  const unsubscribe = api.subscribe?.(hint => {
    // Transports may push an inline snapshot (`{snapshot}`), a revision number,
    // or `undefined` after reconnect to force a fresh bootstrap.
    if (hint && typeof hint === 'object' && hint.snapshot) {
      if (!writing) publish(hint.snapshot);
      else dirty = true;
      return;
    }
    const rev = typeof hint === 'number' ? hint : undefined;
    if (!client) dirty = true;
    else refresh(rev).catch(failed);
  }, state => { if (!closed) onStatus(state); });
  try { await refresh(); } catch (e) { unsubscribe?.(); throw e; }
  return { client, refresh, close() {closed = true; unsubscribe?.(); api.close?.();},
    // `options` is `true` for a bare confirmation, or `{confirmed, input}`.
    // Mutations run in a per-session FIFO lane so pipelined writes never reorder on the wire.
    invoke(action, options = false) {
      if (closed) return Promise.reject(Error('Connection closed'));
      const run = async () => {
        if (closed) throw Error('Connection closed');
        const {confirmed = false, input} = typeof options === 'object' && options ? options : {confirmed:options};
        const plan = client.prepare(action.id, action.target, action.version);
        if (plan.confirm && confirmed !== true) throw Error('Confirmation required');
        const request = {id:plan.id, target:plan.target, version:plan.version, confirmed};
        if (plan.input?.length) request.input = checkInput(plan, input);
        writing++;
        try { publish(await api.invoke(request), true); }
        catch (e) { writing--; await refresh().catch(failed); writing++; throw e; }
        finally { writing--; if (dirty) refresh().catch(failed); }
      };
      const p = writeLane.then(run, run);
      writeLane = p.catch(() => {});
      return p;
    }
  };
}
