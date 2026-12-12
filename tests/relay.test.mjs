import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createCore} from '../examples/relay/core.js';
import {createKernel} from '../examples/kernel.js';
import {createClient,connect,checkInput,cell,fieldText,fieldsOf,views,lintSnapshot} from '../dist/client.js';
import {relayServer} from '../examples/relay/serve.mjs';

// Deterministic time for every kernel: the clock only moves when a test moves it.
const T0=Date.UTC(2026,0,1);
function fixedCore(){
  const time={now:T0};
  const core=createCore({clock:()=>time.now});
  return Object.assign(core,{time});
}
const find=(snapshot,id)=>snapshot.records.find(r=>r.id===id);
const person=(snapshot,id)=>snapshot.participants.find(p=>p.id===id);
const shown=(record,label)=>fieldText(cell(record,label));
const codeOf=fn=>{ try { fn(); } catch(e) { return e.code; } assert.fail('expected a rejection'); };
const offer=(snapshot,target,id)=>(target===null?snapshot.actions:find(snapshot,target).actions).find(a=>a.id===id);

test('Relay seeds who is connected; the contract has no agent records and no agents lens',()=>{
  const s=fixedCore().snapshot();
  assert.equal(s.revision,1,'seeded participants are not a change');
  assert.deepEqual(s.participants,[
    {id:'Operator',kind:'human',state:'idle',you:true,chat:[]},
    {id:'atlas',kind:'agent',state:'blocked',on:'RUN-184',note:'Waiting on the mismatch',chat:[]},
    {id:'echo',kind:'agent',state:'working',on:'RUN-197',note:'Replaying the write log',chat:[]}]);
  assert.ok(s.records.every(r=>r.kind!=='agent' && r.id.startsWith('RUN-')),'every record is a run');
  assert.deepEqual(s.lenses.map(l=>l.id),['replay','release']);
  assert.deepEqual(views.map(v=>v.id),['inbox']);
  assert.deepEqual(s.columns,['title','status','age','owner','Service','Region']);
  assert.deepEqual(s.connect,{title:'Plug in an agent',text:'It joins by connecting under any name, and appears here when it does.',
    rows:[['MCP','node examples/relay/mcp.mjs <name>'],['API','/<name>/api']]});
  assert.deepEqual(s.actions.map(a=>[a.id,!!a.thread,!!a.presence]),[['replay.start',false,false],['say',true,false],['report',false,true]]);
  assert.deepEqual(lintSnapshot(s),[],'Relay composes cleanly');
});

test('presence is derived: a participant exists from its first call under a name',()=>{
  const core=fixedCore();
  const heard=[];
  core.subscribe(r=>heard.push(r));
  const first=core.snapshot('nova');
  assert.equal(first.revision,2);
  assert.deepEqual(heard,[2],'subscribers hear the arrival');
  assert.deepEqual(person(first,'nova'),{id:'nova',kind:'agent',state:'idle',you:true,chat:[]});
  assert.deepEqual(first.principal,{id:'nova',label:'nova',kind:'agent'});
  assert.equal(core.snapshot('nova').revision,2,'a second read is not an arrival');
  core.catalog('lumen');
  assert.equal(core.revision(),3,'the catalog is first contact too');
  core.invoke({id:'run.retry',target:'RUN-184',version:1},'sol');
  assert.equal(core.revision(),5,'arriving and acting are two revisions');
  assert.deepEqual(core.snapshot().participants.map(p=>p.id),['Operator','atlas','echo','nova','lumen','sol']);
  assert.equal(person(core.snapshot('nova'),'Operator').you,undefined);
});

