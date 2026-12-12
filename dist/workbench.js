import { connect, composeRecord, checkInput, formatAge, cell, fieldsOf, fieldText, groupKey } from './client.js';
import { connectChat } from './chat.js';
import { STATE_META, initPreferences, setPhase, setDensity, formatStepper } from './grammar.js';

const esc = value => String(value ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;')
  .replaceAll('>','&gt;').replaceAll('"','&quot;');
const icons = {
  search:'M17 17l5 5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0',
  inbox:'M2 14l4-10h12l4 10v6H2zM2 14h6l2 3h4l2-3h6',
  agents:'M12 2v4M4 6h16v14H4zM1 12h3m16 0h3M9 11v2m6-2v2m-6 3h6',
  history:'M4 4v6h6M4 10a8.5 8.5 0 1 1 0 5',
  upload:'M12 22V3m-8 8 8-8 8 8M4 17v5h16v-5',
  lens:'M3 6h18M3 12h18M3 18h18', expand:'M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7',
  collapse:'M20 10h-6V4M4 14h6v6M14 10l7-7M10 14l-7 7', close:'M6 6l12 12M18 6L6 18',
  copy:'M9 9h11v11H9zM15 9V4H4v11h5', message:'M4 5h16v11H10l-5 4v-4H4z',
  columns:'M3 5h18v14H3zM9 5v14M15 5v14', download:'M12 3v12m-4-4 4 4 4-4M4 19h16',
  rail:'M3 5h18v14H3zM9 5v14'
};
// A lens icon is a built-in name or the app's own 24-unit path data, and nothing else.
const icon = (name,size=16) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="${
  Object.hasOwn(icons,name)?icons[name]:/^[MmLlHhVvCcSsQqTtAaZz\d\s,.-]+$/.test(name || '')?name:icons.lens}"/></svg>`;
// A solid silhouette by default. String marks use the same stroke as lens icons.
const defaultMark = 'M12 1 23 7 12 13 1 7Z M1 12l11 6 11-6v5l-11 6-11-6Z';
function brandMark(logo) {
  if (typeof logo==='string' && logo) return icon(logo);
  return `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" d="${esc(logo?.path || defaultMark)}"/></svg>`;
}
const mini = s => `<span class="dg-stem-mini" data-state="${s}" aria-hidden="true"></span>`;
const stem = '<span class="dg-stem" aria-hidden="true"></span>';
function button(cmd, value, label, cls = '', attrs = '') {
  return `<button type="button" class="${cls}" data-cmd="${cmd}" data-value="${esc(value)}" ${attrs}>${label}</button>`;
}
const pressed = active => 'aria-pressed="'+active+'"';
const hint = label => `aria-label="${esc(label)}" title="${esc(label)}"`;
// Everything the interface says is sentence case. A domain status is a word the
// interface says; identifiers and units stay as the domain wrote them.
const say = value => String(value ?? '').replace(/^\p{Ll}/u,c=>c.toUpperCase());
// One symbol for an agent, wherever one is named, beside its id.
// A participant is its id. One that is an agent carries the agent symbol; that
// is the only place the two are told apart.
const person = (id, isAgent) => isAgent ? `<span class="dg-agent-ref">${icon('agents',13)}${esc(id)}</span>` : esc(id);
const who = e => e.kind==='agent' ? person(e.by,true) : esc(say(e.by));
// A title that only repeats the id says nothing, so it is not drawn beside it.
const titled = r => r && String(r.title ?? '').trim().toLowerCase()!==String(r.id).trim().toLowerCase() ? r.title : '';
// A field is drawn by its type, the same in a table cell and in a record's fields.
function show(f, ctx) {
  if (!f || f.value==null || f.value==='') return '';
  if (f.type==='status') return esc(say(f.value));
  if (f.type==='time') return esc(formatAge(f.value,ctx.now));
  if (f.type==='participant') return person(f.value,ctx.people?.get(f.value)?.kind==='agent');
  if (f.type==='percent') return esc(f.value)+'%';
  return esc(f.value)+(f.unit?' '+esc(f.unit):'');
}
// A record on one line: its state, its id, then the lens's columns under one
// header. The id comes first because it is the record. What follows is whatever
// the lens lists, usually the title first; nothing is stacked and no value
// appears without its column's label.
const cells = (columns, draw) => columns.map((c,i)=>`<span class="dg-cell" data-rank="${i+1}" style="--w:${c.width}">${draw(c)}</span>`).join('');
function row(r, v, ctx) {
  return button('inspect',r.id,`${stem}<span class="dg-id">${esc(r.id)}</span>${cells(ctx.columns,c=>show(cell(r,c.key),ctx))}`,
    'dg-row'+(v.selected===r.id?' is-selected':'')+(ctx.fresh.has(r.id)?' is-fresh':''),
    `data-state="${r.signal}" aria-expanded="${v.selected===r.id}" ${hint([r.id,r.title,STATE_META[r.signal].label].filter(Boolean).join(', '))}`);
}
// A table is a band that names every column, then the records. Table is one of
// them. Groups is one per group, each band carrying the group's name above the
// same column labels, so a heading is never mistaken for a row.
function collection(v, folded, ctx) {
  if (!v.rows.length) return `<div class="dg-empty">No matching records.${v.filter||v.signal ?
    button('clear','','Clear filters','dg-tool') : button('palette','','Search everything','dg-tool')}</div>`;
  // The id column is as wide as the longest id. Every other column shares the
  // rest in proportion to what it holds, the same in the header and every row.
  const width = Math.round((Math.min(26,Math.max(2,...v.rows.map(r=>String(r.id).length)))+1)*8.8);
  const size = c => Math.min(32,Math.max(4,String(c.label).length,...v.rows.map(r=>{
    const f = cell(r,c.key);
    return f ? fieldText(f,ctx.now).length+(f.type==='participant'?3:0) : 0;
  })));
  // Only the columns that fit are drawn by default, the last listed going first.
  // When an operator explicitly customizes columns beyond pane width, keep all
  // selected columns and scroll horizontally with the ID column pinned on the left.
  let sourceCols = ctx.columns || v.columns;
  if (v.layout==='groups' && v.groupBy!=='signal') {
    const filtered = sourceCols.filter(c=>c.key!==v.groupBy);
    if (filtered.length) sourceCols = filtered;
  }
  let columns = sourceCols.map(c=>({...c,width:size(c)}));
  const cost = cs => cs.reduce((n,c,i)=>n+18+(i?c.width:Math.min(c.width,16))*8.2,0);
  const fullCost = cost(columns);
  const scrollX = !!(ctx.customCols && columns.length>1 && fullCost>ctx.room-67-width);
  if (!scrollX) while (columns.length>1 && cost(columns)>ctx.room-67-width) columns = columns.slice(0,-1);
  ctx = {...ctx, columns};
  const labels = `<div class="dg-row dg-cols" aria-hidden="true"><span class="dg-stem"></span><span class="dg-id">ID</span>${cells(ctx.columns,c=>esc(c.label))}</div>`;
  const tableStyle = scrollX ? ` style="--dg-table-w:${Math.ceil(width+28+67+fullCost)}px"` : '';
  const table = (rows, head='', shut=false) => scrollX
    ? `<section class="dg-table is-scroll-x${head?' dg-group':''}${shut?' is-shut':''}"${tableStyle}>${head?`<div class="dg-band">${head}</div>`:''}${
        shut?'':`<div class="dg-table-scroll">${labels}<div class="dg-group-rows">${rows.map(r=>row(r,v,ctx)).join('')}</div></div>`}</section>`
    : `<section class="dg-table${head?' dg-group':''}${shut?' is-shut':''}"><div class="dg-band">${head}${shut?'':labels}</div>
    <div class="dg-group-rows" ${shut?'hidden':''}>${rows.map(r=>row(r,v,ctx)).join('')}</div></section>`;
  const body = v.layout==='table' ? table(v.rows) : v.groups.map(({key,label,rows})=>{
    const shut = folded.has(key);
    // A state or a status is set like one; any other value keeps its own spelling.
    return table(rows,button('fold',key,`<span>${esc(['signal','status'].includes(v.groupBy)?say(label):label)}</span><span class="dg-group-count">${rows.length}</span>`+
      `<span class="dg-slab-spacer"></span><span aria-hidden="true">${shut?'›':'⌄'}</span>`,'dg-group-head',`aria-expanded="${!shut}"`),shut);
  }).join('');
  return `<div class="dg-list" data-layout="${v.layout}" style="--dg-idw:${width}px">${body}</div>`;
}

// A section is a title and a bounded list of rows, and there is one row: a
// label, an optional track, a value. Every kind of evidence arrives as these
// rows from the shared client, so nothing an application adds can change how a
// record is built.
function line(x, ctx) {
  if (x.record) {
    const r = ctx.resolve(x.record);
    return button('link',x.record,`${r?mini(r.signal):''}<span class="dg-id">${esc(x.record)}</span><span class="dg-name">${esc(r?titled(r):x.label)}</span>`,'dg-section-row',r?'':'disabled');
  }
  if ('by' in x) return `<div class="dg-section-row"><span class="dg-cell-key">${who(x)}</span>
    <span class="dg-cell-mid">${esc(x.text)}</span><span class="dg-cell-value">${esc(formatAge(x.at,ctx.now))}</span></div>`;
  if (x.label==null) return `<div class="dg-section-row is-text"><span>${esc(x.text)}</span>${x.detail?`<span class="dg-cell-key">${esc(x.detail)}</span>`:''}</div>`;
  const t = x.track;
  return `<div class="dg-section-row${x.strong?' is-strong':''}"><span class="dg-cell-key">${esc(x.label)}</span>${t?
    `<span class="dg-track"><i style="left:${t.from}%;width:${Math.max(0,t.to-t.from)}%"></i>${t.next==null?'':
      `<b style="left:${Math.min(t.to,t.next)}%;width:${Math.abs(t.next-t.to)}%"></b>`}</span>`:''}<span class="dg-cell-value">${x.field?show(x.field,ctx):esc(x.value)}</span></div>`;
}
// Decoupled GUI chat/copilot surface over ChatApi (completely independent of ClientApi).
// Renders user turns on the right, agent items (text, thought, step, ask) on the left,
// optional record `about` link chips, Stop when `canStop`, and inline typed `ask` answers.
const SOLO = '\0solo';
const isSolo = t => t === SOLO;
const chatLabel = t => isSolo(t) ? 'Assistant' : t;
const chatQuery = t => isSolo(t) ? null : t;
const chatAttr = t => isSolo(t) ? '' : t;
const lines = text => Math.min(6,Math.max(1,String(text).split('\n').length));
const compose = ({target,about,draft,pending,activeTurn,canStop}) => `<div class="dg-compose"><textarea name="text" rows="${lines(draft)}" aria-label="Message"
  placeholder="${esc('Write to '+chatLabel(target)+(about?' about '+about:''))}"${pending?' disabled':''}>${esc(draft)}</textarea>${
  activeTurn && canStop ? button('stop',activeTurn.id,'Stop','dg-btn') : ''}${
  button('say',chatAttr(target),'Send','dg-btn'+(pending?' is-pending':''),pending?' disabled':'')}</div>`;
