// Pure terminal adapter: a frame renderer and a key-driven state machine. No
// I/O here. A host owns the terminal modes, the input stream and the transport.
import { STATE_META } from './grammar.js';
import { composeRecord, formatAge, cell, fieldText, groupKey } from './client.js';

const segments = new Intl.Segmenter('en', {granularity:'grapheme'});
export const clean = s => String(s ?? '').replace(/[\x00-\x1f\x7f-\x9f]/g,' ');
const sgr = /\x1b\[[\d;]*m/g;
const wide = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︐-︙︰-﹯！-｠￠-￦\u{20000}-\u{3fffd}]|\p{Emoji_Presentation}|️/u;
const size = g => wide.test(g) ? 2 : /^\p{Mark}+$/u.test(g) ? 0 : 1;
export function cells(text) {
  let n=0;
  for (const {segment} of segments.segment(text.replace(sgr,''))) n+=size(segment);
  return n;
}
export function clip(text, width) {
  const str=clean(text);
  if (width<1) return '';
  if (cells(str)<=width) return str;
  let n=0,out='';
  for (const {segment} of segments.segment(str)) {
    n+=size(segment);
    if (n>=width) break;
    out+=segment;
  }
  return out+'…';
}
export function wrap(text, width) {
  const lines=[];
  let line='';
  for (const word of clean(text).split(/\s+/).filter(Boolean)) {
    if (line && cells(line+' '+word)>width) {lines.push(line);line='';}
    line+=(line?' ':'')+word;
  }
  if (line) lines.push(line);
  return lines.map(l=>clip(l,width));
}
const gap = n => ' '.repeat(Math.max(0,n));
const pad = (s,w) => s+gap(w-cells(s));
const lpad = (s,w) => gap(w-cells(s))+s;
const loud = s => s==='error'||s==='blocked';
const stemOf = s => STATE_META[s]?.tuiStem || '·';
// Colour belongs to the host palette. `mono` keeps structure and drops every colour.
function ink(mode) {
  return (text,attr='',signal)=>{
    const index=STATE_META[signal]?.ansi;
    const color=mode==='ansi' && index!=null ? (index===8?'90':String(30+index)) : '';
    const keep=mode==='ansi'?attr:String(attr).split(';').filter(c=>c && Number(c)<30).join(';');
    const code=[keep,color].filter(Boolean).join(';');
    const s=clean(text);
    return mode!=='plain' && code ? '\x1b['+code+'m'+s+'\x1b[0m' : s;
  };
}
// Left text, right text, one line. The right side always survives.
function span(left,right,w,paint,ls='',rs='2') {
  const R=clip(right,Math.max(0,Math.floor(w*.6)));
  const L=clip(left,w-cells(R)-(R?2:0));
  return paint(L,ls)+gap(w-cells(L)-cells(R))+paint(R,rs);
}

export function ledgerBar(ledger,width,mode='plain') {
  const paint=ink(mode);
  const buckets=ledger.filter(s=>s.state && s.count).slice(0,Math.max(0,width));
  if (!buckets.length) return '─'.repeat(Math.max(0,width));
  const space=width>=2*buckets.length-1?' ':'';
  const budget=width-(buckets.length-1)*space.length;
  const sizes=buckets.map(b=>Math.max(1,Math.floor(b.share*budget)));
  let used=sizes.reduce((a,b)=>a+b,0);
  for(let i=0;used<budget;i++,used++) sizes[i%sizes.length]++;
  while(used>budget) {
    for(let i=sizes.length-1;i>=0 && used>budget;i--) {
      if(sizes[i]>1) {sizes[i]--;used--;}
    }
  }
  return buckets.map(({state},i)=>paint(STATE_META[state].tuiBar.repeat(sizes[i]),'',state)).join(space);
}

