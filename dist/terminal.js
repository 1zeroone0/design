// Pure terminal adapter. The host owns the palette, input loop and transport.
import { STATE_META } from './grammar.js';
import { composeRecord } from './client.js';

const segments = new Intl.Segmenter('en', {granularity:'grapheme'});
export const clean = s => String(s ?? '').replace(/[\x00-\x1f\x7f-\x9f]/g,' ');
const sgr = /\x1b\[[\d;]*m/g;
const wide = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe10-\ufe19\ufe30-\ufe6f\uff01-\uff60\uffe0-\uffe6\u{20000}-\u{3fffd}]|\p{Emoji_Presentation}|\uFE0F/u;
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
const pad = (s,w) => s+' '.repeat(Math.max(0,w-cells(s)));
function ink(mode) {
  return (text,attr='',signal)=>{
    const index=STATE_META[signal]?.ansi;
    const color=mode==='ansi' && index!=null ? (index===8?'90':String(30+index)) : '';
    const code=[attr,color].filter(Boolean).join(';');
    const s=clean(text);
    return mode!=='plain' && code ? '\x1b['+code+'m'+s+'\x1b[0m' : s;
  };
}

export function ledgerBar(ledger,width,mode='plain') {
  const paint=ink(mode);
  const buckets=ledger.filter(s=>s.state && s.count).slice(0,Math.max(0,width));
  if (!buckets.length) return '─'.repeat(Math.max(0,width));
  const gap=width>=2*buckets.length-1?' ':'';
  const budget=width-(buckets.length-1)*gap.length;
  const sizes=buckets.map(b=>Math.max(1,Math.floor(b.share*budget)));
  let used=sizes.reduce((a,b)=>a+b,0);
  for(let i=0;used<budget;i++,used++) sizes[i%sizes.length]++;
  while(used>budget) {
    for(let i=sizes.length-1;i>=0 && used>budget;i--) {
      if(sizes[i]>1) {sizes[i]--;used--;}
    }
  }
  return buckets.map(({state},i)=>paint(STATE_META[state].tuiBar.repeat(sizes[i]),'',state)).join(gap);
}

function details(record,w,paint) {
  const {identity:r, facts,gate,sections}=composeRecord(record);
  const put=(s,style)=>paint(clip(s,w),style);
  const lines=[put(record.id+' · '+r.signal+(r.status && r.status!==r.signal?' / '+r.status:''),'2'),
    put(r.title,'1'),put(r.subtitle,'2')];
  function pair([key,val]) {
    const right=clip(val,Math.floor(w*.62));
    const left=w-cells(right)-1;
    lines.push(paint(pad(clip(key,left),left),'2')+' '+right);
  }
  for(const fact of facts) pair(fact);
  for(const b of [gate.lead,...sections].filter(Boolean)) {
    lines.push('',put(b.title,'1'));
    if(b.text) {
      let line='';
      for(const word of clean(b.text).split(/\s+/)) {
        if(line && cells(line+' '+word)>w) {lines.push(put(line));line='';}
        line+=(line?' ':'')+word;
      }
      lines.push(put(line));
    }
    for(const entry of b.rows||[]) pair(entry);
  }
  return lines;
}