test('report: any of the five states, on a record that exists; it changes no record',()=>{
  const core=fixedCore();
  const before=core.snapshot().records;
  const after=core.invoke({id:'report',target:null,input:{state:'error',on:'RUN-182',note:'Restore fails'}},'echo');
  assert.deepEqual(person(after,'echo'),{id:'echo',kind:'agent',state:'error',on:'RUN-182',note:'Restore fails',you:true,chat:[]});
  assert.equal(after.revision,2);
  assert.deepEqual(after.records.map(r=>[r.version,r.history.length]),before.map(r=>[r.version,r.history.length]));
  assert.equal(codeOf(()=>core.invoke({id:'report',target:null,input:{state:'waiting'}},'echo')),'invalid_input');
  assert.equal(codeOf(()=>core.invoke({id:'report',target:null,input:{state:'done',on:'RUN-000'}},'echo')),'invalid_input');
  // Reporting without a record or note clears them.
  assert.deepEqual(person(core.invoke({id:'report',target:null,input:{state:'done'}},'echo'),'echo'),
    {id:'echo',kind:'agent',state:'done',you:true,chat:[]});
  // A person reports the same way.
  assert.equal(person(core.invoke({id:'report',target:null,input:{state:'working',on:'RUN-191'}}),'Operator').state,'working');
});

test('ownership arbitrates: take, give and release are offered to everyone and are ordinary transitions',()=>{
  const core=fixedCore();
  const owning=(s,id)=>find(s,id).actions.filter(a=>a.owns).map(a=>[a.id,a.owns]);
  // Not the owner: take or give. Owned: release too. Closed: none.
  assert.deepEqual(owning(core.snapshot(),'RUN-184'),[['run.take','take'],['run.give','give'],['run.release','release']]);
  assert.deepEqual(owning(core.snapshot('atlas'),'RUN-184'),[['run.give','give'],['run.release','release']],'the owner is not offered take');
  assert.deepEqual(owning(core.snapshot(),'RUN-191'),[['run.take','take'],['run.give','give']],'nothing to release');
  assert.deepEqual(owning(core.snapshot(),'RUN-177'),[],'a closed run has no owner to change');
  // An agent may take a record that someone else owns.
  core.time.now=T0+60000;
  let s=core.invoke({id:'run.take',target:'RUN-182',version:1},'atlas');
  assert.deepEqual([find(s,'RUN-182').owner,find(s,'RUN-182').version],['atlas',2]);
  assert.deepEqual(find(s,'RUN-182').history[0],{at:T0+60000,by:'atlas',kind:'agent',text:'Took it',rev:2});
  // Give: a choice of everyone connected but the giver and the owner, including someone who just joined.
  core.snapshot('nova');
  const give=offer(core.snapshot(),'RUN-182','run.give');
  assert.deepEqual(give.input.map(f=>[f.name,f.type,f.options.map(o=>o.value)]),[['to','choice',['echo','nova']]]);
  assert.deepEqual(give.input[0].options[0],{value:'echo',label:'echo',hint:'Replaying the write log',state:'working'});
  assert.equal(codeOf(()=>core.invoke({id:'run.give',target:'RUN-182',version:2,input:{to:'atlas'}})),'invalid_input');
  s=core.invoke({id:'run.give',target:'RUN-182',version:2,input:{to:'nova'}});
  assert.deepEqual([find(s,'RUN-182').owner,find(s,'RUN-182').history[0].text],['nova','Gave it to nova']);
  s=core.invoke({id:'run.release',target:'RUN-182',version:3},'echo');
  assert.equal(find(s,'RUN-182').owner,undefined);
  assert.deepEqual(find(s,'RUN-182').tags,['Unowned']);
  assert.deepEqual(find(s,'RUN-182').history.slice(0,3).map(e=>[e.by,e.text]),[['echo','Released it'],['Operator','Gave it to nova'],['atlas','Took it']]);
  assert.equal(codeOf(()=>core.invoke({id:'run.release',target:'RUN-182',version:4})),'unavailable');
  // A pending action bound to the version before the handover is stale.
  assert.equal(codeOf(()=>core.invoke({id:'run.retry',target:'RUN-182',version:3})),'stale');
});