// The record object in cells: its state, the record, where it stands, then
// sections of rows. The rows are the same ones the workbench draws; each
// section keeps its labels in one narrow column so values line up.
function details(view,w,paint,{now,note,blocks,resolve}) {
  const record=view.record;
  const {header,identity:r,sections,owning,gate}=composeRecord(record,blocks);
  const people=new Map((view.participants || []).map(p=>[p.id,p])), mark=id=>people.get(id)?.kind==='agent'?'◇ ':'';
  // The head of a record: its state, its id, its title. Nothing else.
  const id=clip(header.id,Math.max(4,w-14)), lead=cells(id)+4;
  // A title that only repeats the id is not printed beside it.
  const same=clean(r.title).toLowerCase()===clean(header.id).toLowerCase();
  const out=same ? [paint(stemOf(r.signal),loud(r.signal)?'1':'',r.signal)+' '+paint(id,'1')]
    : wrap(clean(r.title),Math.max(8,w-lead)).map((l,n)=>n ? gap(lead)+l
    : paint(stemOf(r.signal),loud(r.signal)?'1':'',r.signal)+' '+paint(id,'1')+'  '+l);
  if (note) out.push(...wrap(note,w).map(l=>paint(l,'35')));
  const said=x=>x.field ? (x.field.type==='participant'?mark(x.field.value):'')+clean(fieldText(x.field,now)) : clean(x.value);
  const draw=section=>{
    const rows=section.rows, keyed=rows.filter(x=>x.label!=null && !x.record);
    const idw=Math.max(0,...rows.filter(x=>x.record).map(x=>cells(clean(x.record))));
    const kw=Math.min(16,Math.floor(w*.4),Math.max(0,...keyed.map(x=>cells(clean(x.label)))));
    const vw=Math.max(0,...keyed.filter(x=>x.track).map(x=>cells(clean(x.value)))), room=w-kw-vw-(kw?4:2);
    // Chrome is lower case in a terminal; a block's own title is the domain's.
    const lines=section.title?[paint(clip(['fields','activity'].includes(section.type)?section.title.toLowerCase():section.title,w),'2')]:[];
    for (const x of rows) {
      if (x.record) {
        const t=resolve(x.record);
        // A record that is no longer there stays listed, dimmed: it cannot be opened.
        lines.push(t ? paint(stemOf(t.signal),loud(t.signal)?'1':'',t.signal)+' '+paint(pad(clean(x.record),idw),'1')+'  '+clip(t.title,w-idw-4)
          : paint(stemOf()+' '+pad(clean(x.record),idw)+'  '+clip(x.label,w-idw-4),'2'));
      } else if ('by' in x) {
        const age=formatAge(x.at,now), ageW=age?cells(age)+2:0;
        const who=clip((x.kind==='agent'?'◇ ':'')+clean(x.by ?? ''),Math.min(12,Math.max(4,w-ageW-6)));
        const textW=Math.max(1,w-cells(who)-2-ageW);
        const [first='',...more]=wrap(x.text,textW);
        lines.push(paint(who,'2')+'  '+pad(first,textW)+(age?'  '+paint(age,'2'):''));
        for (const line of more) lines.push(gap(cells(who)+2)+line);
      } else if (x.label==null) lines.push(...wrap(x.text,w),...wrap(x.detail || '',w).map(l=>paint(l,'2')));
      else if (x.track && room>=8) {
        const at=n=>Math.round(room*Math.max(0,Math.min(100,n))/100), from=at(x.track.from), to=Math.max(from+1,at(x.track.to));
        const next=x.track.next==null?to:at(x.track.next);
        lines.push((kw?paint(pad(clip(x.label,kw),kw),'2')+'  ':'')+paint('·'.repeat(from),'2')+paint('─'.repeat(Math.min(to,next)-from),'1')+
          paint('╌'.repeat(Math.abs(next-to)),'1')+paint('·'.repeat(Math.max(0,room-Math.max(to,next))),'2')+'  '+paint(lpad(clean(x.value),vw),x.strong?'1':''));
      } else lines.push(paint(pad(clip(x.label,kw),kw),'2')+'  '+paint(clip(said(x),w-kw-2),x.strong?'1':''));
    }
    return lines;
  };
  const [first,...rest]=sections;
  if (first) out.push('',...draw(first));
  const offered = gate.actions.length ? gate.actions : Object.values(owning);
  if (offered.length) {
    const [lead,...others]=offered.map(a=>a.label.toLowerCase()+(a.input?.length?'…':''));
    const primary=clip(lead,w-4), beside=clip(others.join('  '),w-6-cells(primary));
    out.push('',paint('[a]','35;1')+' '+paint(primary,'1')+(beside?'  '+paint(beside,'2'):''));
  }
  const why=new Map();
  for (const a of gate.unavailable) why.set(a.unavailable,[...(why.get(a.unavailable) || []),a.label.toLowerCase()]);
  for (const [reason,labels] of why) out.push(...wrap(reason.toLowerCase()+': '+labels.join(', '),w).map(l=>paint(l,'2')));
  for (const section of rest) out.push('',...draw(section));
  // The chat with whoever owns this record, apart from the record's activity: what was said between you, oldest first.
  const owner=people.get(record.owner);
  if (owner && !owner.you) out.push('',paint(clip('chat with '+mark(owner.id)+clean(owner.id),Math.max(8,w-14)),'2')+(view.say && w>=28?'  '+paint('[m]','35;1')+' '+paint('message','2'):''),
    ...draw({rows:owner.chat || []}));
  return out;
}

