// A small in-memory kernel runtime for the examples: one operation table, one
// atomic gate and one catalog. A real kernel (verified, in Rust) owns this part;
// the domain supplies its records, its operations and who may use them.
//
// The kernel has no concept of an agent. It knows participants: whoever holds a
// connection, a person in the workbench or the terminal, an agent over MCP, a
// script over HTTP. They use the same operations through the same gate.
import { STATUS_ORDER } from '../dist/grammar.js';

export const fail = (code, message) => { throw Object.assign(Error(message), {code}); };

// Reject anything the offered schema does not describe. Never trust a client check.
export function validate(fields = [], input = {}) {
  const out = {};
  if (Object.keys(input).some(k => !fields.some(f => f.name === k))) fail('invalid_input','Unknown input.');
  for (const f of fields) {
    let v = input[f.name] ?? f.value;
    if (typeof v === 'string') v = v.trim();
    if (v == null || v === '') {
      if (f.required === false) continue;
      fail('invalid_input', f.label+' is required.');
    }
    if (f.type === 'number') {
      if (typeof v !== 'number' || !Number.isFinite(v) || v < f.min || v > f.max) fail('invalid_input', f.label+' is out of range.');
    } else if (typeof v !== 'string' || v.length > (f.multiline ? 4000 : 400)) fail('invalid_input', f.label+' must be short text.');
    else if (f.type === 'choice' && !f.options.some(o => o.value === v)) fail('invalid_input', f.label+' is not an offered choice.');
    out[f.name] = v;
  }
  return out;
}