test('what an operation requires is its own rule: an agent never decides, whoever owns the record',()=>{
  const core=fixedCore();
  core.invoke({id:'run.take',target:'RUN-191',version:1},'atlas');
  const s=core.snapshot('atlas');
  assert.equal(find(s,'RUN-191').owner,'atlas');
  assert.deepEqual(find(s,'RUN-191').actions.map(a=>[a.id,a.unavailable??null]),[
    ['run.allow','Needs a person'],['run.decline','Needs a person'],['run.give',null],['run.release',null],['run.ask',null]]);
  assert.equal(codeOf(()=>core.invoke({id:'run.allow',target:'RUN-191',version:2,confirmed:true},'atlas')),'forbidden');
  assert.throws(()=>createClient(s).prepare('run.allow','RUN-191'),/^Error: Needs a person$/);
  assert.equal(createClient(s).search('authorize').some(e=>e.type==='action'),false,'withheld operations are not search results');
  // A person may decide on a record an agent owns.
  assert.equal(find(core.invoke({id:'run.allow',target:'RUN-191',version:2,confirmed:true}),'RUN-191').status,'running');
  // Everything else is open to agents, owned or not.
  assert.deepEqual(find(core.snapshot('echo'),'RUN-184').actions.map(a=>[a.id,a.unavailable??null]),
    [['run.retry',null],['run.take',null],['run.give',null],['run.release',null],['run.ask',null]]);
  assert.ok(core.snapshot().records.every(r=>r.actions.every(a=>!a.unavailable)),'the operator has nothing withheld');
});

test('say: chat is between two participants, optionally about a record; it changes no record',()=>{
  const core=fixedCore();
  const say=offer(core.snapshot('atlas'),null,'say');
  assert.deepEqual(say.input.map(f=>[f.name,f.type,f.required??true]),[['to','choice',true],['text','text',true],['about','text',false]]);
  assert.deepEqual(say.input[0].options.map(o=>o.value),['Operator','echo'],'the others, not yourself');
  const versions=()=>core.snapshot().records.map(r=>[r.version,r.history.length]);
  const before=versions();
  core.time.now=T0+60000;
  core.invoke({id:'say',target:null,input:{to:'Operator',text:'The index is one short.',about:'RUN-184'}},'atlas');
  core.time.now=T0+120000;
  core.invoke({id:'say',target:null,input:{to:'atlas',text:'Retry it.'}});
  core.invoke({id:'say',target:null,input:{to:'echo',text:'Keep going.'}});
  assert.deepEqual(versions(),before,'nothing said is a transition');
  assert.equal(core.revision(),4);
  // Each side reads the same conversation, oldest first, without `to`.
  const chat=[{at:T0+60000,by:'atlas',kind:'agent',text:'The index is one short.',rev:2,about:'RUN-184'},
    {at:T0+120000,by:'Operator',kind:'human',text:'Retry it.',rev:3}];
  assert.deepEqual(person(core.snapshot(),'atlas').chat,chat);
  assert.deepEqual(person(core.snapshot('atlas'),'Operator').chat,chat);
  assert.deepEqual(person(core.snapshot('atlas'),'echo').chat,[],'a third party hears nothing');
  assert.equal(person(core.snapshot('echo'),'Operator').chat[0].text,'Keep going.');
  // Text may be 4000 characters; about must name a record; to must be someone else connected.
  core.invoke({id:'say',target:null,input:{to:'echo',text:'x'.repeat(4000)}});
  const bad=input=>codeOf(()=>core.invoke({id:'say',target:null,input}));
  assert.equal(bad({to:'echo',text:'x'.repeat(4001)}),'invalid_input');
  assert.equal(bad({to:'echo',text:'Hi',about:'RUN-000'}),'invalid_input');
  assert.equal(bad({to:'Operator',text:'Hi'}),'invalid_input');
  assert.equal(bad({to:'ghost',text:'Hi'}),'invalid_input');
  assert.equal(bad({to:'echo',text:'   '}),'invalid_input');
});

test('createKernel: seeded participants, owned kinds, and nobody to talk to when alone',()=>{
  const runs=[{id:'T-1',title:'Ship it',version:1,history:[]}];
  const kernel=createKernel({clock:()=>T0,ontology:{},records:()=>runs,ops:{},kind:()=>'task',
    describe:r=>({...r,status:'idle'}),owned:[{on:'task',when:r=>r.title!=='Done'}]});
  let s=kernel.snapshot('mira');
  assert.deepEqual(s.participants.map(p=>[p.id,p.kind]),[['mira','agent']],'only Operator is assumed human');
  assert.deepEqual(s.actions.map(a=>a.id),['report'],'say needs someone else');
  assert.deepEqual(s.records[0].actions.map(a=>[a.id,a.owns]),[['task.take','take']]);
  kernel.snapshot('Operator');
  s=kernel.snapshot('mira');
  assert.deepEqual(s.actions.map(a=>a.id),['say','report']);
  runs[0].title='Done';
  assert.deepEqual(kernel.snapshot().records[0].actions,[],'`when` limits which records can have an owner');
  const seeded=createKernel({ontology:{},records:()=>[],ops:{},kind:()=>'x',describe:r=>r,
    participants:[{id:'Ada',kind:'human',state:'working',note:'Reviewing'}]});
  assert.deepEqual(seeded.snapshot('Ada').participants,[{id:'Ada',kind:'human',state:'working',note:'Reviewing',you:true,chat:[]}]);
  assert.equal(seeded.revision(),1);
});