export function renderFrame(view,{width=118,height=32,mode='plain',detail=false,
  footer='',offset=0,help=false,choices=[],cursor=0}={}) {
  const paint=ink(mode);
  if (width<24 || height<8) return Array.from({length:Math.max(0,height)},(_,i)=>i?'':clip('resize · q quit',width)).join('\n');
  const {record,rows,ledger}=view;
  const split=!!record && width>=96 && !detail;
  const single=!!record && detail;
  const w=split?Math.floor((width-3)/2):width;
  const tabs=view.lenses.map((l,i)=>paint((i+1)+' '+l.label.toLowerCase(),l.id===view.lens?'1;4':'2')).join('  ');
  const context=[view.lens==='results'?': '+view.search:'',view.filter?'/ '+view.filter:'',view.metric,view.signal].filter(Boolean).join('  ');
  const header=context||cells(tabs)>width ? paint(clip(view.title.toLowerCase()+'  '+context,width),'1;4') : tabs;
  const rule=join=>paint(split?'─'.repeat(w+1)+join+'─'.repeat(width-w-2):'─'.repeat(width),'2');
  const counts=ledger.slice(1).map(b=>STATE_META[b.state].tuiStem+' '+b.count).join('  ');
  const metric=view.metrics.find(m=>m.id===view.metric) || view.metrics[0];
  const stat=metric?clean(metric.value+' '+metric.label.toLowerCase()):'';
  const summary=counts || 'no matches';
  const left=[ledgerBar(ledger,w,mode),paint(cells(summary)+cells(stat)+2<=w ?
    pad(summary,w-cells(stat))+stat : clip(summary,w),'2')];
  const body=height-4;
  const list=[];
  // Only measure graphemes for the visible window, not an entire result set.
  const at=record?rows.indexOf(record):0;
  const firstRow=Math.max(0,at-body);
  let active=0,last=rows[firstRow-1]?.signal;
  for (const r of rows.slice(firstRow,Math.max(0,at)+body)) {
    const s=r.signal;
    if(view.layout==='groups' && last!==s && body>=9) list.push(paint(s,'1'));
    last=s;
    const selected=r.id===record?.id;
    if(selected) active=list.length;
    const id=clip(r.id,Math.min(14,Math.floor(w/3)));
    const suffix=clean(view.layout==='table'?s+'  '+(r.value??''):r.value);
    const room=w-cells(id)-3;
    const trailing=room-cells(suffix)>12?suffix:'';
    const title=clip(r.title,room-cells(trailing)-(trailing?2:0));
    list.push(paint(STATE_META[s].tuiStem,s==='error'||s==='blocked'?'1':'',s)+' '+
      paint(id,selected?'7;1':'',selected && s!=='idle'?s:undefined)+' '+
      paint(pad(title,room-cells(trailing)),!selected && ['done','idle'].includes(s)?'2':'')+paint(trailing,selected?'1':'2'));
  }
  const start=Math.max(0,active-(body-3));
  left.push(...list.slice(start,start+body-2));
  const right=record && (split||single) ? details(record,split?width-w-3:width,paint) : [];
  const from=Math.max(0,Math.min(offset,right.length-body));
  const actions=(record?.actions||[]).slice(0,2).map((a,i)=>'['+(i?'s':'a')+'] '+a.label.toLowerCase()).join('  ');
  const hints=width>=54?'/ filter  : search  ? keys':'? keys';
  const primary=clip(actions || '↵ inspect',width-cells(hints)-2);
  const lines=[header,rule('┬')];
  const keys=['keys','1–9  lenses    g  groups/table','j/k  select    enter  inspect','/  filter      :  global search',
    'f  signal      m  metric','a/s  actions   x  all actions','↑/↓  scroll detail','esc  back      q  quit'];
  for(let i=0;i<body;i++){
    if(help) lines.push(paint(clip(keys[i],width),i?'':'1'));
    else if(split) lines.push(pad(left[i]||'',w)+' '+paint('│','2')+' '+(right[i+from]||''));
    else lines.push(single?right[i+from]||'':left[i]||'');
  }
  if (choices.length) {
    const n=Math.min(body-1,8,choices.length);
    const first=Math.max(0,Math.min(cursor-n+1,choices.length-n));
    lines.splice(lines.length-n-1,n+1,paint('─'.repeat(width),'2'),
      ...choices.slice(first,first+n).map((label,i)=>paint(clip(
        (first+i===cursor?'› ':'  ')+label,width),first+i===cursor?'1;4':'2')));
  }
  lines.push(rule(choices.length?'─':'┴'),footer || help ? paint(clip(footer || '? close',width),'1')
    : pad(primary,width-cells(hints))+paint(hints,'2'));
  return lines.join('\n');
}