// One line per record under one header: id, title, then the lens's fields in
// columns. Only the visible window is measured. Columns drop from the right as
// the pane narrows; nothing wraps and no value appears without its label above.
function listing(view,w,body,paint,now) {
  const {rows,record}=view;
  const at=Math.max(0,view.position ?? rows.indexOf(record));
  const first=Math.max(0,at-body), shown=rows.slice(first,at+body);
  const by=view.groupBy || 'signal', keyOf=r=>groupKey(r,by);
  const count=new Map((view.groups || []).map(g=>[g.key,g.rows.length])), named=new Map((view.groups || []).map(g=>[g.key,g.label]));
  // The id is the record's key, so it is the last thing to be cut: it may take half the pane.
  const idw=Math.min(Math.max(6,Math.floor(w/2)),Math.max(2,...shown.map(r=>cells(clean(r.id)))));
  const agents=new Set((view.participants || []).filter(p=>p.kind==='agent').map(p=>p.id));
  const said=(r,c)=>{const f=cell(r,c.key);return f?(f.type==='participant' && agents.has(f.value)?'◇ ':'')+clean(fieldText(f,now)):'';};
  // The first column after the id takes what is left; the others are as wide as
  // what they hold and drop from the right while the first has under 16 cells.
  const [lead,...others]=view.columns || [];
  let columns=others.map(c=>({...c,width:Math.min(16,Math.max(cells(clean(c.label)),...shown.map(r=>cells(said(r,c)))))}));
  const rest=()=>w-3-idw-columns.reduce((n,c)=>n+c.width+2,0);
  while (columns.length && rest()<16) columns=columns.slice(0,-1);
  const tw=Math.max(0,rest());
  const list=[];
  let active=0,last=rows[first-1] && keyOf(rows[first-1]);
  if (body>=6) list.push(paint(gap(2)+pad('id',idw)+(lead?' '+pad(clip(clean(lead.label).toLowerCase(),tw),tw):'')+
    columns.map(c=>'  '+pad(clip(clean(c.label).toLowerCase(),c.width),c.width)).join(''),'2'));
  for (const r of shown) {
    const s=r.signal, selected=r.id===record?.id, key=keyOf(r);
    if (view.layout!=='table' && last!==key && body>=9)
      list.push(paint(clip(by==='signal'?String(named.get(key) ?? key).toLowerCase():String(named.get(key) ?? key),w-6),'1')+paint(' '+(count.get(key) ?? ''),'2'));
    last=key;
    if (selected) active=list.length;
    const id=clip(r.id,idw), quiet=!selected && ['done','idle'].includes(s);
    list.push(paint(stemOf(s),loud(s)?'1':'',s)+' '+paint(id,selected?'7;1':'1',selected && s!=='idle'?s:undefined)+gap(idw-cells(id))+
      (lead?' '+paint(pad(clip(said(r,lead),tw),tw),quiet?'2':''):'')+columns.map(c=>'  '+paint(pad(clip(said(r,c),c.width),c.width),'2')).join(''));
  }
  const start=Math.max(0,active-(body-3));
  return list.slice(start,start+body-2);
}