test('seeded delivery schedules: stale snapshots, duplicate commands and two clients converge',()=>{
  // A reproducible transport simulation. Only accepted commands enter the log,
  // with the kernel time at which they were accepted.
  const typed=new Set();
  for (const seed of [1, 17, 1234, 65537]) {
    let state=seed;
    const pick=xs=>xs[(state=(Math.imul(1664525,state)+1013904223)>>>0)%xs.length];
    const api=fixedCore();
    const log=[], queue=[api.snapshot()];
    const clients=[createClient(queue[0]), createClient(queue[0])];
    const fill=(fields,step)=>Object.fromEntries((fields||[]).map(f=>[f.name,
      f.type==='choice'?pick(f.options).value : f.type==='number'?pick([f.min,f.value,f.max]) : 'note '+step]));
    for(let step=0;step<100;step++){
      api.time.now=T0+step*60000;
      const c=pick(clients);
      const before=c.read().revision;
      const packet=step%3===0?queue.at(-1):pick(queue);
      c.accept(packet);
      assert.equal(c.read().revision,Math.max(before,packet.revision));
      const action=pick(c.search().filter(x=>x.type==='action'));
      const plan=c.prepare(action.id,action.target,action.version);
      const command={id:plan.id,target:plan.target,version:plan.version,confirmed:true};
      if (plan.input?.length) command.input=checkInput(plan,fill(plan.input,step));
      const latest=queue.at(-1);
      const current=plan.target===null ? null : find(latest,plan.target);
      const live=(current ? current.actions : latest.actions).find(a=>a.id===command.id);
      let valid=!!live && (!current || current.version===command.version);
      try { if (valid) checkInput(live,command.input); } catch { valid=false; }
      if(!valid){
        assert.throws(()=>api.invoke(command));
      } else {
        queue.push(api.invoke(command));
        log.push([api.time.now,command]);
        if (command.input) typed.add(command.id);
        // A record command is bound to a version, so a duplicate is refused.
        if (command.target!==null) assert.equal(codeOf(()=>api.invoke(command)),'stale');
      }
      assert.equal(api.snapshot().revision,1+log.length);
    }
    assert.ok(log.length>5,'seed '+seed+' exercised the kernel');
    const replay=fixedCore();
    for(const [at,command] of log){ replay.time.now=at; replay.invoke(command); }
    assert.deepEqual(replay.snapshot(),api.snapshot(),'seed '+seed);
    for(const c of clients){
      c.accept(queue.at(-1));
      c.dispatch('search','');
      assert.equal(c.read().revision,api.snapshot().revision);
    }
    const settled=c=>({...c.read(),changes:null});
    assert.deepEqual(settled(clients[0]),settled(clients[1]));
  }
  assert.ok(typed.has('replay.start') && typed.has('run.give') && typed.has('run.ask'),'typed and workspace commands were replayed: '+[...typed]);
});

