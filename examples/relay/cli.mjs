import { emitKeypressEvents } from 'node:readline';
import { remote } from './http.js';
import { createClient, connect } from '../../dist/client.js';
import { renderFrame, clean, ledgerBar } from '../../dist/terminal.js';
import { STATE_META } from '../../dist/grammar.js';
const api=remote('http://127.0.0.1:'+(process.env.PORT || 4173),false);
const {stdin:input,stdout:out}=process;
const [cmd='top',...args]=process.argv.slice(2);
const mode=!out.isTTY?'plain':process.env.NO_COLOR?'mono':'ansi';

async function top() {
  let detail=false, help=false, prompt='', text='', plan, offset=0, message='', busy=false;
  let session, cursor=0, choices=[];
  function draw(){
    if (!session) return;
    const view=session.client.read();
    if (!view.record) detail=false;
    if (prompt===':') {
      choices=[{type:'search', label:'search all records'},...session.client.search(text).filter(x=>x.type!=='local')];
    } else if (prompt==='action') {
      choices=(view.record?.actions||[]).filter(a=>a.label.toLowerCase().includes(text.toLowerCase()))
        .map(a=>session.client.prepare(a.id));
    } else choices=[];
    cursor=Math.max(0,Math.min(cursor,choices.length-1));
    const footer=plan?'┃ '+plan.target+' [y/n] '+plan.confirm:
      prompt?prompt+' '+text+'▏':message;
    const frame=renderFrame(view,{width:out.columns,height:out.rows,mode,detail,offset,footer,help,cursor,
      choices:choices.map(x=>[x.label,x.target||x.id].filter(Boolean).join(' · '))});
    out.write('\x1b[H'+frame.split('\n').map(line=>'\x1b[2K'+line).join('\r\n'));
  }
  // Never move an operator's action cursor underneath a live refresh.
  session=await connect(api,()=>{
    if(prompt===':' || prompt==='action') {prompt='';message='records changed · search again';}
    draw();
  },e=>{message=e.message;draw();});
  const c=session.client;
  c.dispatch('next');
  const sync=setInterval(()=>session.refresh().catch(e=>{message=e.message;draw();}),1500);
  function finish(){
    clearInterval(sync);session.close();input.setRawMode(false);input.pause();
    out.write('\x1b[?25h\x1b[?1049l');process.exit();
  }
  async function send(a,confirmed=false) {
    if (a.confirm && !confirmed) {plan=a;return;}
    busy=true;
    try {await session.invoke(a,confirmed);message=a.label+' · '+a.target;}
    catch(e){message=e.message;}
    finally {busy=false;draw();}
  }
  function pick(item) {
    const q=text;
    const operation=prompt==='action';
    prompt='';cursor=0;offset=0;detail=false;
    if (operation) {
      if (item) send(item);
      else message='no matching action';
    } else if (item?.type==='lens') c.dispatch('lens',item.id);
    else {
      c.dispatch('search',q);
      if (item?.type==='record' || item?.type==='action') {
        c.dispatch('inspect',item.target||item.id);
        detail=out.columns<96;
        if (item.type==='action') send(c.prepare(item.id,item.target,item.version));
      }
    }
  }
  function key(s,k){
    if (k.ctrl && k.name==='c') return finish();
    if (busy) return;
    const v=c.read();
    message='';
    if (plan) {
      const current=plan;plan=null;
      if(s==='y') send(current,true);
      else message='cancelled';
    } else if (prompt) {
      if (k.name==='escape') prompt='';
      else if (k.name==='up'||k.name==='down') cursor+=k.name==='up'?-1:1;
      else if (k.name==='return') {
        if (prompt==='/') {c.dispatch('filter',text);prompt='';detail=false;offset=0;}
        else pick(choices[cursor]);
      } else if (k.name==='backspace') text=Array.from(text).slice(0,-1).join('');
      else if(!k.ctrl && !k.meta && s && !s.includes('\x1b')) text+=s;
    } else if(s==='q') return finish();
    else if (s==='?'||help) help=!help;
    else if(s===':'||s==='/'){cursor=0;prompt=s;text=s===':'?v.search:v.filter;}
    else if(k.name==='escape') {
      if(detail) detail=false;
      else if(v.record) c.dispatch('close');
      else if(v.filter||v.signal||v.metric) c.dispatch('clear');
      else c.dispatch('lens','inbox');
      offset=0;
    } else if (s==='j'||s==='k'){c.dispatch(s==='j'?'next':'previous');offset=0;}
    else if (k.name==='return'){if(!v.record)c.dispatch('next');detail=!detail;offset=0;}
    else if (k.name==='up'||k.name==='down') offset=Math.max(0,offset+(k.name==='up'?-1:1));
    else if (s==='g') c.dispatch(v.layout==='groups'?'table':'groups');
    else if (s==='f'||s==='m') {
      const ids=s==='f'?v.ledger.slice(1).map(x=>x.state):v.metrics.map(x=>x.id);
      c.dispatch(s==='f'?'signal':'metric',ids[ids.indexOf(s==='f'?v.signal:v.metric)+1]||null);
    } else if (/^[1-9]$/.test(s) && v.lenses[Number(s)-1]) {
      c.dispatch('lens',v.lenses[Number(s)-1].id);detail=false;offset=0;
    } else if(s==='a'||s==='s'){
      const a=v.record?.actions?.[s==='a'?0:1];
      if(a) send(c.prepare(a.id));
    } else if(s==='x' && v.record) {cursor=0;prompt='action';text='';}
    draw();
  }
  out.write('\x1b[?1049h\x1b[?25l');
  input.setRawMode(true);emitKeypressEvents(input);
  input.on('keypress',key);out.on('resize',draw);
  process.on('SIGTERM',finish);process.on('SIGINT',finish);
  draw();
}

async function main(){
  if(cmd==='top' && input.isTTY && out.isTTY) return top();
  if(cmd==='invoke') return console.log(JSON.stringify(await api.invoke(JSON.parse(args[0]))));
  const snapshot=await api.snapshot();
  const client=createClient(snapshot);
  if(cmd==='search') return console.log(JSON.stringify(client.search(args.join(' '))));
  if(cmd==='snapshot') return console.log(JSON.stringify(snapshot));
  if(!['top','ls','up'].includes(cmd)) throw Error('use top | up | ls | search | snapshot | invoke');
  for(const opt of ['lens','search','filter','signal']){
    const i=args.indexOf('--'+opt);
    if(i>=0) client.dispatch(opt,args[i+1]);
  }
  const v=client.read();
  if(args.includes('--json')) return console.log(JSON.stringify(v.rows));
  if(cmd==='up') console.log(ledgerBar(v.ledger,out.columns||54,mode));
  for(const r of v.rows) console.log(STATE_META[r.signal].tuiStem,clean(r.id),r.signal,clean(r.title));
}
main().catch(e=>{console.error(clean(e.message));process.exitCode=1;});