const keymap=[['1–9','lenses'],['j k','select'],['↵','inspect'],['↑ ↓','scroll detail'],['a','act on record'],
  ['o','open a linked record'],['/','filter this view'],[':','search everything'],['f','cycle signal'],
  ['m','message the owner, or anyone'],['g','table, or group by'],['esc','back'],['q','quit']];

export function renderFrame(view,{width=118,height=32,mode='plain',detail=false,
  footer='',offset=0,help=false,choices=[],cursor=0,drawer='',prompt=null,toast=null,note='',
  now=view.now ?? Date.now(),blocks={},resolve=()=>null}={}) {
  const paint=ink(mode);
  if (width<24 || height<8) return Array.from({length:Math.max(0,height)},(_,i)=>i?'':clip('resize  q quit',width)).join('\n');
  const {record,ledger}=view;
  const split=!!record && width>=96 && !detail && !help;
  const single=!!record && detail && !help;
  const w=split?Math.floor((width-3)/2):width;
  const body=height-4;
  // Top bar: lenses with counts on the left, where you are and as whom on the right.
  const here=[view.lens==='results' && ': '+view.search,view.filter && '/ '+view.filter,view.signal && (view.signals?.[view.signal] || view.signal).toLowerCase()].filter(Boolean).join('  ');
  const whom=[view.principal?.label?.toLowerCase(),'r'+view.revision].filter(Boolean).join('  ');
  const right=clip(here || whom,Math.floor(width/2));
  const tab=(l,i)=>paint((i+1)+' ','2')+paint(clean(l.label).toLowerCase(),l.id===view.lens?'1;4':'2')+paint(' '+l.count,'2');
  let tabs=view.lenses.map(tab).join('  ');
  if (cells(tabs)+2+cells(right)>width) {
    const i=Math.max(0,view.lenses.findIndex(l=>l.id===view.lens));
    tabs=view.lens==='results'?paint('results','1;4'):view.lenses[i]?tab(view.lenses[i],i):'';
  }
  const header=cells(tabs)+2+cells(right)<=width ? tabs+gap(width-cells(tabs)-cells(right))+paint(right,here?'35':'2')
    : paint(clip(view.title.toLowerCase(),width),'1;4');
  const rule=join=>paint(split?'─'.repeat(w+1)+join+'─'.repeat(width-w-2):'─'.repeat(width),'2');
  const counts=ledger.slice(1).map(b=>STATE_META[b.state].tuiStem+' '+b.count).join('  ');
  const summary=counts || 'no matches';
  const left=[ledgerBar(ledger,w,mode),paint(clip(summary,w),'2'),...listing(view,w,body,paint,now)];
  const pane=split?width-w-3:width;
  const all=record && (split||single) ? details(view,pane,paint,{now,note,blocks,resolve}) : [];
  const from=Math.max(0,Math.min(offset,all.length-body));
  const shown=all.slice(from,from+body);
  // Say when there is more than the pane shows.
  if (from+body<all.length) shown[body-1]=paint(lpad('↓ '+(all.length-from-body+1)+' more',pane),'2');
  if (from>0) shown[0]=paint(lpad('↑ '+from+' above',pane),'2');
  const lines=[header,rule('┬')];
  let guide=[];
  if (help) {
    const half=Math.ceil(keymap.length/2), two=width>=96;
    const entry=([k,v])=>paint(pad(k,5),'1')+' '+paint(clip(v,width-6),'2');
    // The legend wraps rather than running off a narrow screen.
    const legend=[''];
    for (const [s,m] of Object.entries(STATE_META)) {
      const item=paint(m.tuiStem,loud(s)?'1':'',s)+' '+paint(s,'2');
      if (legend.at(-1) && cells(legend.at(-1))+3+cells(item)>width) legend.push('');
      legend[legend.length-1]+=(legend.at(-1)?'   ':'')+item;
    }
    guide=[paint('keys','1'),'',...(two ? keymap.slice(0,half).map((e,i)=>pad(entry(e),Math.floor(width/2))+(keymap[half+i]?entry(keymap[half+i]):''))
      : keymap.map(entry)),'',...legend];
  }
  for(let i=0;i<body;i++){
    if(help) lines.push(guide[i] || '');
    else if(split) lines.push(pad(left[i]||'',w)+' '+paint('│','2')+' '+(shown[i]||''));
    else lines.push(single?shown[i]||'':left[i]||'');
  }
  // A hairline-bounded drawer of typed choices: records with stems, actions, options.
  if (choices.length) {
    const n=Math.min(Math.max(1,body-2),8,choices.length);
    const top=Math.max(0,Math.min(cursor-n+1,choices.length-n));
    const rows=choices.slice(top,top+n).map((c,i)=>{
      const o=typeof c==='string'?{label:c}:c, on=top+i===cursor;
      const lead=(on?'› ':'  ')+(o.state?stemOf(o.state)+' ':'');
      const hint=clip(o.hint || '',Math.floor(width/2));
      const label=clip(o.label,width-cells(lead)-cells(hint)-(hint?2:0));
      return paint(on?'› ':'  ',on?'1':'2')+(o.state?paint(stemOf(o.state),loud(o.state)?'1':'',o.state)+' ':'')+
        paint(label,o.off?'2':on?'1;4':'')+gap(width-cells(lead)-cells(label)-cells(hint))+paint(hint,'2');
    });
    const sheet=[paint('─'.repeat(width),'2'),...(drawer && body>n+2?[paint(clip(drawer,width),'1')]:[]),...rows];
    lines.splice(lines.length-sheet.length,sheet.length,...sheet);
  }
  const keys=width>=54?'/ filter  : search  ? keys':'? keys';
  let foot;
  if (prompt) {
    // What went wrong with the input replaces the hint, at any width.
    const alert=prompt.alert && stemOf(prompt.alert.state)+' '+prompt.alert.text;
    const hint=clip(alert || (width>=72?prompt.hint || '':''),Math.max(0,width-12));
    const typed=clip((prompt.label?prompt.label+' ':'')+(prompt.text || ''),width-cells(hint)-6);
    foot=prompt.glyph ? paint(prompt.glyph,'35;1')+' '+typed+paint(' ','7')+gap(width-cells(typed)-cells(hint)-3)+paint(hint,alert?'1':'2')
      : paint(lpad(hint || 'esc cancel',width),'2');
  } else if (toast) {
    foot=paint(stemOf(toast.state),loud(toast.state)?'1':'',toast.state)+' '+span(toast.text,'? keys',width-2,paint,toast.bold?'1':'');
  } else if (footer || help) foot=paint(clip(footer || '? close',width),'1');
  else {
    const offered=(record?.actions || []).filter(a=>!a.unavailable), first=offered[0];
    const live=first ? first.label.toLowerCase()+(first.input?.length?'…':'') : '';
    const more=[offered.length>1 && '+'+(offered.length-1),single?'esc back':!record && view.rows.length?'↵ inspect':record && !split?'↵ open':'']
      .filter(Boolean).join('  ');
    // The live action is never squeezed to make room for global hints.
    const want=(live?4+cells(live):0)+(more?(live?2:0)+cells(more):0);
    const quiet=want+2+cells(keys)<=width?keys:'? keys', room=width-cells(quiet)-2, key=paint('[a]','35;1')+' ';
    let lead=(live?key+clip(live,Math.max(1,room-4-(more?cells(more)+2:0))):'')+(more?(live?'  ':'')+paint(more,'2'):'');
    if (cells(lead)>room) lead=live?key+clip(live,room-4):'';
    foot=pad(lead,width-cells(quiet))+paint(quiet,'2');
  }
  lines.push(rule(choices.length||help?'─':'┴'),foot);
  return lines.join('\n');
}