test('ask → inbox → answer restores the earlier status, attributed to each side',()=>{
  const core=fixedCore();
  const operator=createClient(core.snapshot()), echo=createClient(core.snapshot('echo'));
  assert.equal(operator.read().rows.some(r=>r.id==='RUN-197'),false);
  core.time.now=T0+5*60000;
  const ask=echo.prepare('run.ask','RUN-197');
  assert.deepEqual(ask.input,[{name:'note',label:'Question',type:'text',multiline:true}]);
  echo.accept(core.invoke({...ask,confirmed:false,input:checkInput(ask,{note:'  Replay past the gap?  '})},'echo'));
  const asked=echo.record('RUN-197');
  assert.deepEqual([asked.status,asked.signal,asked.since],['question','blocked',T0+5*60000]);
  assert.deepEqual(asked.lead,{headline:'Held for an answer to echo.',
    figure:{type:'request',title:'Question from echo',text:'Replay past the gap?',rows:[['Held from','running']]}});
  assert.deepEqual(asked.history[0],{at:T0+5*60000,by:'echo',kind:'agent',text:'Asked: Replay past the gap?',rev:2});
  assert.equal(echo.read().changes[0].mine,true);
  // The agent cannot answer: answering needs a person.
  assert.equal(asked.actions.find(a=>a.id==='run.answer').unavailable,'Needs a person');
  assert.equal(codeOf(()=>core.invoke({id:'run.answer',target:'RUN-197',version:2,input:{reply:'x'}},'echo')),'forbidden');

  operator.accept(core.snapshot());
  assert.ok(operator.read().rows.some(r=>r.id==='RUN-197'),'the question is in the operator inbox');
  assert.deepEqual(operator.read().changes,[{id:'RUN-197',type:'changed',title:'Replay the write log',signal:'blocked',
    by:'echo',kind:'agent',text:'Asked: Replay past the gap?',at:T0+5*60000,mine:false,own:false}]);
  core.time.now=T0+9*60000;
  operator.dispatch('inspect','RUN-197');
  const answer=operator.prepare('run.answer');
  operator.accept(core.invoke({...answer,confirmed:false,input:checkInput(answer,{reply:'Yes, to the checkpoint.'})}));
  const answered=operator.record('RUN-197');
  assert.deepEqual([answered.status,answered.since,answered.version],['running',T0+9*60000,3]);
  assert.deepEqual(answered.blocks[0],{type:'request',title:'Operator replied',text:'Yes, to the checkpoint.'});
  assert.deepEqual(answered.history.slice(0,2).map(e=>[e.by,e.kind,e.text]),
    [['Operator','human','Answered: Yes, to the checkpoint.'],['echo','agent','Asked: Replay past the gap?']]);
  // Answered work leaves the inbox, but the open explorer stays on it.
  assert.equal(operator.read().rows.some(r=>r.id==='RUN-197'),false);
  assert.deepEqual([operator.read().selected,operator.read().detached],['RUN-197',true]);
});

test('replay.start creates a run from typed workspace input',async()=>{
  const core=fixedCore();
  const sent=[];
  const conn=await connect({snapshot:()=>core.snapshot(),invoke:r=>{sent.push(r);return core.invoke(r);}},()=>{});
  const view=conn.client.read();
  assert.equal(view.say.id,'say');
  assert.equal('add' in view,false,'Inbox names no operation that adds to it');
  assert.deepEqual(conn.client.search('start replay').filter(e=>e.type==='action'),
    [{type:'action',id:'replay.start',label:'Start a replay',target:null}]);
  core.time.now=T0+60000;
  await conn.invoke({id:'replay.start',target:null},{input:{service:'Ledger · eu-west'}});
  assert.deepEqual(sent[0].input,{service:'Ledger · eu-west',hours:6});
  const created=conn.client.record('RUN-198');
  assert.deepEqual([created.status,created.signal,created.version,created.since,created.owner],['running','working',1,T0+60000,undefined]);
  assert.deepEqual(fieldsOf(created).map(f=>[f.label,fieldText(f,T0+60000)]),
    [['Status','running'],['Age','now'],['Service','Ledger'],['Region','eu-west'],['Window','6 hours']]);
  assert.deepEqual(created.history,[{at:T0+60000,by:'Operator',kind:'human',text:'Started a 6 hour replay of Ledger · eu-west',rev:2}]);
  assert.ok(core.snapshot().lenses.find(l=>l.id==='replay').ids.includes('RUN-198'));
  assert.deepEqual(conn.client.read().changes.map(c=>[c.id,c.type,c.mine,c.own]),[['RUN-198','added',true,true]]);
  assert.equal(conn.client.read().selected,'RUN-198','a record this client created is opened');
  conn.close();
});