function renderField(f, value, {chooseCmd, itemId}={}) {
  const extra = itemId ? ` data-item="${esc(itemId)}"` : '';
  if (f.type==='choice') return `<div class="dg-field"><label>${esc(f.label)}</label><div class="dg-choice" role="radiogroup" aria-label="${esc(f.label)}">${
    (f.options || []).map(o=>button(chooseCmd,o.value,`<span>${esc(o.label)}</span><small>${esc(o.hint)}</small>`,
      'dg-choice-opt',`role="radio"${extra} data-name="${esc(f.name)}" aria-checked="${o.value===value}"`)).join('')}</div></div>`;
  const common = `${itemId?`data-ask-item="${esc(itemId)}" `:''}name="${esc(f.name)}" aria-label="${esc(f.label)}" placeholder="${esc(f.placeholder)}"`;
  return `<div class="dg-field"><label>${esc(f.label)}</label>${f.type==='number'
    ? `<input ${common} type="number" inputmode="decimal" min="${esc(f.min)}" max="${esc(f.max)}" value="${esc(value)}">`
    : f.multiline ? `<textarea ${common} rows="2">${esc(value)}</textarea>`
    : `<input ${common} type="text" autocomplete="off" value="${esc(value)}">`}</div>`;
}
function askForm(it, ui) {
  const vals = ui.asks[it.id] || {};
  return `<div class="dg-arm" data-ask-id="${esc(it.id)}">${(it.input || []).map(f=>renderField(f,vals[f.name] ?? f.value ?? '',{chooseCmd:'ask-choose',itemId:it.id})).join('')}
    <div class="dg-btn-row">${button('answer',it.id,'Submit','dg-btn is-primary')}</div></div>`;
}
function chatItem(it, ctx, ui) {
  if (it.kind==='thought') return `<details class="dg-chat-thought" data-thought-id="${esc(it.id)}"${ui.thoughts.has(it.id)?' open':''}><summary>${esc(it.label || 'Thought')}</summary><div class="dg-turn-text">${esc(it.text)}</div></details>`;
  if (it.kind==='step') return `<div class="dg-chat-step">${mini(it.state)}<span class="dg-cell-key">${esc(it.label || 'Step')}</span><span class="dg-cell-mid">${esc(it.text)}</span></div>`;
  if (it.kind==='ask') {
    const interactive = it.state==='blocked' && ctx.canAnswer && it.input?.length;
    return `<div class="dg-chat-ask" data-state="${it.state}"><div class="dg-chat-step">${mini(it.state)}<span class="dg-cell-key">${esc(it.label || 'Question')}</span></div>${
      it.text?`<div class="dg-turn-text">${esc(it.text)}</div>`:''}${interactive?askForm(it,ui):''}</div>`;
  }
  return `<div class="dg-turn-text">${esc(it.text)}</div>`;
}
function chatPanel(target, p, ctx, ui) {
  const label = chatLabel(target);
  const list = ctx.chatView ? ctx.chatView.turnsFor(chatQuery(target)) : [];
  const activeTurn = ctx.chatView ? ctx.chatView.active(chatQuery(target)) : null;
  const turns = list.map(t=>{
    const mineHead = `<div class="dg-turn-who">${t.at!=null?`<span>${esc(formatAge(t.at,ctx.now))}</span>`:''}${
      t.about?button('link',t.about,esc(t.about),'dg-id',ctx.resolve(t.about)?'':'disabled'):''}</div>`;
    const userBlock = t.text ? `<div class="dg-turn is-mine">${mineHead}<div class="dg-turn-text">${esc(t.text)}</div></div>` : '';
    const agentItems = (t.items || []).map(it=>chatItem(it,ctx,ui)).join('');
    const agentBlock = agentItems || t.note || t.state==='working' ? `<div class="dg-turn is-theirs">
      <div class="dg-turn-who">${person(t.to || label, p?.kind!=='human')}${t.state==='working'?mini('working'):''}</div>
      ${agentItems}${t.note?`<div class="dg-chat-note">${esc(t.note)}</div>`:''}</div>` : '';
    return userBlock + agentBlock;
  }).join('');
  return `<section class="dg-chat" data-slot="chat" aria-label="${esc('Chat with '+label)}">${
    ctx.header?`<div class="dg-chat-head">${mini(p?.state || ctx.chatView?.state || 'idle')}<span class="dg-id">${esc(label)}</span><span class="dg-cell-key">${esc(p?.note || '')}</span></div>`:''}
    <div class="dg-chat-log" role="log">${turns || '<p class="dg-chat-empty">Ask anything about this workspace.</p>'}</div>${
    compose({target,about:ctx.about,draft:ctx.draft,pending:ctx.chatPending,activeTurn,canStop:ctx.canStop})}</section>`;
}
const section = (s,ctx) => `<section class="dg-section" data-type="${esc(s.type)}">${
  s.title?`<h3 class="dg-section-title">${esc(s.title)}</h3>`:''}<div class="dg-section-body">${s.rows.map(x=>line(x,ctx)).join('')}</div></section>`;
