// The terminal ladder for any application API: `top` (interactive), `up` (inline
// overview), `ls` (plain or JSON), and the same operations a button or an agent
// tool invokes. `open(live)` returns the API, with a change stream when live.
import { createClient, lintSnapshot } from './client.js';
import { clean, ledgerBar } from './terminal.js';
import { runTerminal } from './terminal-host.js';
import { STATE_META } from './grammar.js';

export async function runCli(open,{argv=process.argv.slice(2),input=process.stdin,output=process.stdout,env=process.env,blocks={}}={}) {
  const [cmd='top',...args]=argv;
  const mode=!output.isTTY?'plain':env.NO_COLOR?'mono':'ansi';
  const flag=name=>{const i=args.indexOf('--'+name);return i<0?undefined:args[i+1];};
  const print=data=>output.write(JSON.stringify(data)+'\n');
  if(cmd==='top' && input.isTTY && output.isTTY) return runTerminal(open(true),{input,output,env,blocks});
  const api=open(false);
  if(cmd==='invoke') return print(await api.invoke(JSON.parse(args[0])));
  if(cmd==='ops') return print((await api.help()).operations);
  if(cmd==='wait') return print({revision:(await api.after(Number(args[0]))).revision});
  const snapshot=await api.snapshot();
  const client=createClient(snapshot);
  // `do <operation> [record] [--field value]… [--yes]` binds the offered action
  // to the version just read and coerces input to the declared types.
  if(cmd==='do') {
    const words=args.slice(0,args.findIndex(a=>a.startsWith('--'))>>>0);
    const [id,target=null]=words;
    const plan=client.prepare(id,target);
    const given=Object.fromEntries((plan.input || []).filter(f=>flag(f.name)!==undefined)
      .map(f=>[f.name,f.type==='number'?Number(flag(f.name)):flag(f.name)]));
    const after=await api.invoke({id,target,version:plan.version,confirmed:args.includes('--yes'),input:plan.input?.length?given:undefined});
    return print(target===null?{revision:after.revision}:after.records.find(r=>r.id===target));
  }
  if(cmd==='search') return print(client.search(args.join(' ')));
  // `lint` checks how the records are composed: one line to read, one figure,
  // nothing repeated. It prints what to change and fails when there is anything.
  if(cmd==='lint') {
    const found=lintSnapshot(snapshot);
    for(const f of found) output.write([clean(f.id),f.rule,clean(f.fix)].join('  ')+'\n');
    if(found.length) throw Object.assign(Error(found.length+' composition '+(found.length>1?'findings':'finding')),{code:'lint'});
    return output.write('composition ok, '+snapshot.records.length+' records\n');
  }
  if(cmd==='snapshot') return print(snapshot);
  if(!['top','ls','up'].includes(cmd)) throw Error('use top | up | ls | search | snapshot | lint | ops | do | invoke | wait');
  for(const opt of ['lens','search','filter','signal']) if(flag(opt)!==undefined) client.dispatch(opt,flag(opt));
  const v=client.read();
  if(args.includes('--json')) return print(v.rows);
  if(cmd==='up') output.write(ledgerBar(v.ledger,output.columns||54,mode)+'\n');
  for(const r of v.rows) output.write([STATE_META[r.signal].tuiStem,clean(r.id),r.signal,clean(r.title)].join(' ')+'\n');
}
// Run as a program: print the failure, exit with a code a script can branch on.
export function main(open,options) {
  return runCli(open,options).then(()=>process.exit(),e=>{
    console.error(clean(e.message));
    process.exit(e.code==='forbidden'?3:e.code==='stale'?4:1);
  });
}
