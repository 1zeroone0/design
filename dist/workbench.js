import { connect, composeRecord } from './client.js';
import { STATE_META, initPreferences, setPhase, setDensity, formatStepper } from './grammar.js';

const esc = value => String(value ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;')
  .replaceAll('>','&gt;').replaceAll('"','&quot;');
const icons = {
  search:'M17 17l5 5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0',
  inbox:'M2 14l4-10h12l4 10v6H2zM2 14h6l2 3h4l2-3h6',
  agents:'M12 2v4M4 6h16v14H4zM1 12h3m16 0h3M9 11v2m6-2v2m-6 3h6',
  history:'M4 4v6h6M4 10a8.5 8.5 0 1 1 0 5',
  upload:'M12 22V3m-8 8 8-8 8 8M4 17v5h16v-5',
  lens:'M3 6h18M3 12h18M3 18h18', density:'M4 5h16M4 10h16M4 15h16M4 20h16'
};
const icon = name => '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="'+(Object.hasOwn(icons,name)?icons[name]:icons.lens)+'"/></svg>';
const mini = s => `<span class="dg-stem-mini" data-state="${s}" aria-hidden="true"></span>`;
const stem = '<span class="dg-stem" aria-hidden="true"></span>';
function button(cmd, value, label, cls = '', attrs = '') {
  return `<button type="button" class="${cls}" data-cmd="${cmd}" data-value="${esc(value)}" ${attrs}>${label}</button>`;
}
const pressed = active => 'aria-pressed="'+active+'"';
const hint = label => `aria-label="${esc(label)}" title="${esc(label)}"`;

function row(r, v) {
  const table = v.layout === 'table';
  const detail = [r.id,r.subtitle].filter(Boolean).join(' · ');
  const label = STATE_META[r.signal].label;
  return button('inspect',r.id,`${stem}
    ${table?`<span class="dg-column dg-mono">${esc(r.id)}</span>`:''}
    <span class="dg-row-main"><span class="dg-row-title">${esc(r.title)}</span>
    <span class="dg-row-sub">${esc(detail)}${r.agentId?`<span class="dg-agent-ref">◇ ${esc(r.agentId)}</span>`:''}</span></span>
    ${table?`<span class="dg-column">${esc(r.subtitle)}</span><span class="dg-column">${esc(r.status)}</span>`:''}
    <span class="dg-row-meta">${esc(table ? label : r.status)}</span>
    <span class="dg-row-val">${esc(r.value)}</span>`,
    (table?'dg-table-row':'dg-row')+(v.selected===r.id?' is-selected':''),
    `data-state="${r.signal}" aria-expanded="${v.selected===r.id}" ${hint([r.title,detail,label,r.status,r.value,r.agentId].filter(Boolean).join(', '))}`);
}
function collection(v, folded) {
  if (!v.rows.length) return `<div class="dg-empty">No matching records.${v.filter||v.signal||v.metric ?
    button('clear','','Clear filters','dg-tool') : button('palette','','Search everything','dg-tool')}</div>`;
  if (v.layout==='table') return `<div class="dg-table-shell">
    <div class="dg-table-head"><span></span><span class="dg-column">ID</span><span>Record</span><span class="dg-column">Context</span><span class="dg-column">Status</span><span>Signal</span><span>Value</span></div>
    ${v.rows.map(r=>row(r,v)).join('')}</div>`;
  return v.ledger.slice(1).map(({key,label,count})=>{
    if (v.signal && key!==v.signal) return '';
    const shut = folded.has(key);
    return `<section class="dg-slab">${button('fold',key,mini(key)+esc(label)+
      `<span class="dg-slab-count">${count}</span><span class="dg-slab-spacer"></span><span aria-hidden="true">${shut?'›':'⌄'}</span>`,
      'dg-slab-head',`aria-expanded="${!shut}"`)}
      <div class="dg-slab-rows" ${shut?'hidden':''}>${v.rows.filter(r=>r.signal===key).map(r=>row(r,v)).join('')}</div></section>`;
  }).join('');
}
function block(b) {
  if (!b) return '';
  const rows = b.rows || [];
  const trace = b.type==='trace';
  const total = trace ? rows.reduce((s,[,v])=>s+Number(v),0) : 0;
  let offset = 0;
  return `<section class="dg-evidence"><h3>${esc(b.title)}</h3>
    ${b.text?`<p>${esc(b.text)}</p>`:''}
    ${rows.map(([key,value])=>{
      if (b.type==='links') return button('link',key,'<span>'+esc(value)+'</span> ↗','dg-link');
      let bar = '';
      if (trace && total > 0 && Number(value)>=0) {
        bar = `<span class="dg-span"><i style="margin-left:${100*offset/total}%;width:${100*Number(value)/total}%"></i></span>`;
        offset += Number(value);
      }
      return `<div class="dg-pair"><span>${esc(key)}</span>${bar}<span>${esc(value)}</span></div>`;
    }).join('')}</section>`;
}
function inspector(v, expanded) {
  const {header,identity:r,facts,gate,sections} = composeRecord(v.record);
  const i = v.rows.indexOf(v.record);
  return `<div data-slot="header"><span class="dg-detail-id">${esc(header.id)}</span>
    <div class="dg-stepper">${button('previous','','‹','dg-stepper-btn',hint('Previous record')+(i?'':' disabled'))}
      <span class="dg-stepper-count">${formatStepper(i,v.rows.length)}</span>
      ${button('next','','›','dg-stepper-btn',hint('Next record')+(i===v.rows.length-1?' disabled':''))}</div>
    ${button('expand','',expanded?'Split':'Expand','dg-tool dg-expand')}
    ${button('close','','×','dg-tool dg-tool-close',hint('Close explorer'))}</div>
    <div class="dg-inspector-scroll"><div class="dg-inspector-inner">
      <div data-slot="identity" data-state="${r.signal}">${stem}<div>
        <span class="dg-kicker">${STATE_META[r.signal].label}${r.status && r.status!==r.signal?' · '+esc(r.status):''}</span>
        <h2 tabindex="-1" class="dg-detail-title">${esc(r.title)}</h2>
        <p class="dg-detail-sub">${esc(r.subtitle)}</p></div></div>
      ${facts.length?`<dl data-slot="facts">${facts.map(([k,val])=>`<div><dt>${esc(k)}</dt><dd>${esc(val)}</dd></div>`).join('')}</dl>`:''}
      <div data-slot="gate">${block(gate.lead)}
        <div class="dg-btn-row">${gate.actions.map((a,n)=>button('invoke',a.id,esc(a.label),
          'dg-btn'+(n?'':' is-primary'),`data-version="${header.version}" data-target="${esc(header.id)}"`)).join('')}</div>
      </div><div data-slot="sections">${sections.map(block).join('')}</div>
    </div></div>`;
}

export async function mountWorkbench(root, api, {name='Workspace',storagePrefix='dg', shortcuts=true, lensIcons={}}={}) {
  const $ = sel => root.querySelector(sel);
  const css = getComputedStyle(document.documentElement);
  const phases = (css.getPropertyValue('--dg-phases').trim() || 'dusk day bluehour').split(/\s+/);
  let {phase,density} = initPreferences({storagePrefix,validPhases:phases,
    defaultPhase:css.getPropertyValue('--dg-default-phase').trim()||phases[0]});
  root.innerHTML = `<div class="dg-shell dg-client">
    <aside class="dg-rail"><div class="dg-rail-head">
      ${button('phase','','<span class="dg-brand-mark"></span><span class="dg-brand-name">'+esc(name)+'</span>','dg-brand',hint('Cycle phase'))}
    </div>
    ${button('palette','',icon('search')+'<span class="dg-nav-label">Search</span><kbd class="dg-rail-kbd">⌘K</kbd>','dg-rail-search',hint('Search everything'))}
    <nav class="dg-rail-nav" aria-label="Lenses"></nav>
    <div class="dg-rail-foot">${button('density','',icon('density')+'<span class="dg-nav-label"></span>','dg-id-btn',hint('Toggle row density'))}</div>
    </aside>
    <main class="dg-workspace">
      <section class="dg-pane dg-main-pane" aria-label="Collection"><div class="dg-pane-scroll">
        <header class="dg-header"></header>
        <div class="dg-deck"><div class="dg-ledger" role="group" aria-label="Filter by signal"></div>
        <div class="dg-toolbar"><label class="dg-filter-wrap"><input class="dg-filter-input" aria-label="Filter current view" placeholder="Filter this view…" type="search" autocomplete="off"><kbd aria-hidden="true" class="dg-filter-kbd">/</kbd></label>
        <div class="dg-segmented" role="group" aria-label="Layout"></div></div></div>
        <div class="dg-records"></div>
      </div></section><aside class="dg-pane dg-inspector" aria-label="Record explorer" hidden></aside>
    </main>
    <dialog class="dg-modal" aria-label="Search everything"></dialog>
    <div role="status" class="dg-toast" hidden></div></div>`;
  const dialog = $('dialog'), filter = $('.dg-filter-input'), scroll = $('.dg-pane-scroll');
  const folded = new Set();
  let expanded = false, previous, results = [], plan, session, timer, sending = false;
  function notice(message) {
    const el = $('.dg-toast');
    el.textContent = message;
    el.hidden = false;
    clearTimeout(timer);
    timer = setTimeout(()=>el.hidden=true,4000);
  }
  function draw(v) {
    const active = document.activeElement;
    const focus = root.contains(active) && active.closest('button');
    const wasInside = $('.dg-inspector').contains(active);
    const y = $('.dg-inspector-scroll')?.scrollTop || 0;
    const left = previous?.selected && !v.record;
    if (previous?.lens!==v.lens || previous?.search!==v.search) scroll.scrollTop=0;
    if (!v.record) expanded=false;
    const unfold = v.record && folded.delete(v.record.signal);
    const step = previous && previous.rows===v.rows && previous.layout===v.layout &&
      previous.selected!==v.selected && !unfold && !folded.size;
    $('.dg-rail-nav').innerHTML = v.lenses.map(({id,label,count},i)=>
      (i===2?'<div class="dg-rail-sep"></div>':'')+button('lens',id,icon(i<2?id:lensIcons[id])+
        `<span class="dg-nav-label">${esc(label)}</span><span class="dg-nav-count">${count}</span>`,
        'dg-nav-item',hint(label+' · '+count)+(v.lens===id?' aria-current="page"':''))).join('');
    $('.dg-id-btn .dg-nav-label').textContent = density==='compact'?'Compact':'Comfortable';
    const workspace = $('.dg-workspace');
    workspace.classList.toggle('has-detail',!!v.record);
    workspace.classList.toggle('detail-expanded',expanded);
    $('.dg-header').innerHTML = `<div><h1 class="dg-title">${esc(v.title)}</h1>
      ${v.search ? button('palette','',esc(v.search)+'　⌘K','dg-query') : ''}</div>
      <div class="dg-stats">${v.metrics.map(m=>button('metric',m.id,
        `<span class="dg-stat-val">${esc(m.value)}</span><span class="dg-stat-lbl">${esc(m.label)}</span>`,
        'dg-stat',pressed(v.metric===m.id))).join('')}</div>`;
    $('.dg-ledger').innerHTML = v.ledger.map(({key,state,label,count,flex})=>button('signal',state,
      `<span class="dg-ledger-left">${state?mini(state):''}<span class="dg-ledger-lbl">${label}</span></span><span class="dg-ledger-n">${count}</span>`,
      'dg-ledger-cell'+(state?'':' is-all'),hint(label+' '+count)+' '+pressed(state===v.signal)+
      (state?` data-state="${state}" style="--n:${flex}"`:''))).join('');
    if (filter.value!==v.filter) filter.value=v.filter;
    $('.dg-segmented').innerHTML = ['groups','table'].map(l=>button(l,'',l==='groups'?'Groups':'Table','dg-seg-opt',pressed(l===v.layout))).join('');
    if (step) {
      for (const el of $('.dg-records').querySelectorAll('[data-cmd="inspect"]')) {
        const selected = el.dataset.value===v.selected;
        if (selected || el.classList.contains('is-selected')) {
          el.classList.toggle('is-selected',selected);
          el.setAttribute('aria-expanded', String(selected));
        }
      }
    } else $('.dg-records').innerHTML = collection(v,folded);
    const detail = $('.dg-inspector');
    detail.hidden = !v.record;
    detail.innerHTML = v.record ? inspector(v,expanded) : '';
    if (v.record && v.selected===previous?.selected) $('.dg-inspector-scroll').scrollTop=y;
    if (active.matches('.dg-detail-title') && wasInside && v.record) {
      $('.dg-detail-title').focus({preventScroll:true});
    } else if (focus && !focus.isConnected) {
      const replacement = [...root.querySelectorAll('button')].find(b =>
        b.dataset.cmd===focus.dataset.cmd && b.dataset.value===focus.dataset.value && !b.disabled &&
        b.dataset.target===focus.dataset.target && b.dataset.version===focus.dataset.version);
      (replacement || (v.record && wasInside ? $('.dg-detail-title') : filter)).focus({preventScroll:true});
    }
    if (left && previous.revision!==v.revision) {
      notice(previous.selected+' left this view');
      if (wasInside) filter.focus({preventScroll:true});
    }
    previous = v;
  }
  session = await connect(api,draw,e=>notice(e.message));
  const client = session.client;
  function list(limit=40) {
    const q = $('.dg-palette-input').value;
    if (limit===40) results = client.search(q);
    $('.dg-palette-list').innerHTML =
      button('results',q,'Search all records'+(q?' for “'+esc(q)+'”':'')+' ↵','dg-palette-item')+
      results.slice(0,limit).map((x,i)=>button('pick',i,`<span>${esc(x.label)}</span><small>${esc(x.type)} · ${esc(x.target||x.id)}</small>`,'dg-palette-item')).join('')+
      (results.length>limit?button('more',limit,'Show more · '+(results.length-limit)+' remaining','dg-palette-item'):'');
    if (limit>40) $('.dg-palette-list [data-cmd="pick"][data-value="'+(limit-40)+'"]').focus();
    else $('.dg-palette-list').scrollTop=0;
  }
  function palette() {
    if (dialog.open) return;
    dialog.setAttribute('aria-label','Search everything');
    dialog.innerHTML = `<div class="dg-palette"><div class="dg-palette-top">
      <input class="dg-palette-input" placeholder="Search records, agents, actions, lenses…" aria-label="Global search" autocomplete="off">
      ${button('cancel','','×','dg-tool dg-tool-close',hint('Cancel'))}</div><div class="dg-palette-list"></div></div>`;
    $('.dg-palette-input').value = client.read().search;
    list();
    dialog.showModal();
    $('.dg-palette-input').select();
  }
  async function run(a, confirmed=false) {
    if (sending) return;
    if (a.confirm && !confirmed) {
      plan = a;
      dialog.setAttribute('aria-label','Confirm action');
      dialog.innerHTML = `<div class="dg-confirm"><strong>${esc(a.label)} · ${esc(a.target)}</strong>
      <p>${esc(a.confirm)}</p><div class="dg-btn-row">${button('cancel','','Cancel','dg-btn')}${button('confirm','',esc(a.label),'dg-btn is-primary')}</div></div>`;
      dialog.showModal();
      return;
    }
    sending=true;
    try {
      await session.invoke(a,confirmed);
      notice(a.label+' · '+a.target);
    } catch (e) { notice(e.message); }
    finally { sending=false; }
  }
  function dispatch(cmd,value, data={}) {
    const v = client.read();
    switch(cmd) {
      case 'palette': return palette();
      case 'more': return list(Number(value)+40);
      case 'cancel': return dialog.close();
      case 'confirm': dialog.close(); return run(plan,true);
      case 'invoke': return run(client.prepare(value,data.target ?? v.selected,data.version==null?undefined:Number(data.version)));
      case 'results': dialog.close(); cmd='search'; break;
      case 'link':
        if (!client.search('').some(x=>x.type==='record' && x.id===value)) return notice('Record no longer available');
        client.dispatch('search',''); cmd='inspect'; break;
      case 'pick': {
        const item=results[Number(value)], q=$('.dg-palette-input').value;
        dialog.close();
        if (item.type==='local') {
          if (item.id==='search') return dispatch('search',q);
          if (item.id==='filter') { if (!filter.offsetWidth) dispatch('close'); return filter.focus(); }
          return dispatch(item.id);
        }
        if (item.type==='lens') return dispatch('lens',item.id);
        const id=item.target || item.id;
        const a=item.target && client.prepare(item.id,id,item.version);
        client.dispatch('search',q);
        if (!client.read().rows.some(r=>r.id===id)) return dispatch('search',q);
        dispatch('inspect',id);
        if (a) return run(a);
        return;
      }
      case 'phase': phase=setPhase(phases[(phases.indexOf(phase)+1)%phases.length],{storagePrefix}); return;
      case 'density': density=setDensity(density==='compact'?'comfortable':'compact',{storagePrefix}); return draw(v);
      case 'expand': expanded=!expanded; return draw(v);
      case 'fold':
        if (v.record?.signal===value) client.dispatch('close');
        if (folded.has(value)) folded.delete(value); else folded.add(value);
        return draw(client.read());
      case 'signal': if (v.signal===value) value=null; break;
      case 'metric': if (v.metric===value) value=null; break;
    }
    if (['search','lens','filter','signal','metric','clear'].includes(cmd)) folded.clear();
    const next=client.dispatch(cmd,value);
    draw(next);
    if (cmd==='close') {
      const row=[...root.querySelectorAll('[data-cmd="inspect"]')].find(el=>el.dataset.value===v.selected);
      (row||filter).focus();
    }
    if (['inspect','next','previous'].includes(cmd) && next.record) {
      $('.is-selected')?.scrollIntoView({block:'nearest'});
      if (cmd==='inspect' || !$('.dg-main-pane').offsetWidth) $('.dg-detail-title').focus({preventScroll:true});
    }
    if (cmd==='search') filter.focus();
  }
  const events = new AbortController();
  const on = (el,type,handler)=>el.addEventListener(type,handler,{signal:events.signal});
  on(root,'click',e=>{
    const el=e.target.closest('button[data-cmd]');
    if (el) {
      try { dispatch(el.dataset.cmd,el.dataset.value,el.dataset); }
      catch (error) { notice(error.message); }
    } else if (e.target===dialog) dialog.close();
  });
  on(root,'input',e=>{
    if (e.target===filter) dispatch('filter',filter.value);
    if (e.target.matches('.dg-palette-input')) list();
  });
  on(window,'keydown',e=>{
    if (e.isComposing || e.defaultPrevented) return;
    if (dialog.open) {
      if (e.key==='Tab') {
        const stops=[...dialog.querySelectorAll('input, button:not(:disabled)')];
        if (e.shiftKey && e.target===stops[0]) {e.preventDefault();stops.at(-1).focus();}
        else if (!e.shiftKey && e.target===stops.at(-1)) {e.preventDefault();stops[0].focus();}
      }
      if (e.key==='Enter' && e.target.matches('.dg-palette-input')) {e.preventDefault(); dispatch('results',e.target.value);}
      if (['ArrowUp','ArrowDown'].includes(e.key) && $('.dg-palette-list')) {
        e.preventDefault();
        const items=[...dialog.querySelectorAll('input,.dg-palette-item')];
        items[Math.max(0,Math.min(items.length-1,items.indexOf(e.target)+(e.key==='ArrowUp'?-1:1)))].focus();
      }
      return;
    }
    if ((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k') {e.preventDefault();return palette();}
    if (e.key==='Escape') {
      e.preventDefault();
      const v=client.read();
      if (expanded) dispatch('expand');
      else if (v.selected) dispatch('close');
      else if (v.filter) dispatch('filter','');
      else dispatch('clear');
      return;
    }
    if (!shortcuts || e.ctrlKey || e.altKey || e.metaKey || e.target.matches('input,textarea,select') || e.target.isContentEditable) return;
    const cmd = new Map([[':','palette'],['/','focus'],['j','next'],['k','previous'],['[','previous'],[']','next']]).get(e.key);
    if (cmd) {
      e.preventDefault();
      if (cmd==='focus') {
        if (!filter.offsetWidth) dispatch('close');
        filter.focus();
      } else dispatch(cmd);
    }
  });
  return {client,dispatch,refresh:session.refresh,destroy(){events.abort();clearTimeout(timer);session.close();root.replaceChildren();}};
}