// `ops[id]` is {label, on, about, when?, confirm?, input?, tone?, key?, rank?, apply, text?}.
// `when(record, who)` and `input(record, who)` see who is asking.
// `may(who, op, record)` answers true, false, or the reason an operation is
// withheld; `who` is the participant `{id, kind}`. `record` is null for the
// workspace and undefined when asking what a participant could ever call (the catalog).
// `owned` lists the kinds of record that can have an owner: `[{on, when?}]`.
// `participants` seeds who is already connected: `[{id, kind?, state?, on?, note?}]`.
export function createKernel({clock = Date.now, ontology, records, ops, kind, describe, may = () => true, view = () => ({}),
  owned = [], participants = [], epoch}) {
  let revision = 1;
  const listeners = new Set();
  const publish = () => { for (const notify of listeners) notify(revision); };

  // Presence is derived, not registered: a participant is whoever has connected.
  // Nothing is created or approved first, and nobody is told apart by type; `kind`
  // only says how to draw them.
  const people = new Map(), said = [];
  const join = (id, kind = id === 'Operator' ? 'human' : 'agent') => {
    if (people.has(id)) return people.get(id);
    people.set(id, {id, kind, state:'idle'});
    return people.get(id);
  };
  for (const p of participants) Object.assign(join(p.id, p.kind), p);
  // First contact is how someone plugs in.
  function touch(id) {
    if (people.has(id)) return people.get(id);
    const who = join(id);
    revision++;
    publish();
    return who;
  }
  const others = who => [...people.values()].filter(p => p.id !== who.id);
  const choice = list => list.map(p => ({value:p.id, label:p.id, hint:p.note || p.state, state:p.state}));

  // What every application gets without declaring it. Speaking and reporting are
  // how participants work together; neither changes a record.
  const shared = {
    // Chat is with a participant. A record may be named as what it is about.
    'say': {label:'Message', on:null, thread:true, about:'Say something to another participant, optionally about a record. They read it with wait, or in their chat.',
      when:(_, who) => others(who).length > 0,
      input:(_, who) => [{name:'to',label:'To',type:'choice',options:choice(who ? others(who) : [])},
        {name:'text',label:'Message',type:'text',multiline:true},
        {name:'about',label:'About',type:'text',required:false,placeholder:'A record id'}],
      apply:(_, {to,text,about}, who, entry) => {
        if (about && !records().some(r => r.id === about)) fail('invalid_input','About names no record.');
        said.push({...entry, text, to, ...(about ? {about} : {})});
      }},
    // What a participant is doing, in the five states, said by the participant itself.
    'report': {label:'Report state', on:null, presence:true, about:'Say what you are doing: one of the five states, and optionally the record it concerns and a short note.',
      input:() => [{name:'state',label:'State',type:'choice',options:STATUS_ORDER.map(s => ({value:s,label:s}))},
        {name:'on',label:'Record',type:'text',required:false},{name:'note',label:'Note',type:'text',required:false}],
      apply:(_, {state,on,note}, who) => {
        if (on && !records().some(r => r.id === on)) fail('invalid_input','Record names no record.');
        Object.assign(people.get(who), {state, on, note});
      }}
  };
  // Ownership arbitrates who is on a record. It gives no other rights: anyone may
  // take a record, give it to anyone connected, or release it.
  for (const {on, when = () => true} of owned) Object.assign(shared, {
    [on+'.take']: {label:'Take', on, owns:'take', rank:() => 2, about:'Make yourself the owner of a record.',
      when:(r, who) => when(r) && r.owner !== who?.id, apply:(r, _, who) => { r.owner = who; }, text:() => 'Took it'},
    [on+'.give']: {label:'Give', on, owns:'give', rank:() => 2, about:'Make another participant the owner of a record.',
      when:(r, who) => when(r) && [...people.values()].some(p => p.id !== who?.id && p.id !== r.owner),
      input:(r, who) => [{name:'to',label:'To',type:'choice',options:choice([...people.values()].filter(p => p.id !== who?.id && p.id !== r?.owner))}],
      apply:(r, {to}) => { r.owner = to; }, text:(_, {to}) => 'Gave it to '+to},
    [on+'.release']: {label:'Release', on, owns:'release', rank:() => 2, about:'Leave a record without an owner.',
      when:r => when(r) && !!r.owner, apply:r => { delete r.owner; }, text:() => 'Released it'}
  });
  const table = {...ops, ...shared};
  const builtin = id => Object.hasOwn(shared, id);
  const label = (op, r) => typeof op.label === 'function' ? op.label(r) : op.label;

  // What a participant may do to a record now. Withheld operations carry the reason.
  function permitted(r, who) {
    const out = [];
    for (const [id, op] of Object.entries(table)) {
      if ((op.on === null) !== !r || (r && op.on !== kind(r)) || (op.when && !op.when(r, who))) continue;
      const verdict = builtin(id) || may(who, op, r);
      if (!verdict) continue;
      const offer = {id, label:label(op,r)};
      if (op.tone) offer.tone = op.tone;
      if (op.key) offer.key = op.key;
      if (op.thread) offer.thread = true;
      if (op.presence) offer.presence = true;
      if (op.owns) offer.owns = op.owns;
      if (op.confirm) offer.confirm = op.confirm(r);
      if (op.input) offer.input = op.input(r, who);
      if (verdict !== true) offer.unavailable = verdict;
      out.push(offer);
    }
    return out.sort((a,b) => (table[a.id].rank?.(r) ?? 0) - (table[b.id].rank?.(r) ?? 0));
  }
  const identity = who => ({id:who.id, label:who.id, kind:who.kind});
  // Each transport binds a participant. Never accept one in the action body.
  function snapshot(principal = 'Operator') {
    const who = touch(principal);
    return structuredClone({revision, ...(epoch != null ? {epoch} : {}), now:clock(), principal:identity(who), ontology,
      // Who is connected, what each says it is doing, and what was said between them and the reader.
      participants:[...people.values()].map(p => ({id:p.id, kind:p.kind, state:p.state,
        ...(p.on ? {on:p.on} : {}), ...(p.note ? {note:p.note} : {}), ...(p.id === who.id ? {you:true} : {}),
        chat:said.filter(m => (m.by === who.id && m.to === p.id) || (m.by === p.id && m.to === who.id)).map(({to, ...m}) => m)})),
      records:records().map(r => ({...describe(r), actions:permitted(r,who)})),
      actions:permitted(null,who), ...view()});
  }
  // One atomic check of target, version, authority, confirmation and input.
  function invoke({id,target = null,version,confirmed,input}, principal = 'Operator') {
    const who = touch(principal);
    const r = target === null ? null : records().find(x => x.id === target);
    if (target !== null && !r) fail('not_found','No such record.');
    if (r && r.version !== version) fail('stale','Record changed. Inspect the latest revision.');
    const offer = permitted(r,who).find(a => a.id === id);
    if (!offer) fail('unavailable','Action unavailable.');
    if (offer.unavailable) fail('forbidden',offer.unavailable+'.');
    if (offer.confirm && confirmed !== true) fail('unconfirmed','Confirmation required.');
    const args = validate(offer.input,input), op = table[id];
    const text = op.text ? op.text(r,args) : offer.label;
    // Stamped with the revision it creates, so "what changed after N" needs one snapshot.
    const entry = {at:clock(),by:who.id,kind:who.kind,text,rev:revision+1};
    const subject = op.apply(r,args,who.id,entry) || r;
    revision++;
    // A transition is recorded on the record it changed. Speaking and reporting change none.
    if (subject) { subject.version = (subject.version || 0)+1; subject.history.unshift(entry); }
    publish();
    return snapshot(principal);
  }
  // The self-description every transport is generated from.
  function catalog(principal = 'Operator') {
    const who = touch(principal);
    return Object.entries(table).filter(([id,op]) => builtin(id) || may(who,op,undefined) === true).map(([id,op]) => ({id, label:label(op,null),
      about:op.about, on:op.on, ...(op.tone && {tone:op.tone}), confirm:!!op.confirm, input:(op.input?.(null,null) || []).map(({options,...f}) => f)}));
  }
  return {snapshot,invoke,catalog,revision:() => revision,epoch:() => epoch,subscribe(fn){listeners.add(fn);return () => listeners.delete(fn);}};
}