test('every activity entry carries the revision it happened at',()=>{
  const core=fixedCore();
  const all=()=>core.snapshot().records.flatMap(r=>r.history);
  assert.ok(all().every(e=>e.rev===1),'fixture entries are rev 1');
  core.invoke({id:'run.retry',target:'RUN-184',version:1},'atlas');
  const plan=createClient(core.snapshot()).prepare('run.allow','RUN-191');
  const after=core.invoke({...plan,confirmed:true});
  assert.deepEqual(find(after,'RUN-184').history.map(e=>e.rev),[2,1]);
  assert.deepEqual(find(after,'RUN-191').history.map(e=>e.rev),[3,1]);
  codeOf(()=>core.invoke({...plan,confirmed:true}));
  assert.equal(Math.max(...all().map(e=>e.rev)),core.revision(),'a refused operation stamps nothing');
  assert.deepEqual(createClient(after).since(1).map(c=>[c.id,c.by,c.rev]),[['RUN-184','atlas',2],['RUN-191','Operator',3]]);
});

test('input validation rejects what the offered schema does not describe',()=>{
  const core=fixedCore();
  const start={id:'replay.start',target:null,confirmed:false};
  for (const [input,message] of [
    [{},/Service is required/],
    [{service:'Ledger · eu-west',hours:73},/out of range/],
    [{service:'Ledger · eu-west',hours:'12'},/out of range/],
    [{service:'Mars · north',hours:6},/not an offered choice/],
    [{service:'Ledger · eu-west',hours:6,principal:'atlas'},/Unknown input/]
  ]) assert.throws(()=>core.invoke({...start,input}),e=>e.code==='invalid_input' && message.test(e.message),JSON.stringify(input));
  const ask={id:'run.ask',target:'RUN-184',version:1};
  assert.equal(codeOf(()=>core.invoke({...ask,input:{note:'x'.repeat(4001)}},'atlas')),'invalid_input');
  assert.equal(codeOf(()=>core.invoke({...ask,input:{note:7}},'atlas')),'invalid_input');
  assert.equal(core.revision(),1,'nothing was applied; atlas was already connected');
  assert.equal(shown(find(core.invoke({...start,input:{service:'Ledger · eu-west'}}),'RUN-198'),'Window'),'6 hours');
});

test('errors carry a stable code',()=>{
  const core=fixedCore();
  core.snapshot('atlas');
  assert.equal(codeOf(()=>core.invoke({id:'run.retry',target:'RUN-000',version:1})),'not_found');
  assert.equal(codeOf(()=>core.invoke({id:'run.retry',target:'RUN-184',version:7})),'stale');
  assert.equal(codeOf(()=>core.invoke({id:'run.allow',target:'RUN-184',version:1})),'unavailable');
  assert.equal(codeOf(()=>core.invoke({id:'nope',target:null})),'unavailable');
  assert.equal(codeOf(()=>core.invoke({id:'run.decline',target:'RUN-191',version:1,confirmed:true},'atlas')),'forbidden');
  assert.equal(codeOf(()=>core.invoke({id:'run.decline',target:'RUN-191',version:1})),'unconfirmed');
  assert.equal(codeOf(()=>core.invoke({id:'run.give',target:'RUN-184',version:1})),'invalid_input');
  assert.equal(core.revision(),1);
});

test('catalog() describes exactly the operations each participant may invoke',()=>{
  const core=fixedCore();
  const ids=catalog=>catalog.map(op=>op.id).sort();
  const shared=['report','run.give','run.release','run.take','say'];
  assert.deepEqual(core.catalog('Operator'),core.catalog(),'Operator is the default');
  assert.deepEqual(ids(core.catalog()),['replay.start','run.allow','run.answer','run.ask','run.decline','run.pause','run.resume','run.retry',...shared].sort());
  assert.deepEqual(ids(core.catalog('atlas')),['replay.start','run.ask','run.pause','run.resume','run.retry',...shared].sort(),'no human-only operations');
  for (const op of core.catalog()) {
    assert.equal(typeof op.about,'string',op.id);
    for (const f of op.input) assert.equal('options' in f,false,'catalog omits live choices');
  }
  // Every invokable offer is catalogued for its participant with the same shape.
  for (const principal of ['Operator','atlas']) {
    const byId=new Map(core.catalog(principal).map(op=>[op.id,op]));
    const snap=core.snapshot(principal);
    for (const o of [...snap.actions,...snap.records.flatMap(r=>r.actions)]) {
      if (o.unavailable) { assert.equal(byId.has(o.id),false,o.id); continue; }
      assert.equal(byId.get(o.id).confirm,!!o.confirm,o.id);
      assert.deepEqual(byId.get(o.id).input.map(f=>[f.name,f.type]),(o.input||[]).map(f=>[f.name,f.type]),o.id);
    }
  }
});