// The interaction model as a state machine over one connection. Keys in, frames
// out: the same sequence always yields the same screens, so it can be replayed.
export function createTerminal(session,{mode='plain',blocks={}}={}) {
  const c=session.client;
  let detail=false,help=false,offset=0,busy=false,toast=null,prompt=null,flow=null,note=null;
  let seen=c.read().revision,width=118;
  if (!c.read().record) c.dispatch('next');
  const identity=x=>x && [x.type,x.id ?? x.value,x.target].join('\x1f');
  function options() {
    const v=c.read();
    if (!prompt) return [];
    if (prompt.kind==='search') return [{label:'search all records',hint:'↵',item:{type:'search'}},
      ...c.search(prompt.text).filter(x=>x.type!=='local').map(x=>x.type==='record' ? {label:x.label,hint:x.id,state:x.signal,item:x}
        : x.type==='action' ? {label:(x.target?'↳ ':'')+x.label,hint:x.target?'action':'workspace',item:x}
        : x.type==='participant' ? {label:'message '+x.id,hint:x.label,state:x.signal,item:x} : {label:x.label,hint:'lens',item:x})];
    // One list for how the records are laid out: a table, or grouped by a state or a column.
    if (prompt.kind==='layout') return [{label:'table',hint:v.layout==='table'?'current':'',item:{type:'layout',id:'table'}},
      ...v.grouping.map(g=>({label:'group by '+g.label.toLowerCase(),hint:v.layout==='groups' && v.groupBy===g.key?'current':'',item:{type:'group',id:g.key}}))];
    if (prompt.kind==='actions') return (v.record?.actions || []).map(a=>a.unavailable ? {label:a.label,hint:a.unavailable.toLowerCase(),off:true}
      : {label:a.label+(a.input?.length?'…':''),
        hint:a.input?.length?'asks for '+a.input.map(f=>f.label.toLowerCase()).join(', '):a.confirm?'asks to confirm':'acts now',item:{...a,type:'action'}});
    if (prompt.kind==='links') return (v.record ? composeRecord(v.record,blocks).sections : []).flatMap(x=>x.rows).filter(x=>x.record)
      .map(x=>({label:x.label,hint:x.record,state:c.record(x.record)?.signal,item:c.record(x.record) && {type:'record',id:x.record}}));
    if (prompt.kind==='choice') return prompt.field.options.map(o=>({label:o.label,hint:o.hint,state:o.state,item:{...o,type:'option'}}));
    return [];
  }
  // A live refresh may reorder the list. The highlight follows the item, not the row.
  function place(list) {
    if (!prompt || !('cursor' in prompt)) return 0;
    const at=prompt.pin ? list.findIndex(o=>identity(o.item)===prompt.pin) : -1;
    prompt.cursor=Math.max(0,Math.min(at>=0?at:prompt.cursor,list.length-1));
    prompt.pin=identity(list[prompt.cursor]?.item);
    return prompt.cursor;
  }
  function move(delta) {
    const list=options();
    place(list);
    prompt.cursor=Math.max(0,Math.min(list.length-1,prompt.cursor+delta));
    prompt.pin=identity(list[prompt.cursor]?.item);
  }
  const say=(text,state,bold)=>{toast={text,state,bold};};
  function send() {
    const {plan,values}=flow;
    flow=prompt=null;
    busy=true;
    return session.invoke(plan,{confirmed:true,input:values}).then(
      ()=>{ note=null; say([plan.target,plan.label.toLowerCase()].filter(Boolean).join('  '),'done'); },
      e=>say(e.message,'error')).finally(()=>{busy=false;});
  }
  // Collect each declared input, then the confirmation, then send. Nothing is implied.
  function step() {
    const field=(flow.plan.input || []).find(f=>!(f.name in flow.values));
    if (field) prompt=field.type==='choice' ? {kind:'choice',field,cursor:0} : {kind:'text',field,text:String(field.value ?? '')};
    else if (flow.plan.confirm && !flow.confirmed) prompt={kind:'confirm'};
    else return send();
  }
  function begin(plan,values={}) { flow={plan,values}; return step(); }
  // Speaking is the one workspace operation that needs no drawer: to whom is known, and the open record is what it is about.
  function speak(to) {
    const v=c.read();
    if (!v.say) return say('nobody to message','idle');
    const values={about:v.record?.id ?? ''};
    if (to) values.to=to;
    return begin(c.prepare(v.say.id,null),values);
  }
  function pick(o) {
    const q=prompt.text, kind=prompt.kind, item=o?.item;
    if (!item) return o?.off ? say(o.hint,'idle') : (prompt=null);
    if (kind==='choice') { flow.values[prompt.field.name]=item.value; return step(); }
    prompt=null; offset=0;
    if (kind==='layout') { if (item.type==='group') c.dispatch('group',item.id); else c.dispatch('table'); return; }
    if (kind==='actions') return begin(c.prepare(item.id));
    if (kind==='links') { c.dispatch('inspect',item.id); note=null; detail=width<96; return; }
    detail=false;
    if (item.type==='search') c.dispatch('search',q);
    else if (item.type==='lens') c.dispatch('lens',item.id);
    else if (item.type==='participant') return speak(item.id);
    else if (item.target===null) return begin(c.prepare(item.id,null));
    else {
      c.dispatch('search',q);
      c.dispatch('inspect',item.target || item.id);
      detail=width<96;
      if (item.type==='action') return begin(c.prepare(item.id,item.target,item.version));
    }
  }
  // Keys are `{name}` for enter, escape, up, down, backspace and `{text}` for characters.
  function press(key) {
    const k=typeof key==='string' ? (key.length===1?{text:key}:{name:key}) : key;
    const s=k.text || '', name=k.name || '';
    if (busy) return;
    const v=c.read();
    toast=null;
    if (prompt) {
      if (name==='escape') {
        if (prompt.kind==='filter') c.dispatch('filter',prompt.was);
        prompt=flow=null;
      } else if (prompt.kind==='confirm') {
        if (s==='y') { flow.confirmed=true; return step(); }
        prompt=flow=null; say('cancelled','idle');
      } else if (name==='up'||name==='down') { if ('cursor' in prompt) move(name==='up'?-1:1); }
      else if (name==='enter') {
        if (prompt.kind==='filter') { prompt=null; detail=false; offset=0; }
        else if (prompt.kind==='text') {
          const f=prompt.field, value=prompt.text.trim();
          if (!value && f.required!==false) return say(f.label.toLowerCase()+' is required','blocked');
          if (f.type==='number' && !(Number(value)>=(f.min ?? -Infinity) && Number(value)<=(f.max ?? Infinity)))
            return say(f.label.toLowerCase()+' is out of range','blocked');
          flow.values[f.name]=value;
          return step();
        } else { const list=options(); return pick(list[place(list)]); }
      } else if (name==='backspace' || s) {
        if ('text' in prompt) {
          prompt.text=name==='backspace' ? Array.from(prompt.text).slice(0,-1).join('') : prompt.text+s;
          if ('cursor' in prompt) { prompt.cursor=0; prompt.pin=null; }
          if (prompt.kind==='filter') c.dispatch('filter',prompt.text);
        } else if (s==='j'||s==='k') move(s==='j'?1:-1);
        else if (/^[1-9]$/.test(s)) { const list=options(); if (list[Number(s)-1]) return pick(list[Number(s)-1]); }
      }
      return;
    }
    if (s==='q') return 'quit';
    if (s==='?'||help) help=!help;
    else if (s===':') prompt={kind:'search',text:v.search,cursor:0};
    else if (s==='/') prompt={kind:'filter',text:v.filter,was:v.filter};
    else if (name==='escape') {
      if (detail) detail=false;
      else if (v.record) c.dispatch('close');
      else if (v.filter||v.signal) c.dispatch('clear');
      else c.dispatch('lens','inbox');
      offset=0;
    } else if (s==='j'||s==='k') { c.dispatch(s==='j'?'next':'previous'); offset=0; note=null; }
    else if (name==='enter') { if (!v.record) c.dispatch('next'); detail=!detail; offset=0; }
    else if (name==='up'||name==='down') offset=Math.max(0,offset+(name==='up'?-1:1));
    else if (s==='g') prompt={kind:'layout',cursor:v.layout==='table'?0:1+Math.max(0,v.grouping.findIndex(g=>g.key===v.groupBy))};
    else if (s==='m') {
      if (!v.record) return speak();
      // To the owner of the open record when they are connected; otherwise it asks whom.
      const owner=v.participants.find(p=>p.id===v.record.owner && !p.you);
      return speak(owner?.id);
    }
    else if (s==='f') {
      const ids=v.ledger.slice(1).map(x=>x.state);
      c.dispatch('signal',ids[ids.indexOf(v.signal)+1]||null);
    } else if (/^[1-9]$/.test(s) && v.lenses[Number(s)-1]) {
      c.dispatch('lens',v.lenses[Number(s)-1].id); detail=false; offset=0; note=null;
    } else if (v.actions.some(a=>a.key===s && !a.unavailable)) {
      // A core action's own key, the same one the workbench shows on its button.
      return begin(c.prepare(v.actions.find(a=>a.key===s && !a.unavailable).id,null));
    } else if ((s==='a'||s==='x') && v.record) {
      if (v.record.actions?.length) prompt={kind:'actions',cursor:0}; else say('no actions for '+v.record.id,'idle');
    } else if (s==='o' && v.record) {
      prompt={kind:'links',cursor:0};
      if (!options().length) { prompt=null; say('no linked records','idle'); }
    }
  }
  // Call with every accepted view. Says who changed what and withdraws a pending
  // action whose target moved on, instead of sending it to a different version.
  function changed(v=c.read()) {
    if (v.revision===seen) return;
    seen=v.revision;
    const others=v.changes.filter(x=>!x.own && x.text);
    const target=flow?.plan.target, held=target!=null && c.record(target);
    if (target!=null && (!held || held.version!==flow.plan.version)) {
      flow=prompt=null;
      say(target+'  changed, review it again',held?.signal ?? 'idle',true);
    } else if (others.length && !busy) {
      const x=others[0];
      // A transition reads "what, by whom". Something said reads as its speaker's words.
      const who=x.by && (x.kind==='agent'?'◇ ':'')+x.by;
      const head=x.type==='said' && x.by===x.id && who ? who : x.id;
      say([head,x.type==='said' ? (x.by!==x.id && who?who+': ':'')+x.text : [x.text,who && 'by '+who].filter(Boolean).join(', ')].filter(Boolean).join('  ')+
        (others.length>1?', and '+(others.length-1)+' more':''),x.signal);
    }
    const mine=others.find(x=>x.id===v.selected && x.type!=='said');
    if (mine) note=[mine.text,mine.by && 'by '+(mine.kind==='agent'?'◇ ':'')+mine.by].filter(Boolean).join(', ');
  }
  function frame({width:cols=118,height=32,now}={}) {
    width=cols;
    const v=c.read();
    if (!v.record) { detail=false; note=null; }
    const list=options(), cursor=place(list), p=prompt, plan=flow?.plan;
    const bar=!p ? null : p.kind==='filter' ? {glyph:'/',text:p.text,hint:'↵ apply   esc clear'}
      : p.kind==='search' ? {glyph:':',text:p.text,hint:'↵ open   esc close'}
      : p.kind==='text' ? {glyph:'›',label:p.field.label.toLowerCase(),text:p.text,hint:'↵ '+plan.label.toLowerCase()+'   esc cancel'}
      : p.kind==='confirm' ? null : {hint:'↑↓ move   1–9 pick   ↵ choose   esc cancel'};
    return renderFrame(v,{width,height,mode,detail,offset,help,blocks,now,choices:list,cursor,note:note || '',
      drawer:!p ? '' : p.kind==='search' ? 'search' : p.kind==='layout' ? 'layout' : p.kind==='actions' ? v.record.id+'  actions'
        : p.kind==='links' ? v.record.id+'  linked records'
        : p.kind==='choice' ? [plan.target,plan.label.toLowerCase(),p.field.label.toLowerCase()].filter(Boolean).join('  ') : '',
      // Feedback raised inside a prompt stays visible: beside typed text, or in place of a drawer's hints.
      prompt:bar?.glyph && toast ? {...bar,alert:toast} : bar && toast ? null : bar,resolve:id=>c.record(id),
      toast:p?.kind==='confirm' ? {state:plan.tone==='danger'?'error':'blocked',bold:true,
        text:[plan.label.toLowerCase(),plan.target].filter(Boolean).join(' ')+'? '+plan.confirm+' [y/n]'} : toast});
  }
  return {press,frame,changed,fail:e=>say(e.message,'error')};
}