// Every button is one shape. What differs is emphasis, and it is the
// operation's, never a choice: the first offered is filled, one that asks for
// input ends in an ellipsis, a destructive one turns red once it is armed.
// One primary, up to two beside it, the rest behind More.
const face = a => esc(a.label)+(a.input?.length?'…':'');
function offers(gate, header, menu, pending) {
  const act = (a,cls) => button('invoke',a.id,face(a),(cls||'')+(a.tone==='danger'?' is-destructive':'')+(pending===a.id?' is-pending':''),
    `data-version="${header.version}" data-target="${esc(header.id)}"${pending?' disabled':''}${pending===a.id?' aria-busy="true"':''}`);
  const [first,...rest] = gate.actions, long = gate.actions.slice(0,3).reduce((n,a)=>n+a.label.length,0)>32;
  const beside = rest.length>2 || long ? 1 : 2, more = rest.slice(beside);
  const reasons = new Map();
  for (const a of gate.unavailable) reasons.set(a.unavailable,[...(reasons.get(a.unavailable) || []),a.label]);
  return [...reasons].map(([reason,labels])=>`<p class="dg-withheld">${esc(say(reason))}: ${esc(labels.join(', '))}</p>`).join('')+
    (first?`<div class="dg-btn-row">${act(first,'dg-btn is-primary')}${rest.slice(0,beside).map(a=>act(a,'dg-btn')).join('')}
    ${more.length?`<div class="dg-more-wrap">${button('menu','','More','dg-btn',`aria-expanded="${menu}"`)}
      ${menu?`<div class="dg-more-menu">${more.map(a=>act(a,'')).join('')}</div>`:''}</div>`:''}</div>`:'');
}
// Confirmation and typed input, in the action bar. The record stays in view above.
function form(armed) {
  const p = armed.plan;
  return `<div class="dg-arm" role="group" aria-label="${esc(p.label)}"><strong>${armed.modal&&p.target?esc(p.target)+' ':''}${esc(p.label)}</strong>
    ${p.confirm?`<p>${esc(p.confirm)}</p>`:''}${(p.input || []).map(f=>renderField(f,armed.values[f.name] ?? f.value ?? '',{chooseCmd:'choose'})).join('')}
    ${armed.error?`<p class="dg-arm-error" role="alert">${esc(armed.error)}</p>`:''}
    <div class="dg-btn-row">${button('confirm','',esc(p.label),'dg-btn is-primary'+(p.tone==='danger'?' is-danger':''))}${button('cancel','','Cancel','dg-btn')}</div></div>`;
}
// Record explorer: always renders the full composable record (header bar, identity,
// actions, Lead, Details, evidence blocks, Activity). Never hijacked by chat.
function inspector(v, ui, ctx) {
  const rec = composeRecord(v.record,ctx.blocks), header = rec.header;
  const others = v.participants.filter(p=>!p.you);
  // The record's owner is who a chat from the record targets when connected; otherwise the solo copilot.
  const owner = v.record.owner && others.find(x=>x.id===v.record.owner);
  const chatTarget = owner?.id || (ctx.chatView && !others.length ? SOLO : null);
  const armed = ui.armed && !ui.armed.modal ? ui.armed : null;
  const [first,...rest] = rec.sections;
  const i = v.position, n = v.rows.length;
  return `<div data-slot="header">${button('close','',icon('close',14),'dg-tool dg-tool-close',hint('Close'))}
    ${button('expand','',icon(ui.expanded?'collapse':'expand',14),'dg-tool dg-tool-close dg-expand',hint(ui.expanded?'Show the list':'Expand'))}
    <div class="dg-stepper">${button('previous','','‹','dg-stepper-btn',hint('Previous')+(i>0?'':' disabled'))}
      <span class="dg-stepper-count">${i<0?'—'+formatStepper(0,n).slice(2):formatStepper(i,n)}</span>
      ${button('next','','›','dg-stepper-btn',hint('Next')+(i===n-1?' disabled':''))}</div>
    ${(v.record.owner || Object.keys(rec.owning).length)?`<div class="dg-owner-wrap">${button('owner','',
      (v.record.owner?person(v.record.owner,ctx.people.get(v.record.owner)?.kind==='agent'):'No owner')+'<span class="dg-caret" aria-hidden="true">⌄</span>',
      'dg-tool dg-owner',hint('Owner')+` aria-haspopup="true" aria-expanded="${ui.owner}"`)}${ui.owner?`<div class="dg-popover dg-owning"><div class="dg-section-body">${
        rec.owning.take?button('own','take','<span class="dg-name">Take</span>','dg-section-row'):''}${
        (rec.owning.give?.input?.[0]?.options || []).map(o=>button('own','give',`${mini(o.state || 'idle')}<span class="dg-id">${esc(o.value)}</span>`,
          'dg-section-row',`data-to="${esc(o.value)}" ${hint('Give to '+o.value)}`)).join('')}${
        rec.owning.release?button('own','release','<span class="dg-name">Release</span>','dg-section-row'):''}</div></div>`:''}</div>`:''}
    ${ctx.chatView && chatTarget?button('chat',chatAttr(chatTarget),icon('message',14),'dg-tool dg-tool-close'+(ctx.unread(chatTarget)?' has-unread':''),
      hint('Chat with '+chatLabel(chatTarget)+(ctx.unread(chatTarget)?', '+ctx.unread(chatTarget)+' new':''))+' '+pressed(ui.chat===chatTarget)):''}
    ${button('copy',header.id,icon('copy',14),'dg-tool dg-tool-close',hint('Copy the id'))}</div>
    <div class="dg-inspector-scroll"><div class="dg-inspector-inner"><div class="dg-detail-main">
      <section data-slot="identity" class="dg-section-body dg-record">
        <div class="dg-row" data-state="${rec.identity.signal}">${stem}<h2 tabindex="-1" class="dg-detail-title"><span class="dg-id">${esc(header.id)}</span>${
          titled({id:header.id,title:rec.identity.title})?`<span class="dg-name">${esc(rec.identity.title)}</span>`:''}</h2></div>
        ${ui.banner?`<div class="dg-section-row" role="status"><span class="dg-cell-key">${who(ui.banner)}</span><span class="dg-cell-mid">${esc(ui.banner.text)}</span></div>`:''}
        ${ui.note?`<div class="dg-section-row is-text" role="status"><span class="dg-status">${esc(ui.note)}</span></div>`:''}
        ${armed||rec.gate.actions.length||rec.gate.unavailable.length?`<div data-slot="gate" class="dg-section-row is-text dg-actions">${
          armed?form(armed):offers(rec.gate,header,ui.menu,ui.pending)}</div>`:''}
      </section>
      ${first?section(first,ctx):''}
    </div><div class="dg-detail-side" data-slot="sections">${rest.map(x=>section(x,ctx)).join('')}</div></div></div>`;
}
// Peer chat pane: lives beside List and Record so chat never replaces record data.
function chatPane(v, ui, ctx) {
  const others = v.participants.filter(p=>!p.you);
  const target = ui.chat || SOLO;
  const p = !isSolo(target) ? ctx.people.get(target) : null;
  const label = chatLabel(target);
  const targets = [...(ctx.hasSolo ? [SOLO] : []), ...others.map(x=>x.id)];
  const idx = targets.indexOf(target);
  const chatCtx = {...ctx, header:false, about:v.record?.id, draft:ui.drafts[target] || '', chatPending:ui.chatPending};
  return `<div data-slot="header" class="dg-chat-bar">${button('close-chat','',icon('close',14),'dg-tool dg-tool-close',hint('Close chat'))}
    <div class="dg-chat-who">${mini(p?.state || ctx.chatView?.state || 'idle')}<h2 tabindex="-1" class="dg-detail-title"><span class="dg-id">${esc(label)}</span></h2>${
      v.record?`<span class="dg-chat-about">${esc(v.record.id)}</span>`:''}</div>
    ${targets.length>1?`<div class="dg-stepper">${button('earlier','','‹','dg-stepper-btn',hint('Previous agent')+(idx>0?'':' disabled'))}${
      button('later','','›','dg-stepper-btn',hint('Next agent')+(idx>=0 && idx<targets.length-1?'':' disabled'))}</div>`:''}
    ${!isSolo(target)?button('copy',target,icon('copy',14),'dg-tool dg-tool-close',hint('Copy the id')):''}</div>
    <div class="dg-chat-pane-body">${ui.chatNote?`<div class="dg-chat-meta" role="status"><span class="dg-status">${esc(ui.chatNote)}</span></div>`:''}${p?.note||p?.on?`<div class="dg-chat-meta"><span class="dg-cell-mid">${esc(p.note || say(STATE_META[p.state || 'idle'].label))}</span>${
      p.on?button('link',p.on,esc(p.on),'dg-id',ctx.resolve(p.on)?'':'disabled'):''}</div>`:''}${chatPanel(target,p,chatCtx,ui)}</div>`;
}
function csvCell(value) {
  let s = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? '"' + s.replaceAll('"','""') + '"' : s;
}
function csvField(f, now) {
  if (!f || f.value==null) return '';
  if (f.type==='time' && typeof f.value==='number' && Number.isFinite(f.value)) return new Date(f.value).toISOString();
  return fieldText(f, now);
}
function exportCsv(filename, v, columns, now) {
  const head = ['ID', ...columns.map(c=>c.label)].map(csvCell).join(',');
  const body = v.rows.map(r=>[r.id, ...columns.map(c=>csvField(cell(r,c.key),now))].map(csvCell).join(','));
  const blob = new Blob([[head,...body].join('\r\n')+'\r\n'],{type:'text/csv;charset=utf-8'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.append(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),0);
}

export async function mountWorkbench(root, api, {name='Workspace', logo, storagePrefix='dg', shortcuts=true, lensIcons={},
  blocks:custom={}, stages={}, chat:chatApi=null}={}) {
  const $ = sel => root.querySelector(sel);
  const css = getComputedStyle(document.documentElement);
  const phases = (css.getPropertyValue('--dg-phases').trim() || 'dusk day bluehour').split(/\s+/);
  let {phase,density} = initPreferences({storagePrefix,validPhases:phases,
    defaultPhase:css.getPropertyValue('--dg-default-phase').trim()||phases[0]});
  root.innerHTML = `<div class="dg-shell dg-client">
    <aside class="dg-rail"><div class="dg-rail-head">
      <div class="dg-brand" role="img" aria-label="${esc(name)}" title="${esc(name)}">
        <span class="dg-brand-mark" aria-hidden="true">${brandMark(logo)}</span>
        <span class="dg-brand-name">${esc(name)}</span>
      </div>
    </div>
    ${button('palette','',icon('search')+'<span class="dg-nav-label">Search</span><kbd class="dg-rail-kbd">⌘K</kbd>','dg-rail-search',hint('Search everything'))}
    <nav class="dg-rail-nav" aria-label="Lenses"></nav>
    <div class="dg-rail-foot">
      ${button('rail','',icon('rail',16)+'<span class="dg-nav-label">Collapse</span>','dg-nav-item dg-rail-toggle',hint('Collapse sidebar'))}
      ${button('account','','','dg-id-btn dg-who',hint('Identity and settings')+' aria-expanded="false"')}
      <div class="dg-popover dg-account" hidden></div></div>
    </aside>
    <main class="dg-workspace">
      <section class="dg-pane dg-main-pane" aria-label="Collection">
        <div class="dg-controls" role="toolbar" aria-label="Actions"><div class="dg-controls-agents"></div>
          <div class="dg-controls-actions"></div><div class="dg-controls-status" role="status"></div></div>
        <div class="dg-pane-scroll"><div class="dg-deck"><div class="dg-ledger" role="group" aria-label="Filter by signal"></div>
        <div class="dg-toolbar"><div class="dg-layout"><div class="dg-segmented" role="group" aria-label="Layout"></div><div class="dg-popover dg-grouping" hidden></div></div>
        <div class="dg-cols-wrap"><button type="button" class="dg-tool dg-cols-btn" data-cmd="columns" data-value="" aria-label="Customize visible columns" title="Customize visible columns" aria-haspopup="true" aria-expanded="false">${icon('columns',14)}<span>Columns</span></button><div class="dg-popover dg-cols-pop" hidden></div></div>
        <label class="dg-filter-wrap"><input class="dg-filter-input" aria-label="Filter current view" placeholder="Filter this view…" type="search" autocomplete="off"><kbd aria-hidden="true" class="dg-filter-kbd">/</kbd></label></div></div>
        <div class="dg-records"></div>
      </div></section><aside class="dg-pane dg-inspector" aria-label="Record explorer" hidden></aside><aside class="dg-pane dg-chat-pane" aria-label="Agent chat" hidden></aside>
    </main>
    <dialog class="dg-modal" aria-label="Search everything"></dialog></div>`;
  const dialog = $('dialog'), filter = $('.dg-filter-input'), scroll = $('.dg-pane-scroll');
  // Scale the entire logo lockup (mark + gap + wordmark) uniformly in em so its
  // painted ink aligns flush with the Search bar's left and right edges on a wide rail.
  const brandInk = () => {
    const svg = $('.dg-brand-mark svg'), path = svg?.querySelector('path'), label = $('.dg-brand-name');
    let leftInset = 0;
    if (svg && path && typeof path.getBBox === 'function') {
      const vb = svg.viewBox?.baseVal, w = vb?.width || 24, box = svg.getBoundingClientRect();
      const cs = getComputedStyle(svg);
      const sw = cs.stroke && cs.stroke !== 'none' ? (parseFloat(cs.strokeWidth) || 0) : 0;
      const bb = path.getBBox();
      leftInset = Math.max(0, (bb.x - sw / 2) * (box.width / w));
    }
    let rightOverhang = 0;
    const text = (label?.textContent || '').trim();
    if (label && text && typeof document !== 'undefined') {
      const cs = getComputedStyle(label);
      const ls = parseFloat(cs.letterSpacing) || 0;
      const ctx = brandInk.ctx || (brandInk.ctx = document.createElement('canvas').getContext('2d'));
      let glyphOver = 0;
      if (ctx) {
        ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
        const m = ctx.measureText(text.slice(-1));
        if (Number.isFinite(m.actualBoundingBoxRight)) glyphOver = Math.max(0, m.actualBoundingBoxRight - m.width);
      }
      rightOverhang = Math.max(0, glyphOver - Math.min(0, ls));
    }
    return {leftInset, rightOverhang};
  };
  const fitBrand = () => {
    const rail = $('.dg-rail'), brand = $('.dg-brand'), mark = $('.dg-brand-mark'), label = $('.dg-brand-name');
    const searchW = $('.dg-rail-search').getBoundingClientRect().width;
    if (!searchW || !label.offsetWidth || rail.classList.contains('is-collapsed') || window.innerWidth<=1060) return;
    brand.style.removeProperty('--dg-brand-fit');
    brand.style.removeProperty('--dg-brand-shift');
    for (let pass=0; pass<4; pass++) {
      const size = parseFloat(getComputedStyle(brand).fontSize);
      const {leftInset, rightOverhang} = brandInk();
      const wide = (label.getBoundingClientRect().right + rightOverhang) - (mark.getBoundingClientRect().left + leftInset);
      if (!wide) break;
      brand.style.setProperty('--dg-brand-shift', (-leftInset).toFixed(2) + 'px');
      if (Math.abs(wide - searchW) < 0.5) break;
      brand.style.setProperty('--dg-brand-fit', (size * searchW / wide).toFixed(2) + 'px');
    }
    const {leftInset} = brandInk();
    brand.style.setProperty('--dg-brand-shift', (-leftInset).toFixed(2) + 'px');
  };
  fitBrand();
  document.fonts?.ready.then(fitBrand);
  // The list keeps the columns that fit its width, so it is drawn again when that changes.
  let room = 0;
  if (typeof ResizeObserver==='function') {
    new ResizeObserver(()=>{
      if (session && !drawing && $('.dg-records').clientWidth!==room) scheduleDraw(session.client.read());
    }).observe($('.dg-records'));
    new ResizeObserver(fitBrand).observe($('.dg-rail-search'));
  }
  const readTokens = () => {
    const s = getComputedStyle(document.documentElement);
    const val = k => s.getPropertyValue(k).trim();
    return {
      phase, density,
      canvas:val('--canvas'), surface:val('--surface'), surfaceSubtle:val('--surface-subtle'), surfaceRaised:val('--surface-raised'),
      wellBg:val('--well-bg'), content:val('--content'), contentSec:val('--content-sec'), meta:val('--meta'),
      strokeSubtle:val('--stroke-subtle'), stroke:val('--stroke'), strokeControl:val('--stroke-control'),
      accent:val('--accent'), accentInk:val('--accent-ink'), mineral:val('--mineral'), danger:val('--danger'), dangerSolid:val('--danger-solid'), dangerOnSolid:val('--danger-on-solid'),
      warning:val('--warning'), success:val('--success'), info:val('--info'),
      fontDisplay:val('--font-display'), fontUi:val('--font-ui'), fontMono:val('--font-mono')
    };
  };
  const readStore = k => { try { return localStorage.getItem(k); } catch { return null; } };
  const writeStore = (k,v) => { try { localStorage.setItem(k,v); } catch {} };
  const removeStore = k => { try { localStorage.removeItem(k); } catch {} };
  const loadCols = lens => {
    const raw = readStore(storagePrefix+':cols:'+lens);
    if (!raw) return null;
    try { const arr = JSON.parse(raw); return Array.isArray(arr) && arr.length ? arr.map(String) : null; } catch { return null; }
  };
  const folded = new Set();
  const seenFieldsByLens = new Map();
  // Presentation state (preferences and custom columns persist locally; nothing reaches the application).
  const ui = {expanded:false, armed:null, menu:false, banner:null, note:null, chatNote:null, pending:null, chatPending:false, roster:false, account:false, grouping:false, colsOpen:false, cols:{}, railPinned:readStore(storagePrefix+':rail')==='collapsed', railOverride:null, owner:false, drafts:{}, asks:{}, thoughts:new Set(), chat:null, read:{}, follow:false, joining:false, link:'connected'};
  let drawing = false, destroyed = false, rafId = 0, queuedView = null, activeStage = null, stageEl = null;
  let chatSession = null, chatView = null, chatSeqSeen = -1, chatEpochSeen = null, chatRev = 0, chatBootError = null;
  const notifiedReplies = new Set();
  const h = {esc,mini,stem,button,say,age:from=>formatAge(from,clock()),tokens:readTokens};
  let previous, results = [], active = 0, session, timer, sending = false, wasRailCollapsed = false;
  let seen = -1, synced = Date.now(), base = null, fresh = new Set(), painted = '', chatPainted = '';
  let railKey = '', ledgerKey = '', actionsKey = '', listKey = '';
  const isRailCollapsed = () => ui.railOverride != null ? ui.railOverride : (ui.railPinned || !!(chatSession && ui.chat));
  const availableColumns = v => {
    let map = seenFieldsByLens.get(v.lens);
    if (!map) { map = new Map(); seenFieldsByLens.set(v.lens, map); }
    for (const c of v.columns) map.set(c.key, {key:c.key, label:c.label});
    if (v.groupBy && v.groupBy!=='signal' && !map.has(v.groupBy)) {
      const g = v.grouping.find(x=>x.key===v.groupBy);
      if (g) map.set(g.key, {key:g.key, label:g.label});
    }
    if (!map.has('title') && v.rows.some(r=>titled(r))) map.set('title', {key:'title', label:'Title'});
    for (const r of v.rows) for (const f of fieldsOf(r)) if (!map.has(f.key)) map.set(f.key, {key:f.key, label:f.label});
    return [...map.values()];
  };
  const defaultColumnKeys = v => {
    const keys = v.columns.map(c=>c.key);
    if (v.layout==='groups' && v.groupBy && v.groupBy!=='signal' && !keys.includes(v.groupBy)) keys.push(v.groupBy);
    return keys;
  };
  const resolveColumns = v => {
    const avail = availableColumns(v);
    const byKey = new Map(avail.map(c=>[c.key, c]));
    if (!(v.lens in ui.cols)) ui.cols[v.lens] = loadCols(v.lens);
    const saved = ui.cols[v.lens];
    if (saved) {
      const picked = saved.map(k=>byKey.get(k)).filter(Boolean);
      if (picked.length) return {columns:picked, custom:true, avail};
    }
    return {columns:v.columns, custom:false, avail};
  };
  const clock = () => (base ?? synced)+Date.now()-synced;
  // Coalesce rapid remote bursts to one DOM paint per animation frame (~16 ms),
  // while keeping direct user interactions immediate (0 ms).
  const scheduleDraw = v => {
    if (destroyed) return;
    queuedView = v;
    if (rafId || typeof requestAnimationFrame !== 'function') {
      if (typeof requestAnimationFrame !== 'function') draw(v);
      return;
    }
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      const next = queuedView;
      queuedView = null;
      if (next && !destroyed) draw(next);
    });
  };
  const unmountStage = () => {
    if (activeStage) {
      try { activeStage.destroy?.(stageEl); } catch {}
      activeStage = stageEl = null;
    }
  };
  // What just happened is said on the control strip, beside the controls, with
  // the record's new state. It opens the record. Nothing is tucked in a corner.
  function notice(message, state, id, cmd='link', label=id) {
    if (destroyed) return;
    const el = $('.dg-controls-status');
    if (!el) return;
    clearTimeout(timer);
    // Where the strip is out of view (a record or chat filling a narrow screen),
    // the visible pane says it instead. A message is never shown where nobody is looking.
    if (!$('.dg-controls').offsetWidth && ($('.dg-chat-pane')?.offsetWidth || session?.client.read().record)) {
      el.replaceChildren();
      if ($('.dg-chat-pane')?.offsetWidth) ui.chatNote = message;
      else ui.note = message;
      if (!drawing) draw(session.client.read());
    } else el.innerHTML = label ? button(cmd,id ?? '',(state?mini(state):'')+`<span class="dg-id">${esc(label)}</span><span>${esc(message)}</span>`,'dg-status') : `<span class="dg-status">${esc(message)}</span>`;
    timer = setTimeout(()=>{ if (destroyed) return; el.replaceChildren(); if (ui.note || ui.chatNote) { ui.note=ui.chatNote=null; draw(session.client.read()); } },7000);
  }
  function draw(v) {
    if (destroyed) return;
    if (rafId && typeof cancelAnimationFrame === 'function') { cancelAnimationFrame(rafId); rafId = 0; queuedView = null; }
    drawing = true;
    try { paintAll(v); } finally { drawing = false; }
  }
  function paintAll(v) {
    const focused = document.activeElement;
    const focus = root.contains(focused) && focused.closest('button');
    // Someone writing a message or filling an inline form keeps their place when the explorer repaints under them.
    const writing = focused?.matches?.('.dg-compose textarea') ? [focused.selectionStart,focused.selectionEnd] : null;
    const armInput = focused?.closest?.('.dg-arm') && focused.matches?.('input,textarea')
      ? {ask:focused.dataset.askItem || '', name:focused.name, sel:focused.type==='number'?null:[focused.selectionStart,focused.selectionEnd]}
      : null;
    const wasInside = $('.dg-inspector').contains(focused);
    const wasInChat = $('.dg-chat-pane').contains(focused);
    const y = $('.dg-inspector-scroll')?.scrollTop || 0;
    // A new revision: say who changed what, once, and never close what is being read.
    const arrived = v.revision!==seen;
    if (arrived) {
      const moved = seen<0 ? [] : v.changes.filter(c=>!c.own), others = moved.filter(c=>c.text);
      synced = Date.now(); base = v.now;
      fresh = new Set(seen<0 ? [] : v.changes.filter(c=>c.type!=='removed').map(c=>c.id));
      const here = others.find(c=>c.id===v.selected), gone = v.changes.find(c=>c.type==='removed' && c.id===previous?.selected);
      const joined = moved.find(c=>c.type==='joined');
      if (here) ui.banner = here;
      if (gone) notice(gone.id+' is no longer available');
      else if (joined && !sending) notice('Connected',joined.signal,joined.id,chatSession?'chat':'roster');
      else if (!here && others[0] && !sending) notice([others[0].text,'by '+others[0].by].filter(Boolean).join(', ')+
        (others.length>1?', and '+(others.length-1)+' more':''),others[0].signal,others[0].id);
      seen = v.revision;
    } else if (previous?.rows!==v.rows) fresh = new Set();
    if (ui.banner && ui.banner.id!==v.selected) ui.banner = null;
    if (!v.record) ui.note = null;
    if (!ui.chat) ui.chatNote = null;
    const a = ui.armed?.plan;
    if (a && a.target!==null) {
      const r = session?.client.record(a.target);
      if (!r || r.version!==a.version || (!ui.armed.modal && v.selected!==a.target)) {
        if (ui.armed.modal) dialog.close();
        ui.armed = null;
        if (r && r.version!==a.version && !sending) notice(a.target+' changed. Review it again.');
      }
    }
    if (previous?.lens!==v.lens || previous?.search!==v.search) scroll.scrollTop=0;
    const people = new Map(v.participants.map(p=>[p.id,p])), others = v.participants.filter(p=>!p.you);
    const pState = p => p.state || 'idle';
    const sigText = s => v.signals[s] || say(s);
    if (!chatSession) { ui.chat = null; ui.railOverride = null; }
    else if (ui.chat && !isSolo(ui.chat) && !people.has(ui.chat)) { ui.chat = null; ui.railOverride = null; }
    const replyCounts = new Map();
    if (chatView) {
      for (const t of chatView.turns) {
        let n = 0;
        for (const it of t.items) if (it.kind==='text' && it.text) n++;
        if (n) {
          const k = t.to || SOLO;
          replyCounts.set(k, (replyCounts.get(k) || 0) + n);
        }
      }
    }
    const replyCount = id => replyCounts.get(id) || 0;
    if (ui.chat && chatView) ui.read[ui.chat] = replyCount(ui.chat);
    if (!v.record) { ui.menu = ui.owner = false; ui.expanded = false; }
    // Unread assistant replies per chat target. Nothing is unread on initial load.
    const unread = id => {
      if (!chatView) return 0;
      const count = replyCount(id);
      if (ui.read[id]==null) ui.read[id] = count;
      return Math.max(0, count - ui.read[id]);
    };
    const hasSolo = !!(chatSession && (!others.length || chatView?.turnsFor(null).length));
    const ctx = {now:clock(), fresh, blocks:custom, h, resolve:id=>session?.client.record(id), people, unread,
      chatView, hasSolo, canStop:!!chatSession?.canStop, canAnswer:!!chatSession?.canAnswer};
    const unfold = v.record && !v.detached && folded.delete(groupKey(v.record,v.groupBy));
    const step = previous && previous.rows===v.rows && previous.layout===v.layout &&
      previous.selected!==v.selected && !unfold && !folded.size && !arrived;
    const rail = $('.dg-rail');
    const railCollapsed = isRailCollapsed();
    const applyRailCollapse = railCollapsed && (typeof window==='undefined' || window.innerWidth>1060);
    rail.classList.toggle('is-collapsed', applyRailCollapse);
    if (wasRailCollapsed && !applyRailCollapse) fitBrand();
    wasRailCollapsed = applyRailCollapse;
    const railToggle = $('.dg-rail-toggle');
    if (railToggle) {
      railToggle.setAttribute('aria-label', railCollapsed ? 'Expand sidebar' : 'Collapse sidebar');
      railToggle.setAttribute('title', railCollapsed ? 'Expand sidebar' : 'Collapse sidebar');
      railToggle.setAttribute('aria-pressed', String(railCollapsed));
    }
    const nextRailKey = JSON.stringify([v.lens, v.lenses.map(l=>[l.id,l.label,l.count])]);
    if (nextRailKey !== railKey) {
      railKey = nextRailKey;
      $('.dg-rail-nav').innerHTML = v.lenses.map(({id,label,count},i)=>
        (i===1?'<div class="dg-rail-sep"></div>':'')+button('lens',id,icon(i<1?id:lensIcons[id])+
          `<span class="dg-nav-label">${esc(label)}</span><span class="dg-nav-count">${count}</span>`,
          'dg-nav-item',hint(label+', '+count)+(v.lens===id?' aria-current="page"':''))).join('');
    }
    // Where you are is the rail's selection. A search is a place too.
    const find = $('.dg-rail-search');
    find.querySelector('.dg-nav-label').textContent = v.lens==='results' ? v.search || 'Results' : 'Search';
    if (v.lens==='results') find.setAttribute('aria-current','page'); else find.removeAttribute('aria-current');
    const me = $('.dg-who'), sheet = $('.dg-account');
    me.hidden = !v.principal;
    me.setAttribute('aria-expanded',String(ui.account));
    if (v.principal) me.innerHTML = `<span class="dg-id-avatar" aria-hidden="true">${esc(String(v.principal.label)[0])}</span>
      <span class="dg-id-meta"><span class="dg-id-name">${esc(v.principal.label)}</span></span>`;
    // Identity and quick settings, where the hand already is.
    sheet.hidden = !ui.account;
    const choice = (cmd,options,current) => `<div class="dg-segmented" role="group">${options.map(o=>button(cmd,o,esc(say(o==='bluehour'?'blue hour':o)),'dg-seg-opt',pressed(o===current))).join('')}</div>`;
    const keyRow = (k,label) => `<div class="dg-section-row"><span class="dg-cell-key">${esc(label)}</span><span class="dg-cell-value"><kbd>${esc(k)}</kbd></span></div>`;
    sheet.innerHTML = ui.account ? `<div class="dg-section-body">
        <div class="dg-section-row"><span class="dg-cell-key">${esc(say(v.principal?.kind || 'participant'))}</span><span class="dg-cell-value">${esc(v.principal?.label)}</span></div>
        <div class="dg-section-row"><span class="dg-cell-key">Revision</span><span class="dg-cell-value">${v.revision}</span></div>
        <div class="dg-section-row"><span class="dg-cell-key">Phase</span>${choice('phase',phases,phase)}</div>
        <div class="dg-section-row"><span class="dg-cell-key">Density</span>${choice('density',['comfortable','compact'],density)}</div></div>
      <h3 class="dg-section-title">Keys</h3><div class="dg-section-body">${[['⌘K','Search everything'],['/','Filter this view'],['J K','Step through records'],
        ['A','Act on the record'],...(chatSession?[['M','Open chat']]:[]),['? / ⌘,','Settings and keys'],['Esc','Back'],...v.actions.filter(x=>x.key).map(x=>[x.key.toUpperCase(),x.label])].map(([k,l])=>keyRow(k,l)).join('')}</div>` : '';
    const workspace = $('.dg-workspace');
    const showingRecord = !!v.record;
    const showingChat = !!(chatSession && ui.chat);
    workspace.classList.toggle('has-detail', showingRecord);
    workspace.classList.toggle('has-chat', showingChat);
    workspace.classList.toggle('detail-expanded', ui.expanded && showingRecord);
    // The control strip, the same on every lens: the agents/copilot button first,
    // then what this application lets you start, each with its key.
    const visibleActions = v.actions.filter(x=>!x.unavailable && !x.presence);
    const nextActionsKey = JSON.stringify(visibleActions.map(x=>[x.id,x.label,x.key,!!x.input?.length]));
    if (nextActionsKey !== actionsKey) {
      actionsKey = nextActionsKey;
      $('.dg-controls-actions').innerHTML = visibleActions.map(x=>button('invoke',x.id,
        face(x)+(x.key?`<kbd>${esc(x.key.toUpperCase())}</kbd>`:''),'dg-tool','data-target=""')).join('');
    }
    const news = others.reduce((n,p)=>n+unread(p.id),0) + (hasSolo ? unread(SOLO) : 0);
    const tally = {};
    for (const p of others) { const st = pState(p); tally[st] = (tally[st] || 0)+1; }
    const soloChat = chatSession && !others.length && !v.connect;
    $('.dg-controls-agents').innerHTML = soloChat
      ? button('chat','',icon('agents',20),'dg-tool dg-tool-icon'+(news?' has-unread':''),
          hint('Chat'+(news?', '+news+' new':''))+' '+pressed(ui.chat===SOLO))
      : others.length || v.connect ? button('roster','',icon('agents',20),'dg-tool dg-tool-icon'+(news?' has-unread':''),
        hint(['Connected',...Object.entries(tally).map(([state,n])=>n+' '+sigText(state).toLowerCase()),...(news?[news+' new']:[])].join(', '))+` aria-expanded="${ui.roster}"`)+
      (ui.roster?`<div class="dg-popover dg-roster"><div class="dg-section-body">${
        hasSolo
          ? button('chat','',`${mini(chatView?.state || 'idle')}<span class="dg-id">Assistant</span>${unread(SOLO)?`<span class="dg-cell-value dg-unread">${unread(SOLO)}</span>`:''}`,
              'dg-section-row',hint('Chat with Assistant'+(unread(SOLO)?', '+unread(SOLO)+' new':'')))
          : ''}${others.map(p=>{
        const st = pState(p), stLabel = sigText(st);
        return chatSession
          ? button('chat',p.id,`${mini(st)}<span class="dg-id">${esc(p.id)}</span>${unread(p.id)?`<span class="dg-cell-value dg-unread">${unread(p.id)}</span>`:''}`,
              'dg-section-row',hint('Chat with '+p.id+', '+stLabel.toLowerCase()+(unread(p.id)?', '+unread(p.id)+' new':'')))
          : p.on && ctx.resolve(p.on)
            ? button('link',p.on,`${mini(st)}<span class="dg-id">${esc(p.id)}</span><span class="dg-cell-value">${esc(p.on)}</span>`,
                'dg-section-row',hint(p.id+', '+stLabel.toLowerCase()))
            : `<div class="dg-section-row">${mini(st)}<span class="dg-id">${esc(p.id)}</span><span class="dg-cell-value">${esc(p.note || say(stLabel))}</span></div>`;
      }).join('')}${
        v.connect?button('joining','',`<span class="dg-name">${esc(v.connect.title)}…</span>`,'dg-section-row dg-add',`aria-expanded="${ui.joining}"`)+
          (ui.joining?`${v.connect.text?`<div class="dg-section-row is-text"><span class="dg-cell-key">${esc(v.connect.text)}</span></div>`:''}${
            (v.connect.rows || []).map(([label,value])=>button('copy',value,`<span class="dg-cell-key">${esc(label)}</span><span class="dg-cell-value">${esc(value)}</span>`,
              'dg-section-row',hint('Copy '+label))).join('')}`:''):''}</div></div>`:'') : '';
    const nextLedgerKey = JSON.stringify([v.signal, v.ledger]);
    if (nextLedgerKey !== ledgerKey) {
      ledgerKey = nextLedgerKey;
      $('.dg-ledger').innerHTML = v.ledger.map(({key,state,label,count,flex})=>button('signal',state,
        `<span class="dg-ledger-left">${state?mini(state):''}<span class="dg-ledger-lbl">${esc(label)}</span></span><span class="dg-ledger-n">${count}</span>`,
        'dg-ledger-cell'+(state?'':' is-all'),hint(label+' '+count)+' '+pressed(state===v.signal)+
        (state?` data-state="${state}" style="--n:${flex}"`:''))).join('');
    }
    if (filter.value!==v.filter) filter.value=v.filter;
    const stage = stages[v.lens];
    // Groups, pressed again, asks what to group by: the five states or any column but the title.
    if (stage || v.layout!=='groups') ui.grouping = false;
    if (stage) ui.colsOpen = false;
    $('.dg-layout').hidden = !!stage;
    $('.dg-cols-wrap').hidden = !!stage;
    $('.dg-toolbar .dg-segmented').innerHTML = button('groups','',`Groups<span class="dg-caret" aria-hidden="true">⌄</span>`,'dg-seg-opt',
      pressed(v.layout==='groups')+` aria-haspopup="true" aria-expanded="${ui.grouping}"`)+button('table','','Table','dg-seg-opt',pressed(v.layout==='table'));
    const menu = $('.dg-grouping');
    menu.hidden = !ui.grouping;
    menu.innerHTML = ui.grouping ? `<h3 class="dg-section-title">Group by</h3><div class="dg-choice" role="radiogroup" aria-label="Group by">${
      v.grouping.map(g=>button('group',g.key,`<span>${esc(g.label)}</span>`,'dg-choice-opt',`role="radio" aria-checked="${g.key===v.groupBy}"`)).join('')}</div>` : '';
    const {columns:activeCols, custom:customCols, avail:availCols} = resolveColumns(v);
    const colsBtn = $('.dg-cols-btn');
    colsBtn.setAttribute('aria-expanded', String(ui.colsOpen));
    colsBtn.innerHTML = icon('columns',14)+'<span>Columns</span>'+(customCols?`<span class="dg-cols-badge">${activeCols.length}</span>`:'');
    const colsPop = $('.dg-cols-pop');
    colsPop.hidden = !ui.colsOpen;
    if (ui.colsOpen) {
      const activeKeys = new Set(activeCols.map(c=>c.key));
      const hiddenCols = availCols.filter(c=>!activeKeys.has(c.key));
      colsPop.innerHTML = `<div class="dg-cols-head"><h3 class="dg-section-title">Columns</h3>${
        customCols?button('col-reset','','Reset','dg-col-link',hint('Reset columns to default')):''}</div>
        <div class="dg-col-list"><div class="dg-col-row is-pinned"><span>ID</span><span class="dg-col-tag">Pinned</span></div>${
        activeCols.map((c,i)=>`<div class="dg-col-row">${button('col-toggle',c.key,
          `<span class="dg-col-mark" aria-hidden="true">✓</span><span class="dg-col-name">${esc(c.label)}</span>`,
          'dg-col-toggle',pressed(true)+(activeCols.length<=1?' disabled':''))}${
          button('col-move',c.key,'↑','dg-col-move',`data-dir="-1" ${hint('Move '+c.label+' up')}`+(i===0?' disabled':''))}${
          button('col-move',c.key,'↓','dg-col-move',`data-dir="1" ${hint('Move '+c.label+' down')}`+(i===activeCols.length-1?' disabled':''))}</div>`).join('')}${
        hiddenCols.length?`<div class="dg-cols-sep"></div>`+hiddenCols.map(c=>`<div class="dg-col-row">${button('col-toggle',c.key,
          `<span class="dg-col-mark" aria-hidden="true">✓</span><span class="dg-col-name">${esc(c.label)}</span>`,
          'dg-col-toggle',pressed(false))}</div>`).join(''):''}</div>
        <div class="dg-cols-sep"></div>${button('export-csv','',`${icon('download',14)}<span>Export CSV</span><span class="dg-cell-value">${v.rows.length} rows</span>`,
          'dg-section-row dg-cols-export',v.rows.length?'':'disabled')}`;
    } else colsPop.replaceChildren();
    if (step && !stage) {
      for (const el of $('.dg-records').querySelectorAll('[data-cmd="inspect"]')) {
        const selected = el.dataset.value===v.selected;
        if (selected || el.classList.contains('is-selected')) {
          el.classList.toggle('is-selected',selected);
          el.setAttribute('aria-expanded', String(selected));
        }
      }
    } else if (stage && typeof stage === 'object' && typeof stage.mount === 'function') {
      const list = $('.dg-records');
      room = list.clientWidth;
      listKey = '';
      if (activeStage !== stage) {
        unmountStage();
        list.innerHTML = '<div class="dg-stage"></div>';
        stageEl = list.firstElementChild;
        activeStage = stage;
        stage.mount(stageEl, v, h);
      } else {
        stage.update?.(stageEl, v, h);
      }
    } else {
      unmountStage();
      const list = $('.dg-records');
      room = list.clientWidth;
      const nextListKey = stage ? '' : JSON.stringify([v.lens, v.layout, v.groupBy, v.selected, activeCols, customCols, [...folded], room,
        [...fresh], Math.floor(ctx.now/60000), others.map(p=>[p.id,p.kind]), v.rows.map(r=>[r.id,r.version,r.signal,r.status,r.owner,r.title,r.since,r.facts])]);
      if (!nextListKey || nextListKey !== listKey) {
        const savedScrollX = [...list.querySelectorAll('.dg-table-scroll')].map(el=>el.scrollLeft);
        listKey = nextListKey;
        list.innerHTML = stage ? `<div class="dg-stage">${stage(v,h)}</div>` : collection(v,folded,{...ctx,columns:activeCols,customCols,room});
        if (savedScrollX.some(x=>x>0)) {
          list.querySelectorAll('.dg-table-scroll').forEach((el,i)=>{ if (savedScrollX[i]) el.scrollLeft = savedScrollX[i]; });
        }
      }
    }
    // Repaint the record explorer and peer chat pane independently so streaming
    // chat tokens never disturb record scrolling or armed action inputs.
    const detail = $('.dg-inspector');
    detail.hidden = !showingRecord;
    const owner = v.record?.owner ? people.get(v.record.owner) : null;
    const ownerState = ui.owner ? others : (owner ? [owner.kind, unread(owner.id)] : (chatSession && !others.length ? unread(SOLO) : null));
    const recChatTarget = (v.record?.owner && others.find(x=>x.id===v.record.owner)?.id) || (chatSession && !others.length ? SOLO : null);
    const paint = showingRecord ? JSON.stringify([v.record,ownerState,ui.chat===recChatTarget,!!chatView,v.position,v.rows.length,ui.expanded,ui.menu,ui.owner,ui.banner,ui.note,ui.pending,
      ui.armed && !ui.armed.modal && [ui.armed.plan.id,ui.armed.error,ui.armed.picked],ui.armed?0:Math.floor(ctx.now/60000)]) : '';
    if (paint!==painted) {
      detail.innerHTML = showingRecord ? inspector(v,ui,ctx) : '';
      painted = paint;
      if (v.record && v.selected===previous?.selected) $('.dg-inspector-scroll').scrollTop=y;
    }
    const chatEl = $('.dg-chat-pane');
    chatEl.hidden = !showingChat;
    const chatPerson = ui.chat && !isSolo(ui.chat) ? people.get(ui.chat) : null;
    const chatPaint = showingChat ? JSON.stringify([chatRev, ui.asks, ui.chat, ui.chatPending, ui.chatNote, v.record?.id || null, hasSolo, others.map(p=>p.id), chatPerson?.state, chatPerson?.note, chatPerson?.on, Math.floor(ctx.now/60000)]) : '';
    if (chatPaint!==chatPainted) {
      const was = $('.dg-chat-log'), stuck = ui.follow || !was || was.scrollHeight-was.scrollTop-was.clientHeight<32, at = was?.scrollTop;
      chatEl.innerHTML = showingChat ? chatPane(v,ui,ctx) : '';
      chatPainted = chatPaint;
      const log = $('.dg-chat-log');
      if (log) log.scrollTop = stuck ? log.scrollHeight : at;
      ui.follow = false;
    }
    const pen = writing && showingChat && $('.dg-chat-pane .dg-compose textarea');
    if (pen && document.activeElement!==pen) { pen.focus({preventScroll:true}); pen.setSelectionRange(...writing); }
    else if (armInput && (showingRecord || showingChat)) {
      const sel = armInput.ask
        ? `.dg-arm[data-ask-id="${CSS.escape(armInput.ask)}"] [name="${CSS.escape(armInput.name)}"]`
        : `.dg-arm:not([data-ask-id]) [name="${CSS.escape(armInput.name)}"]`;
      const el = $(sel);
      if (el && document.activeElement!==el) {
        el.focus({preventScroll:true});
        if (armInput.sel) el.setSelectionRange(...armInput.sel);
      }
    }
    if (focused?.matches?.('.dg-detail-title') && wasInside && showingRecord) {
      $('.dg-inspector .dg-detail-title').focus({preventScroll:true});
    } else if (focused?.matches?.('.dg-detail-title') && wasInChat && showingChat) {
      $('.dg-chat-pane .dg-detail-title').focus({preventScroll:true});
    } else if (focus && !focus.isConnected) {
      const replacement = [...root.querySelectorAll('button')].find(b =>
        b.dataset.cmd===focus.dataset.cmd && b.dataset.value===focus.dataset.value && !b.disabled &&
        b.dataset.target===focus.dataset.target && b.dataset.version===focus.dataset.version);
      (replacement || (showingRecord && wasInside ? $('.dg-inspector .dg-detail-title') : showingChat && wasInChat ? $('.dg-chat-pane .dg-detail-title') : filter)).focus({preventScroll:true});
    }
    if (previous?.selected && !v.record && arrived && wasInside) filter.focus({preventScroll:true});
    previous = v;
  }
  session = await connect(api,scheduleDraw,e=>notice(e.message),state=>{
    ui.link = state;
    if (state === 'reconnecting') notice('Reconnecting…','blocked');
    else if (state === 'offline') notice('Offline','error');
    else if (state === 'connected') $('.dg-controls-status')?.replaceChildren();
  });
  if (chatApi) {
    try {
      chatSession = await connectChat(chatApi, cv => {
        if (destroyed) return;
        const epochChanged = chatSeqSeen >= 0 && cv.epoch !== chatEpochSeen;
        if (epochChanged) {
          ui.read = {};
          ui.asks = {};
          ui.thoughts.clear();
          notifiedReplies.clear();
        }
        const isInit = chatSeqSeen < 0 || epochChanged;
        chatView = cv;
        chatEpochSeen = cv.epoch;
        chatRev++;
        let latest = null;
        for (const t of cv.turns) {
          const target = t.to || SOLO;
          for (const it of t.items) {
            if (it.kind!=='text' || !it.text) continue;
            if (it.state==='working' || t.state==='working') continue;
            const key = `${t.id}\0${it.id}`;
            if (notifiedReplies.has(key)) continue;
            notifiedReplies.add(key);
            if (!isInit && ui.chat !== target) latest = {text:it.text, state:t.state, target};
          }
        }
        if (latest) notice(latest.text, latest.state, chatAttr(latest.target), 'chat', chatLabel(latest.target));
        chatSeqSeen = cv.seq;
        if (session) scheduleDraw(session.client.read());
      }, e => notice(e.message));
    } catch (e) {
      // Optional decoupled ChatApi: a chat runtime outage degrades gracefully instead of taking down the domain workbench.
      chatSession = null;
      chatBootError = e?.message || 'Chat unavailable';
    }
  }
  const client = session.client;
  // The first paint ran before the connection existed; names resolve from here on.
  previous = undefined;
  draw(client.read());
  if (chatBootError) notice(chatBootError, 'error');
  const tick = setInterval(()=>{ if (!destroyed) scheduleDraw(client.read()); },30000);

  // Search keeps the caret in the field. Arrows move a highlight, Enter opens it.
  function mark(next) {
    const items = [...dialog.querySelectorAll('.dg-palette-item')];
    active = Math.max(0,Math.min(items.length-1,next));
    items.forEach((el,i)=>el.setAttribute('aria-selected',String(i===active)));
    items[active]?.scrollIntoView({block:'nearest'});
  }
  function settingItems(q) {
    const terms = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const all = [
      ...phases.map(p => ({type:'setting', cmd:'phase', value:p, label:'Phase: '+say(p==='bluehour'?'blue hour':p), text:'phase theme appearance '+p+(p==='bluehour'?' blue hour':'')})),
      ...['comfortable','compact'].map(d => ({type:'setting', cmd:'density', value:d, label:'Density: '+say(d), text:'density spacing layout '+d})),
      {type:'setting', cmd:'rail', value:'', label:isRailCollapsed()?'Sidebar: expand':'Sidebar: collapse', text:'sidebar rail collapse expand navigation'}
    ];
    return all.filter(s => terms.every(t => s.text.includes(t)));
  }
  function list(limit=40) {
    const q = $('.dg-palette-input').value;
    if (limit===40) results = [...client.search(q).filter(x=>chatSession || x.type!=='participant'), ...settingItems(q)];
    $('.dg-palette-list').innerHTML =
      button('results',q,'<span>Search all records'+(q?' for “'+esc(q)+'”':'')+'</span><small>↵</small>','dg-palette-item')+
      results.slice(0,limit).map((x,i)=>button('pick',i,x.type==='action' && x.target
        ? `<span class="dg-palette-main">↳ ${esc(x.label)}</span><small>Action</small>`
        : `<span class="dg-palette-main">${x.signal?mini(x.signal):''}${['record','participant'].includes(x.type)?`<span class="dg-id">${esc(x.id)}</span>`:''}${esc(x.type==='record'?titled({id:x.id,title:x.label}):x.label)}</span><small>${esc(x.type==='record'?'':x.type==='participant'?'Chat':say(x.type))}</small>`,
        'dg-palette-item'+(x.type==='action' && x.target?' is-action':''))).join('')+
      (results.length>limit?button('more',limit,'Show '+(results.length-limit)+' more','dg-palette-item'):'');
    mark(limit>40 ? limit-39 : 0);
  }
  function palette() {
    if (dialog.open) return;
    dialog.setAttribute('aria-label','Search everything');
    dialog.innerHTML = `<div class="dg-palette"><div class="dg-palette-top">
      <input class="dg-palette-input" placeholder="Search records, people, actions, lenses…" aria-label="Global search" autocomplete="off">
      ${button('cancel','','×','dg-tool dg-tool-close',hint('Cancel'))}</div><div class="dg-palette-list"></div>
      <div class="dg-palette-foot" aria-hidden="true"><span>↑↓ move</span><span>↵ open</span><span>esc close</span></div></div>`;
    $('.dg-palette-input').value = client.read().search;
    list();
    mark(0);
    dialog.showModal();
    $('.dg-palette-input').select();
  }
  function show() {
    if (ui.armed?.modal) dialog.innerHTML = `<div class="dg-confirm${ui.armed.plan.tone==='danger'?' is-danger':''}">${form(ui.armed)}</div>`;
    else draw(client.read());
    const scope = ui.armed?.modal ? dialog : $('.dg-inspector');
    (scope.querySelector('.dg-arm [aria-checked=true]') || scope.querySelector('.dg-arm :is(.dg-choice-opt,textarea,input)') ||
      scope.querySelector('.dg-arm [data-cmd=confirm]'))?.focus({preventScroll:true});
  }
  async function send(a, options) {
    if (sending) return;
    sending=true;
    ui.pending = a.target===null ? null : a.id;
    draw(client.read());
    try {
      const before = client.read().selected;
      await session.invoke(a,options);
      // What a workspace action made is the record its notice names and opens.
      const made = a.target===null && client.read().selected!==before ? client.read().selected : null, id = a.target ?? made;
      notice(a.label,client.record(id)?.signal,id);
    } catch (e) { notice(e.message); }
      finally {
      sending=false;
      ui.pending=null;
      if (destroyed) return;
      if (ui.armed?.modal) dialog.close();
      ui.armed=null;
      draw(client.read());
    }
  }
  function run(a) {
    if (!a.confirm && !a.input?.length) return send(a);
    const values = {};
    for (const f of a.input || []) if (f.type==='choice' && f.options.length===1) values[f.name]=f.options[0].value;
    ui.armed = {plan:a, values, error:'', picked:JSON.stringify(values), modal:a.target===null || a.target!==client.read().selected};
    ui.menu = false;
    if (ui.armed.modal) {
      dialog.setAttribute('aria-label',a.label);
      if (!dialog.open) dialog.showModal();
    }
    show();
  }
  function dispatch(cmd,value, data={}) {
    const v = client.read();
    switch(cmd) {
      case 'palette': return palette();
      case 'more': return list(Number(value)+40);
      case 'menu': ui.menu=!ui.menu; return draw(v);
      case 'roster': ui.roster=!ui.roster; ui.account=ui.grouping=ui.colsOpen=false; return draw(v);
      case 'account': {
        ui.account=!ui.account; ui.roster=ui.grouping=ui.colsOpen=false;
        draw(v);
        if (!ui.account) $('.dg-who')?.focus({preventScroll:true});
        return;
      }
      case 'rail': {
        const nextCollapsed = !isRailCollapsed();
        if (chatSession && ui.chat) {
          ui.railOverride = nextCollapsed;
        } else {
          ui.railPinned = nextCollapsed;
          ui.railOverride = null;
          writeStore(storagePrefix+':rail', ui.railPinned ? 'collapsed' : 'expanded');
        }
        return draw(v);
      }
      // Groups selects the layout; pressed again it asks what to group by.
      case 'groups': if (v.layout!=='groups') break; ui.grouping=!ui.grouping; ui.roster=ui.account=ui.colsOpen=false; return draw(v);
      case 'group': ui.grouping=false; folded.clear(); break;
      case 'columns': ui.colsOpen=!ui.colsOpen; ui.grouping=ui.roster=ui.account=false; return draw(v);
      case 'col-toggle': {
        const keys = ui.cols[v.lens] ? [...ui.cols[v.lens]] : defaultColumnKeys(v);
        const idx = keys.indexOf(value);
        if (idx>=0) { if (keys.length<=1) return; keys.splice(idx,1); }
        else if (value) keys.push(value);
        ui.cols[v.lens] = keys;
        writeStore(storagePrefix+':cols:'+v.lens, JSON.stringify(keys));
        return draw(v);
      }
      case 'col-move': {
        const keys = ui.cols[v.lens] ? [...ui.cols[v.lens]] : defaultColumnKeys(v);
        const idx = keys.indexOf(value), to = idx + Number(data.dir || 0);
        if (idx<0 || to<0 || to>=keys.length) return;
        [keys[idx], keys[to]] = [keys[to], keys[idx]];
        ui.cols[v.lens] = keys;
        writeStore(storagePrefix+':cols:'+v.lens, JSON.stringify(keys));
        draw(v);
        const movedBtn = $(`.dg-cols-pop [data-cmd=col-move][data-value="${CSS.escape(value)}"][data-dir="${CSS.escape(data.dir)}"]`);
        (movedBtn && !movedBtn.disabled ? movedBtn : $(`.dg-cols-pop [data-cmd=col-toggle][data-value="${CSS.escape(value)}"]`))?.focus({preventScroll:true});
        return;
      }
      case 'col-reset': {
        ui.cols[v.lens] = null;
        removeStore(storagePrefix+':cols:'+v.lens);
        return draw(v);
      }
      case 'export-csv': {
        if (!v.rows.length) return;
        const {columns:cur} = resolveColumns(v);
        const slug = String(name).toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'') || 'workspace';
        exportCsv(`${slug}-${v.lens}.csv`, v, cur, clock());
        ui.colsOpen = false;
        draw(v);
        $('.dg-cols-btn')?.focus({preventScroll:true});
        return notice('Exported '+v.rows.length+' rows');
      }
      // Peer chat pane over decoupled ChatApi. Auto-collapses the left rail on open
      // and restores the user's manual rail state on close.
      case 'chat': {
        if (!chatSession) return;
        ui.roster = ui.joining = false;
        const nextTarget = value ? value : SOLO;
        const nextChat = data.open || ui.chat!==nextTarget ? nextTarget : null;
        if (!!nextChat !== !!ui.chat) ui.railOverride = null;
        ui.chat = nextChat;
        ui.follow = true;
        draw(v);
        return ui.chat
          ? $('.dg-chat-pane .dg-compose textarea')?.focus({preventScroll:true})
          : ($('.dg-inspector .dg-detail-title') || filter)?.focus({preventScroll:true});
      }
      case 'close-chat': {
        if (!ui.chat) return;
        ui.chat = null;
        ui.railOverride = null;
        draw(v);
        return ($('.dg-inspector .dg-detail-title') || filter)?.focus({preventScroll:true});
      }
      // Step across connected chat targets inside the peer chat pane.
      case 'earlier': case 'later': {
        if (!chatSession) return;
        const others = v.participants.filter(p=>!p.you);
        const hasSolo = !others.length || !!chatView?.turnsFor(null).length;
        const all = [...(hasSolo ? [SOLO] : []), ...others.map(p=>p.id)];
        const to = all[all.indexOf(ui.chat)+(cmd==='later'?1:-1)];
        return to ? dispatch('chat',chatAttr(to),{open:true}) : undefined;
      }
      case 'joining': ui.joining = !ui.joining; return draw(v);
      // Who is on the record: the menu at the owner, and what it offers.
      case 'owner': ui.owner = !ui.owner; ui.menu = false; return draw(v);
      case 'own': {
        const a = v.record && composeRecord(v.record,custom).owning[value];
        ui.owner = false;
        return a ? send(client.prepare(a.id,v.selected),value==='give'?{input:{to:data.to}}:false) : draw(v);
      }
      case 'copy': {
        const done = ok => notice(ok ? 'Copied' : 'Copying is not available here',undefined,ok ? value : undefined,'copy');
        return navigator.clipboard?.writeText ? navigator.clipboard.writeText(value).then(()=>done(true),()=>done(false)) : done(false);
      }
      case 'say': {
        const target = ui.chat || (value ? value : SOLO);
        const text = (ui.drafts[target] || '').trim();
        if (!chatSession || ui.chatPending || !text) return $('.dg-compose textarea')?.focus();
        ui.chatPending = true;
        ui.follow = true;
        draw(v);
        return chatSession.send({to:isSolo(target)?undefined:target, text, ...(v.selected?{about:v.selected}:{})})
          .then(()=>{ delete ui.drafts[target]; })
          .catch(e=>notice(e.message))
          .finally(()=>{ ui.chatPending=false; if (destroyed) return; draw(client.read()); if (!dialog.open) $('.dg-compose textarea')?.focus({preventScroll:true}); });
      }
      case 'stop': {
        if (!chatSession?.canStop || !value) return;
        return chatSession.stop(value).catch(e=>notice(e.message));
      }
      case 'ask-choose': {
        const id = data.item;
        if (!id) return;
        ui.asks[id] = {...(ui.asks[id] || {}), [data.name]: value};
        draw(v);
        $(`.dg-arm[data-ask-id="${CSS.escape(id)}"] [data-cmd=ask-choose][data-name="${CSS.escape(data.name)}"][data-value="${CSS.escape(value)}"]`)?.focus({preventScroll:true});
        return;
      }
      case 'answer': {
        if (!chatSession?.canAnswer || !value) return;
        const item = chatView?.turns.flatMap(t=>t.items).find(it=>it.id===value && it.state==='blocked');
        if (!item) return;
        let checked;
        try { checked = checkInput({input:item.input || []}, ui.asks[value] || {}); }
        catch (e) { return notice(e.message); }
        return chatSession.answer(value, checked).then(()=>{ delete ui.asks[value]; if (!destroyed) draw(client.read()); }).catch(e=>notice(e.message));
      }
      // Closing the record explorer closes only the record; the peer chat pane has its own close button.
      case 'close': break;
      case 'choose':
        ui.armed.values[data.name]=value; ui.armed.error=''; ui.armed.picked=JSON.stringify(ui.armed.values);
        return show();
      case 'cancel': {
        const was = ui.armed;
        ui.armed = null;
        if (dialog.open) dialog.close();
        if (was && !was.modal) { draw(v); $('[data-slot=gate] [data-cmd=invoke][data-value="'+CSS.escape(was.plan.id)+'"]')?.focus(); }
        return;
      }
      case 'confirm': {
        const {plan,values} = ui.armed;
        try { checkInput(plan,values); }
        catch (e) { ui.armed.error=e.message; return show(); }
        return send(plan,{confirmed:true,input:values});
      }
      case 'invoke': if (ui.roster) { ui.roster=false; draw(v); } return run(data.target==='' ? client.prepare(value,null)
        : client.prepare(value,data.target ?? v.selected,data.version==null?undefined:Number(data.version)));
      case 'results': dialog.close(); cmd='search'; break;
      case 'link': cmd='inspect'; break;
      case 'pick': {
        const item=results[Number(value)], q=$('.dg-palette-input').value;
        dialog.close();
        if (item.type==='local') {
          if (item.id==='search') return dispatch('search',q);
          if (item.id==='filter') { if (!filter.offsetWidth) dispatch('close'); return filter.focus(); }
          return dispatch(item.id);
        }
        if (item.type==='setting') return dispatch(item.cmd,item.value);
        if (item.type==='lens') return dispatch('lens',item.id);
        if (item.type==='participant') return dispatch('chat',item.id,{open:true});
        if (item.target===null) return run(client.prepare(item.id,null));
        const id=item.target || item.id;
        const a=item.target && client.prepare(item.id,id,item.version);
        client.dispatch('search',q);
        if (!client.read().rows.some(r=>r.id===id)) return dispatch('search',q);
        dispatch('inspect',id);
        if (a) return run(a);
        return;
      }
      case 'phase': phase=setPhase(phases.includes(value)?value:phases[(phases.indexOf(phase)+1)%phases.length],{storagePrefix}); return draw(v);
      case 'density': density=setDensity(value || (density==='compact'?'comfortable':'compact'),{storagePrefix}); return draw(v);
      case 'expand': ui.expanded=!ui.expanded; return draw(v);
      case 'fold':
        if (v.record && !v.detached && groupKey(v.record,v.groupBy)===value) client.dispatch('close');
        if (folded.has(value)) folded.delete(value); else folded.add(value);
        return draw(client.read());
      case 'signal': if (v.signal===value) value=null; break;
    }
    if (['search','lens','filter','signal','clear'].includes(cmd)) folded.clear();
    if (['inspect','next','previous','close','lens','search'].includes(cmd)) { ui.menu=ui.roster=ui.account=ui.grouping=ui.colsOpen=ui.owner=false; if (ui.armed && !ui.armed.modal) ui.armed=null; }
    if (cmd==='inspect' && ui.chat && typeof window!=='undefined' && window.innerWidth<=860) { ui.chat=null; ui.railOverride=null; }
    const next=client.dispatch(cmd,value);
    draw(next);
    if (cmd==='group') $('[data-cmd=groups]')?.focus();
    if (cmd==='close') {
      const row=[...root.querySelectorAll('[data-cmd="inspect"]')].find(el=>el.dataset.value===v.selected);
      (row||filter).focus();
    }
    if (['inspect','next','previous'].includes(cmd) && next.record) {
      $('.is-selected')?.scrollIntoView({block:'nearest'});
      if (cmd==='inspect' || !$('.dg-main-pane').offsetWidth) $('.dg-inspector .dg-detail-title')?.focus({preventScroll:true});
    }
    if (cmd==='search') filter.focus();
  }
  const events = new AbortController();
  const on = (el,type,handler)=>el.addEventListener(type,handler,{signal:events.signal});
  on($('.dg-rail'),'transitionend',e=>{ if (e.propertyName==='width' && !isRailCollapsed()) fitBrand(); });
  on(root,'click',e=>{
    const el=e.target.closest('button[data-cmd]');
    if (ui.menu && !e.target.closest('.dg-more-wrap')) { ui.menu=false; if (!el) draw(client.read()); }
    if (ui.roster && !e.target.closest('.dg-controls-agents')) { ui.roster=ui.joining=false; if (!el) draw(client.read()); }
    if (ui.account && !e.target.closest('.dg-rail-foot')) { ui.account=false; if (!el) draw(client.read()); }
    if (ui.grouping && !e.target.closest('.dg-layout')) { ui.grouping=false; if (!el) draw(client.read()); }
    if (ui.colsOpen && !e.target.closest('.dg-cols-wrap')) { ui.colsOpen=false; if (!el) draw(client.read()); }
    if (ui.owner && !e.target.closest('.dg-owner-wrap')) { ui.owner=false; if (!el) draw(client.read()); }
    if (el) {
      try { dispatch(el.dataset.cmd,el.dataset.value,el.dataset); }
      catch (error) { notice(error.message); }
    } else if (e.target===dialog) dialog.close();
  });
  on(root,'input',e=>{
    if (e.target===filter) dispatch('filter',filter.value);
    if (e.target.matches('.dg-palette-input')) list();
    if (e.target.closest('.dg-arm[data-ask-id]') && e.target.dataset?.askItem) {
      const id = e.target.dataset.askItem;
      ui.asks[id] = {...(ui.asks[id] || {}), [e.target.name]: e.target.type==='number' ? (e.target.value===''?'':Number(e.target.value)) : e.target.value};
    } else if (ui.armed && e.target.closest('.dg-arm') && e.target.name) ui.armed.values[e.target.name]=e.target.value;
    if (e.target.closest('.dg-compose')) { ui.drafts[ui.chat || SOLO]=e.target.value; e.target.rows=lines(e.target.value); }
  });
  root.addEventListener('toggle',e=>{
    const id = e.target?.dataset?.thoughtId;
    if (id) { if (e.target.open) ui.thoughts.add(id); else ui.thoughts.delete(id); }
  },{capture:true,signal:events.signal});
  // The event is queued. A form opened since then belongs to a newer dialog.
  on(dialog,'close',()=>{ if (!dialog.open && ui.armed?.modal) ui.armed=null; });
  on(window,'keydown',e=>{
    if (e.isComposing || e.defaultPrevented) return;
    const field = e.target.closest?.('.dg-arm');
    // In chat, Enter sends and Shift+Enter breaks the line. Escape leaves the field to the visible pane title.
    if (e.target.matches?.('.dg-compose textarea')) {
      if (e.key==='Enter' && !e.shiftKey) { e.preventDefault(); return dispatch('say'); }
      if (e.key==='Escape') {
        e.preventDefault();
        const recTitle = $('.dg-inspector .dg-detail-title');
        return (recTitle?.offsetWidth ? recTitle : $('.dg-chat-pane .dg-detail-title'))?.focus({preventScroll:true});
      }
    }
    if (field) {
      const askId = field.dataset.askId;
      if (e.key==='Enter' && !e.shiftKey && e.target.matches('input,textarea')) {
        e.preventDefault();
        return askId ? dispatch('answer',askId) : dispatch('confirm');
      }
      if (e.key.startsWith('Arrow') && e.target.matches('.dg-choice-opt')) {
        e.preventDefault();
        const options=[...e.target.parentElement.children];
        const to=options[(options.indexOf(e.target)+(/Up|Left/.test(e.key)?-1:1)+options.length)%options.length];
        return askId ? dispatch('ask-choose',to.dataset.value,to.dataset) : dispatch('choose',to.dataset.value,to.dataset);
      }
    }
    if (dialog.open) {
      if (e.key==='Tab') {
        const stops=[...dialog.querySelectorAll('input, textarea, button:not(:disabled)')];
        if (e.shiftKey && e.target===stops[0]) {e.preventDefault();stops.at(-1).focus();}
        else if (!e.shiftKey && e.target===stops.at(-1)) {e.preventDefault();stops[0].focus();}
      }
      if (!$('.dg-palette-list')) return;
      if (e.key==='Enter' && e.target.matches('.dg-palette-input')) {e.preventDefault(); dialog.querySelectorAll('.dg-palette-item')[active]?.click();}
      if (['ArrowUp','ArrowDown'].includes(e.key)) {e.preventDefault(); mark(active+(e.key==='ArrowUp'?-1:1));}
      return;
    }
    if ((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k') {e.preventDefault();return palette();}
    if ((e.ctrlKey||e.metaKey)&&e.key===',') {e.preventDefault();return dispatch('account');}
    if (e.key==='Escape') {
      e.preventDefault();
      const v=client.read();
      if (ui.menu) dispatch('menu');
      else if (ui.roster) dispatch('roster');
      else if (ui.account) dispatch('account');
      else if (ui.grouping) dispatch('groups');
      else if (ui.colsOpen) { dispatch('columns'); $('.dg-cols-btn')?.focus({preventScroll:true}); }
      else if (ui.owner) dispatch('owner');
      else if (ui.armed) dispatch('cancel');
      else if (ui.chat) dispatch('close-chat');
      else if (ui.expanded) dispatch('expand');
      else if (v.selected) dispatch('close');
      else if (v.filter) dispatch('filter','');
      else dispatch('clear');
      return;
    }
    if (!shortcuts || field || e.ctrlKey || e.altKey || e.metaKey || e.target.matches('input,textarea,select') || e.target.isContentEditable) return;
    const cmd = new Map([[':','palette'],['/','focus'],['j','next'],['k','previous'],['[','previous'],[']','next'],['a','act'],['?','account'],...(chatSession?[['m','compose']]:[])]).get(e.key);
    // A core action's own key, the one shown on its button.
    const core = !cmd && client.read().actions.find(x=>x.key===e.key && !x.unavailable);
    if (core) { e.preventDefault(); return run(client.prepare(core.id,null)); }
    if (cmd) {
      e.preventDefault();
      if (cmd==='focus') {
        if (!filter.offsetWidth) dispatch('close');
        filter.focus();
      // The key reaches the primary action. Invoking it stays a second, visible step.
      } else if (cmd==='act') $('[data-slot=gate] [data-cmd=invoke]')?.focus();
      // `m` opens chat when ChatApi is attached (targeting open record's owner, or solo assistant).
      else if (cmd==='compose') {
        const btn = $('[data-slot=header] [data-cmd=chat]');
        const to = btn ? (btn.dataset.value || SOLO) : (client.read().participants.find(p=>p.id===ui.chat)?.id ?? (!client.read().participants.some(p=>!p.you) ? SOLO : null));
        if (to) dispatch('chat',chatAttr(to),{open:true}); else dispatch('roster');
      }
      else dispatch(cmd);
    }
  });
  return {client,dispatch,refresh:session.refresh,destroy(){destroyed=true;unmountStage();if(rafId)cancelAnimationFrame(rafId);events.abort();clearTimeout(timer);clearInterval(tick);chatSession?.close();session.close();root.replaceChildren();}};
}