test('host: /api/help, held reads, error bodies, and any /<name>/api is a participant',async()=>{
  const core=fixedCore();
  const server=relayServer(core);
  await new Promise((ok,fail)=>{server.once('error',fail);server.listen(0,'127.0.0.1',()=>{server.off('error',fail);ok();});});
  const base='http://127.0.0.1:'+server.address().port;
  const post=(path,body)=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  try {
    assert.deepEqual(await (await fetch(base+'/api/help')).json(),{operations:core.catalog()});
    assert.deepEqual(await (await fetch(base+'/atlas/api/help')).json(),{operations:core.catalog('atlas')});
    // A read at or after the current revision is held until the next change.
    let settled=false;
    const held=fetch(base+'/api?after=1').then(r=>r.json()).then(s=>{settled=true;return s;});
    await new Promise(r=>setTimeout(r,50));
    assert.equal(settled,false,'held while nothing changed');
    assert.equal((await post('/api',{id:'run.retry',target:'RUN-184',version:1})).status,200);
    assert.equal((await held).revision,2);
    // Any name joins: the arrival is a revision, and the others see it.
    const kite=await (await fetch(base+'/kite-2/api')).json();
    assert.deepEqual([kite.principal.id,kite.revision],['kite-2',3]);
    assert.ok(core.snapshot().participants.some(p=>p.id==='kite-2' && p.kind==='agent'));
    assert.equal((await post('/kite-2/api',{id:'report',target:null,input:{state:'working',on:'RUN-188'}})).status,200);
    assert.equal(person(core.snapshot(),'kite-2').state,'working');
    assert.equal((await fetch(base+'/a/b/api')).status,404);
    const error=async(path,body,status,code)=>{
      const r=await post(path,body);
      assert.equal(r.status,status,code);
      const data=await r.json();
      assert.deepEqual([data.code,typeof data.error],[code,'string']);
    };
    await error('/api',{id:'run.retry',target:'RUN-184',version:1},409,'stale');
    await error('/api',{id:'run.retry',target:'RUN-000',version:1},409,'not_found');
    await error('/api',{id:'replay.start',target:null,input:{}},400,'invalid_input');
    await error('/atlas/api',{id:'run.decline',target:'RUN-191',version:1,confirmed:true},403,'forbidden');
    await error('/api',{id:'run.decline',target:'RUN-191',version:1},409,'unconfirmed');
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test('a run is an id and fields: Status, Age, Owner, Service, Region and one measure; no subtitle or value',()=>{
  const s=fixedCore().snapshot();
  for (const r of s.records) assert.ok(!('subtitle' in r) && !('value' in r),r.id);
  assert.deepEqual(fieldsOf(find(s,'RUN-184')).map(f=>[f.key,f.type??'text']),
    [['status','status'],['age','time'],['owner','participant'],['Service','text'],['Region','text'],['Duration','text']]);
  assert.equal(find(s,'RUN-191').owner,undefined);
  assert.deepEqual(find(s,'RUN-191').tags,['Unowned'],'the filter finds unowned runs; it is not a lens');
  const measure=id=>fieldsOf(find(s,id)).slice(-1).map(f=>[f.label,fieldText(f)])[0];
  assert.deepEqual(['RUN-184','RUN-197','RUN-188','RUN-185','RUN-191','RUN-172'].map(measure),
    [['Duration','84 ms'],['Progress','68%'],['Window','24 hours'],['Size','6.4 GB'],['Shards','2'],['Spans','16']]);
  assert.equal(find(s,'RUN-184').blocks.find(b=>b.type==='trace').unit,'ms');
});
