// The terminal adapter: frame rendering, and createTerminal replayed key by key
// against Relay (and small inline snapshots for features Relay does not use)
// with a fixed clock and an in-process API. No TTY, no timers, no network.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createCore as relayCore} from '../examples/relay/core.js';
import {createClient,connect,cell,fieldText,fieldsOf} from '../dist/client.js';
import {cells,clip,wrap,renderFrame,ledgerBar,createTerminal} from '../dist/terminal.js';
import {computeLedgerSegments,STATE_META} from '../dist/grammar.js';

const T0=Date.UTC(2026,0,1);
const settle=()=>new Promise(r=>setImmediate(r));

// One Relay kernel, one terminal bound to `principal`, and `act` for anyone else.
async function boot({principal='Operator',mode='plain',blocks={}}={}) {
  const time={now:T0};
  const core=relayCore({clock:()=>time.now});
  let ui;
  const api={snapshot:()=>core.snapshot(principal),invoke:r=>core.invoke(r,principal),subscribe:fn=>core.subscribe(fn)};
  const session=await connect(api,v=>ui?.changed(v),e=>ui?.fail(e));
  ui=createTerminal(session,{mode,blocks});
  return {ui,session,core,time,
    view:()=>session.client.read(),
    frame:(width=118,height=32)=>ui.frame({width,height,now:time.now}),
    async press(...keys) {
      let result;
      for (const k of keys) {
        result=ui.press(k);
        if (result && result!=='quit') await result;
        await settle();
      }
      return result;
    },
    // Another participant acts directly on the kernel; the stream delivers it.
    async act(by,id,target,input,confirmed=true) {
      const r=target===null?null:core.snapshot(by).records.find(x=>x.id===target);
      core.invoke({id,target,version:r?.version,confirmed,input},by);
      await settle(); await settle();
    }};
}
const selectRecord=async(t,id)=>{
  for (let i=0;i<40 && t.view().record?.id!==id;i++) await t.press('j');
  assert.equal(t.view().record?.id,id);
};
const type=(t,text)=>t.press(...Array.from(text));
const highlighted=frame=>frame.split('\n').find(l=>l.startsWith('› ') && !l.includes('│'));
// A drawer row: cursor, then a capitalised action label.
const drawerRow=l=>/^[› ] [A-Z]/.test(l);
// A field as the terminal prints it.
const shown=(record,key,now)=>fieldText(cell(record,key),now);

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

test('terminal frames keep cell budget and selection across width, height and color modes',()=>{
  const c=createClient(relayCore({clock:()=>T0}).snapshot());
  c.dispatch('lens','replay');
  const v=c.dispatch('inspect','RUN-184');
  for(const mode of ['plain','mono','ansi']){
    for(const width of [20,40,54,80,95,96,118,160]){
      for(const height of [6,12,30]){
        const frame=renderFrame(v,{mode,width,height,now:T0});
        const lines=frame.split('\n');
        assert.equal(lines.length,height);
        for(const line of lines) assert.ok(cells(line)<=width,line);
        if(mode==='plain') assert.ok(!frame.includes('\x1b'));
        if(mode==='mono') assert.ok(!/\x1b\[[\d;]*(3\d|9\d)m/.test(frame));
        if(mode==='ansi') assert.ok(!/\x1b\[[\d;]*(?:38|48|4\d|10\d)[;m]/.test(frame));
        if(width>=96 && height>=12) assert.ok(frame.includes('Verify index replay'));
        if(mode==='ansi' && width>=40 && height>=12) assert.ok(frame.includes('\x1b[7;1;31mRUN-184\x1b[0m'));
      }
    }
  }
  assert.match(renderFrame(v,{width:54,detail:true,now:T0}),/12,479/);
  assert.match(renderFrame(v,{choices:['alpha','beta'],cursor:1,now:T0}),/› beta/);
});

test('width and escape discipline for untrusted labels and skewed ledgers',()=>{
  assert.equal(cells('日本é👨‍👩‍👧‍👧'),7);
  assert.equal(clip('日本語',4),'日…');
  assert.ok(!clip('x\x1b[31m\ny',40).includes('\x1b'));
  const ledger=computeLedgerSegments({error:1,blocked:1,working:1,done:999999,idle:20});
  for(let w=0;w<=160;w++) assert.equal(cells(ledgerBar(ledger,w)),w);
  assert.deepEqual(wrap('one two three',8),['one two','three']);
  for (const line of wrap('a '+'x'.repeat(30)+' b',10)) assert.ok(cells(line)<=10,line);
});

test('renderFrame: typed choices, drawer heading, prompt and toast stay inside the frame',()=>{
  const c=createClient(relayCore({clock:()=>T0}).snapshot());
  const v=c.dispatch('inspect','RUN-184');
  const choices=['plain',{label:'echo',hint:'Replaying the write log',state:'working'},{label:'Authorize',hint:'needs a person',off:true}];
  const frame=renderFrame(v,{width:80,height:16,choices,cursor:1,drawer:'RUN-184  give  to',toast:{text:'done',state:'done'},now:T0});
  const lines=frame.split('\n');
  assert.equal(lines.length,16);
  assert.ok(lines.includes('RUN-184  give  to'));
  assert.match(highlighted(frame),/^› ╵ echo +Replaying the write log$/);
  assert.match(frame,/^  Authorize +needs a person$/m);
  const typing=renderFrame(v,{width:80,height:16,prompt:{glyph:'›',label:'reply',text:'yes',hint:'↵ answer   esc cancel'},now:T0});
  assert.match(typing.split('\n').at(-1),/^› reply yes /);
  const toast=renderFrame(v,{width:80,height:16,toast:{text:'RUN-184  changed, review it again',state:'blocked',bold:true},now:T0});
  assert.match(toast.split('\n').at(-1),/^┃ RUN-184  changed, review it again +\? keys$/);
  assert.equal(renderFrame(v,{width:23,height:8,now:T0}).split('\n')[0],'resize  q quit');
});

// ---------------------------------------------------------------------------
// Replay: the interaction state machine
// ---------------------------------------------------------------------------

const scripts=[
  [],
  ['j','j','enter','down','down','up'],
  ['a'],['a','3'],['a','3','enter'],
  ['j','j','a','enter'],
  ['n'],['n','2'],
  ['?'],['/','l','e','d','enter'],['/','z','z','z'],
  [':','r','e','p','l','a','y'],[':','r','e','p','l','a','y','down','down','enter'],
  [':','a','t','l','a','s'],
  ['2','j','g'],['2','g','1'],
  ['3','g','j','j'],['f','f','m'],['j','j','m'],['escape','escape','escape']
];

async function replay(keys,{mode='plain',width=118,heights=[32]}={}) {
  const t=await boot({mode});
  const frames=[heights.map(h=>t.frame(width,h))];
  for (const k of keys) {
    await t.press(k);
    frames.push(heights.map(h=>t.frame(width,h)));
  }
  return frames;
}

test('the same key script yields identical frames twice',async()=>{
  for (const keys of scripts) {
    for (const width of [54,118]) {
      const a=await replay(keys,{width,mode:'ansi'}), b=await replay(keys,{width,mode:'ansi'});
      assert.deepEqual(a,b,keys.join(' '));
    }
  }
});

test('every frame of every script fits the cell budget in every mode at 24–160 cells',async()=>{
  const heights=[8,12,24,40];
  for (const keys of scripts) {
    for (const mode of ['plain','mono','ansi']) {
      for (const width of [24,40,54,80,96,118,160]) {
        const frames=await replay(keys,{mode,width,heights});
        frames.forEach((set,step)=>set.forEach((frame,i)=>{
          const where=[mode,width+'x'+heights[i],JSON.stringify(keys.slice(0,step))].join(' ');
          const lines=frame.split('\n');
          assert.equal(lines.length,heights[i],where);
          for (const line of lines) assert.ok(cells(line)<=width,where+'\n'+line);
          if (mode==='plain') assert.ok(!frame.includes('\x1b'),where);
          if (mode==='mono') assert.ok(!/\x1b\[[\d;]*(3\d|9\d)m/.test(frame),where);
          if (mode==='ansi') assert.ok(!/\x1b\[[\d;]*(?:38|48|4\d|10\d)[;m]/.test(frame),where);
        }));
      }
    }
  }
});

test('action flow: core key → choice → number → send, attributed to the operator',async()=>{
  const t=await boot();
  await t.press('n');
  let frame=t.frame(80,24);
  assert.ok(frame.includes('start a replay  service'),frame);
  assert.match(highlighted(frame),/^› Ledger · eu-west/);
  await t.press('3');
  frame=t.frame(80,24);
  assert.match(frame.split('\n').at(-1),/^› window in hours 6 /);
  // Out of range is refused locally and nothing is sent.
  await t.press('backspace');
  await type(t,'150');
  await t.press('enter');
  assert.match(t.frame(80,24).split('\n').at(-1),/^› window in hours 150 /,'still asking');
  assert.equal(t.core.revision(),1);
  await t.press('backspace','backspace','backspace');
  await type(t,'12');
  await t.press('enter');
  assert.equal(t.core.revision(),2);
  const r=t.session.client.record('RUN-198');
  assert.equal(t.view().record.id,'RUN-198','a newly created run is opened');
  assert.equal(shown(r,'Window'),'12 hours');
  assert.deepEqual(r.history[0],{at:T0,by:'Operator',kind:'human',text:'Started a 12 hour replay of Storage · us-west',rev:2});
  assert.match(t.frame(80,24).split('\n').at(-1),/^• start a replay /);
});

test('action flow: text input is required, then sent as typed',async()=>{
  const t=await boot();
  assert.equal(t.view().record.id,'RUN-184');
  await t.press('a');
  const frame=t.frame(80,24);
  assert.deepEqual(frame.split('\n').filter(drawerRow).map(l=>l.slice(2).split(/\s{2,}/)[0]),
    ['Retry replay','Take','Give…','Release','Ask for a decision…']);
  await t.press('5');
  assert.match(t.frame(80,24).split('\n').at(-1),/^› question +↵ ask for a decision   esc cancel$/);
  await t.press('enter');
  assert.match(t.frame(80,24).split('\n').at(-1),/^› question /,'an empty required field is not sent');
  assert.equal(t.core.revision(),1);
  await type(t,'Replay past the gap?');
  await t.press('enter');
  const r=t.session.client.record('RUN-184');
  assert.equal(r.status,'question');
  assert.equal(r.history[0].text,'Asked: Replay past the gap?');
});

test('action flow: confirmation sends on y and cancels on anything else',async()=>{
  const t=await boot();
  await selectRecord(t,'RUN-191');
  await t.press('a','enter');
  const foot=t.frame(118,24).split('\n').at(-1);
  assert.match(foot,/^┃ authorize RUN-191\? The run starts now and cannot be recalled\. \[y\/n\]/);
  await t.press('n');
  assert.match(t.frame(118,24).split('\n').at(-1),/^◦ cancelled/);
  assert.equal(t.core.revision(),1);
  assert.equal(t.session.client.record('RUN-191').status,'decision');

  // A danger action confirms in the error tone.
  await t.press('a','down','enter');
  assert.match(t.frame(118,24).split('\n').at(-1),/^┆ decline RUN-191\? .*\[y\/n\]/);
  await t.press('escape');
  assert.equal(t.core.revision(),1);

  await t.press('a','enter','y');
  assert.equal(t.core.revision(),2);
  assert.equal(t.session.client.record('RUN-191').status,'running');
  assert.match(t.frame(118,24).split('\n').at(-1),/^• RUN-191  authorize /);
});

test('withheld actions are listed with their reason but cannot be run',async()=>{
  const t=await boot({principal:'atlas'});
  await selectRecord(t,'RUN-191');
  // The explorer names withheld actions with the reason, possibly wrapped.
  assert.match(t.frame(118,32).replace(/\n *│ /g,' '),/needs a person: [^\n]*authorize, decline/);
  await t.press('a');
  const rows=t.frame(118,32).split('\n');
  const at=rows.findIndex(l=>l.slice(2).startsWith('Authorize'));
  assert.ok(at>0,'lists Authorize');
  assert.match(rows[at],/needs a person$/);
  const index=rows.filter(drawerRow).findIndex(l=>l.slice(2).startsWith('Authorize'));
  // Picking it by number or by cursor starts nothing and sends nothing.
  await t.press(String(index+1));
  assert.ok(t.frame(118,32).includes('RUN-191  actions'),'the drawer stays open');
  assert.match(t.frame(118,32).split('\n').at(-1),/^◦ needs a person/);
  await t.press('enter');
  assert.ok(t.frame(118,32).includes('RUN-191  actions'),'the drawer stays open');
  assert.ok(!/\[y\/n\]/.test(t.frame(118,32)));
  assert.equal(t.core.revision(),1);
});

test('a pending confirmation or input drawer is withdrawn when another participant changes the record',async()=>{
  const t=await boot();
  await selectRecord(t,'RUN-191');
  await t.press('a','enter');
  assert.match(t.frame(118,24).split('\n').at(-1),/^┃ authorize RUN-191\? The run starts now and cannot be recalled\. \[y\/n\]/);
  t.time.now=T0+60000;
  await t.act('atlas','run.take','RUN-191');
  assert.match(t.frame(118,24).split('\n').at(-1),/^┃ RUN-191  changed, review it again/);
  // The old confirmation cannot be completed: `y` is now an ordinary key.
  await t.press('y');
  assert.equal(t.core.revision(),2);
  assert.equal(t.session.client.record('RUN-191').status,'decision');
  // Attribution follows the record into the explorer.
  assert.match(t.frame(118,24),/Took it, by ◇ atlas/);

  // Mid-input too: a choice drawer for a record that changes is closed.
  const r=await boot();
  await r.press('a','3');
  assert.ok(r.frame(118,24).includes('RUN-184  give  to'));
  await r.act('atlas','run.retry','RUN-184');
  const frame=r.frame(118,24);
  assert.ok(!frame.includes('RUN-184  give  to'));
  assert.match(frame.split('\n').at(-1),/RUN-184  changed, review it again/);
  await r.press('enter');
  assert.equal(r.core.revision(),2,'nothing was sent');
});

test('the drawer highlight follows its item across a refresh that reorders results',async()=>{
  const t=await boot();
  await t.press(':');
  await type(t,'sessions');
  const rows=()=>t.frame(118,24).split('\n').filter(l=>/^[› ] \S/.test(l) && !l.includes('│')).map(l=>l.slice(2).trim().split(/\s{2,}/));
  assert.deepEqual(rows(),[['search all records','↵'],['┆ Restore session checkpoint','RUN-182'],['┃ Expand the replay window','RUN-188']],'records keep their stem');
  await t.press('down','down');
  assert.match(highlighted(t.frame(118,24)),/Expand the replay window +RUN-188$/);
  // Echo retries RUN-182: it turns working and drops below RUN-188.
  await t.act('echo','run.retry','RUN-182');
  assert.deepEqual(rows().slice(1).map(r=>r[1]),['RUN-188','RUN-182'],'the results were reordered');
  assert.match(highlighted(t.frame(118,24)),/Expand the replay window +RUN-188$/);
  await t.press('enter');
  assert.equal(t.view().lens,'results');
  assert.equal(t.view().record.id,'RUN-188');
  // The highlight also survives a refresh in the actions drawer.
  await t.press('a','down');
  assert.match(highlighted(t.frame(118,24)),/^› Decline/);
  await t.act('echo','run.pause','RUN-182');
  assert.match(highlighted(t.frame(118,24)),/^› Decline/);
});

test(': search lists other participants as message <id> and picking one opens the message prompt',async()=>{
  const t=await boot();
  await t.press(':');
  await type(t,'echo');
  const frame=t.frame(118,24);
  const rows=frame.split('\n').filter(l=>/^[› ] \S/.test(l) && !l.includes('│'));
  const echoRow=rows.find(l=>l.includes('message echo'));
  assert.ok(echoRow,rows.join('\n'));
  assert.match(echoRow,/^  ╵ message echo +Replaying the write log$/);
  assert.ok(!rows.some(l=>l.includes('message Operator')),'never lists yourself');
  await t.press('down','enter');
  assert.match(t.frame(118,24).split('\n').at(-1),/^› message +↵ message   esc cancel$/);
  await type(t,'Status check');
  await t.press('enter');
  const chat=t.core.snapshot().participants.find(p=>p.id==='echo').chat;
  assert.deepEqual(chat.map(({by,text,about})=>({by,text,about})),[{by:'Operator',text:'Status check',about:'RUN-184'}]);
});

test('live filter narrows as you type; esc restores the previous filter',async()=>{
  const t=await boot();
  await t.press('/');
  await type(t,'ledger');
  assert.equal(t.view().filter,'ledger');
  assert.deepEqual(t.view().rows.map(r=>r.id),['RUN-184','RUN-191']);
  await t.press('enter');
  assert.match(t.frame(118,24).split('\n')[0],/\/ ledger$/);
  await t.press('/');
  await type(t,' zzz');
  assert.equal(t.view().rows.length,0);
  assert.match(t.frame(118,24),/no matches/);
  await t.press('escape');
  assert.equal(t.view().filter,'ledger');
  assert.equal(t.view().rows.length,2);
  await t.press('/','backspace','backspace');
  assert.equal(t.view().filter,'ledg');
});

test('a record moved out of the lens by another participant stays in the detail pane',async()=>{
  const t=await boot();
  assert.equal(t.view().record.id,'RUN-184');
  t.time.now=T0+120000;
  await t.act('atlas','run.retry','RUN-184');
  const v=t.view();
  assert.equal(v.rows.some(r=>r.id==='RUN-184'),false);
  assert.equal(v.record.id,'RUN-184');
  assert.equal(v.detached,true);
  const frame=t.frame(118,24);
  assert.match(frame,/│ ╵ RUN-184 +Verify index replay *$/m,'the head is the stem, the id and the title');
  // Who moved it is said once, under the headline; the explorer does not narrate where it went.
  assert.match(frame,/│ Retry replay, by ◇ atlas *$/m);
  assert.ok(!/no longer in|not in inbox/.test(frame));
  assert.match(frame.split('\n').at(-1),/^╵ RUN-184  Retry replay, by ◇ atlas/);
  // Stepping returns to the lens.
  await t.press('j');
  assert.equal(t.view().record.id,'RUN-182');
});

test('help fits the cell budget, wraps the five-state legend in canonical order, and dismisses on any key',async()=>{
  const t=await boot();
  await t.press('?');
  const order=Object.keys(STATE_META);
  assert.deepEqual(order,['error','blocked','working','done','idle']);
  const wide=t.frame(118,24);
  for (const k of ['1–9','j k','/',':','m','g','esc']) assert.ok(wide.includes(k),k);
  for (const width of [24,30,40,54,80,118]) {
    const lines=t.frame(width,24).split('\n');
    assert.equal(lines.length,24);
    for (const line of lines) assert.ok(cells(line)<=width,width+': '+line);
    // Every state appears once, in order, however many lines the legend takes.
    const legend=lines.filter(l=>order.some(s=>new RegExp(STATE_META[s].tuiStem.replace(/\W/g,'\\$&')+' '+s+'\\b').test(l)));
    const seen=legend.join('   ').trim().split(/ {3}/).map(x=>x.split(' ')[1]);
    assert.deepEqual(seen,order,width+'\n'+legend.join('\n'));
    const single=order.map(x=>STATE_META[x].tuiStem+' '+x).join('   ');
    assert.equal(legend.length===1,cells(single)<=width,'one line exactly when it fits, at '+width);
  }
  await t.press('x');
  assert.ok(!t.frame(118,24).includes('j k'),'any key closes help');
  assert.equal(await t.press('q'),'quit');
});

test('q quits, and keys are ignored while an operation is in flight',async()=>{
  const time={now:T0}, core=relayCore({clock:()=>time.now});
  let release;
  const gate=new Promise(r=>{release=r;});
  let ui;
  const session=await connect({snapshot:()=>core.snapshot(),invoke:async r=>{await gate;return core.invoke(r);}},v=>ui?.changed(v));
  ui=createTerminal(session);
  const sent=ui.press('a') ?? ui.press('enter');
  assert.ok(sent && typeof sent.then==='function','retry has no input and no confirm: it is sent at once');
  assert.equal(ui.press('q'),undefined,'busy');
  release();
  await sent;
  assert.equal(session.client.record('RUN-184').status,'running');
  assert.equal(ui.press('q'),'quit');
});

test('feedback raised inside a prompt is visible at every width',async()=>{
  // A text/number prompt: the alert replaces the hint, beside what was typed.
  const t=await boot();
  await t.press('n','1','backspace');
  await type(t,'150');
  await t.press('enter');
  for (const width of [80,118]) {
    const foot=t.frame(width,24).split('\n').at(-1);
    assert.match(foot,/^› window in hours 150 /,width+' still shows the typed value');
    assert.match(foot,/┃ window in hours is out of range$/,width+': '+foot);
  }
  // Too narrow for both: the prompt keeps its glyph and the alert keeps its stem.
  for (const width of [24,40]) {
    const foot=t.frame(width,24).split('\n').at(-1);
    assert.ok(cells(foot)<=width,foot);
    assert.match(foot,/^› .* ┃ \S/,width+': '+foot);
  }
  const ansi=await boot({mode:'ansi'});
  await ansi.press('n','1','backspace','enter');
  assert.match(ansi.frame(80,24).split('\n').at(-1),/\x1b\[1m┃ window in hours is required\x1b\[0m$/,'bold, with its stem');
  // Typing again clears it and brings the hint back.
  await t.press('backspace');
  assert.match(t.frame(80,24).split('\n').at(-1),/↵ start a replay +esc cancel$/);
  assert.equal(t.core.revision(),1);

  // A drawer: the message takes the place of the hint bar, and the drawer stays open.
  const r=await boot({principal:'atlas'});
  await selectRecord(r,'RUN-191');
  await r.press('a','1');
  const frame=r.frame(118,24);
  assert.ok(frame.includes('RUN-191  actions'));
  assert.match(frame.split('\n').at(-1),/^◦ needs a person/);
  assert.equal(r.core.revision(),1);
});

// ---------------------------------------------------------------------------
// Evidence primitives and custom kinds (inline snapshots)
// ---------------------------------------------------------------------------

const primitiveOntology={failed:'error',held:'blocked',active:'working',complete:'done',parked:'idle'};
// One record leading with `figure`, beside three records it may link to.
function figureClient(figure,extra={}) {
  const linked=[['l1','First','failed',5],['l2','Second','complete',90],['l3','Third','active',30]]
    .map(([id,title,status,m])=>({id,title,status,version:1,since:T0-m*60000}));
  return createClient({revision:1,now:T0,ontology:primitiveOntology,records:[...linked,
    {id:'subject',version:1,title:'Subject',status:'held',since:T0,lead:{headline:'Look here.',figure},...extra}]});
}
function figureFrame(figure,width,{blocks={},mode='plain',height=40,extra}={}) {
  const c=figureClient(figure,extra);
  const v=c.dispatch('inspect','subject');
  const lines=renderFrame(v,{width,height,mode,detail:true,blocks,now:T0,resolve:id=>c.record(id)}).split('\n');
  assert.equal(lines.length,height);
  for (const line of lines) assert.ok(cells(line)<=width,width+' '+mode+': '+line);
  return lines.slice(2,-2).map(l=>l.trimEnd());
}
// The head (stem, id, title), a blank, then the lead: the figure's title, the
// headline, then the figure's rows up to the next blank. Returns the title and the rows.
const figureLines=(figure,width,options)=>{
  const body=figureFrame(figure,width,options), at=body.indexOf('Look here.');
  assert.ok(at>1,body.join('\n'));
  const to=body.indexOf('',at);
  return [...(body[at-1]?[body[at-1]]:[]),...body.slice(at+1,to===-1?undefined:to)];
};
const primitives={
  meter:{type:'meter',rows:[['Development',100],['Staging',100],['Production',25,50]]},
  bareMeter:{type:'meter',rows:[['',68]]},
  unitMeter:{type:'meter',title:'Latency',max:200,unit:' ms',rows:[['p95',150]]},
  change:{type:'change',rows:[['Replay window','6 hours','24 hours']]},
  trace:{type:'trace',title:'Last replay',unit:'ms',rows:[['Read log',12],['Build index',54],['Compare',18]]},
  request:{type:'request',title:'Echo asks',text:'Replay past the gap?',rows:[['Held from','running']]},
  links:{type:'links',rows:[['l1','First'],['l2','Second'],['zz','Missing']]},
  comparison:{type:'comparison',title:'Posting count',rows:[['Source','12,480'],['Replay','12,479'],['Difference','−1 posting']]}
};

test('every primitive keeps the cell budget at narrow widths in every mode',()=>{
  for (const [name,figure] of Object.entries(primitives)) {
    for (const mode of ['plain','mono','ansi']) {
      for (const width of [24,28,34,40,54,80,118]) figureFrame(figure,width,{mode,height:name==='trace'?16:12});
    }
  }
});

test('meter with a target: a track per row, moving step dashed, drops track when narrow',()=>{
  const [dev,staging,prod]=figureLines(primitives.meter,80);
  // 80 cells: keys are 11 wide and values 9; the track is 80-11-9-4 = 56 cells; 25% → 14, 50% → 28.
  assert.equal(dev,'Development  '+'─'.repeat(56)+'  '+'     100%');
  assert.equal(staging,'Staging      '+'─'.repeat(56)+'  '+'     100%');
  assert.equal(prod,'Production   '+'─'.repeat(14)+'╌'.repeat(14)+'·'.repeat(28)+'  25% → 50%');
  // Too narrow for a track (needs at least 8 cells): the key and the numbers remain.
  assert.deepEqual(figureLines(primitives.meter,24),['Developm…  100%','Staging    100%','Producti…  25% → 50%']);
  // Single-row target meter at 34 cells: key 10, value 9, track 11; 25% → 3, 50% → 6.
  const single={type:'meter',rows:[['Production',25,50]]};
  assert.deepEqual(figureLines(single,34),['Production  ───╌╌╌·····  25% → 50%']);
  // State is marked once: the track and the strong value are bold, never in a state colour.
  const ansi=figureLines(primitives.meter,80,{mode:'ansi'});
  assert.ok(ansi[2].includes('\x1b[1m'+'╌'.repeat(14)+'\x1b[0m'),JSON.stringify(ansi[2]));
  assert.ok(ansi[2].endsWith('\x1b[1m25% → 50%\x1b[0m'),'a row with a target is strong');
  assert.ok(!/\x1b\[[\d;]*3\dm/.test(ansi.join('\n')),'no state colour in a section');
  // A custom kind wins over the built-in `meter`.
  const bars=b=>[{text:'bars · '+(b.rows || []).map(([k,v,n])=>k+' '+v+(n==null?'':'>'+n)).join(' · ')}];
  assert.deepEqual(figureLines(single,80,{blocks:{meter:bars}}),['bars · Production 25>50']);
});

test('meter without a target: a track and one value; bare row drops the key column',()=>{
  // 60 cells, no key column: the track is 60-3-2 = 55 cells, 68% of it is 37.
  const [bare]=figureLines(primitives.bareMeter,60);
  assert.equal(bare,'─'.repeat(37)+'·'.repeat(18)+'  68%');
  assert.ok(!bare.includes('╌'),'nothing moves');
  assert.equal(bare[0],'─','no key column');
  // 150 of 200: three quarters of a 60-3-6-4 = 47 cell track.
  assert.deepEqual(figureLines(primitives.unitMeter,60),['Latency','p95  '+'─'.repeat(35)+'·'.repeat(12)+'  150 ms']);
});

test('change: what, then from → to on one line, strong',()=>{
  assert.deepEqual(figureLines(primitives.change,80),['Replay window  6 hours → 24 hours']);
  assert.match(figureLines(primitives.change,24)[0],/^Replay w…  6 hours → 2/);
  assert.ok(figureLines(primitives.change,80,{mode:'ansi'})[0].endsWith('\x1b[1m6 hours → 24 hours\x1b[0m'));
});

test('trace: one row per phase, each track its span of the whole, in order',()=>{
  const [title,...rows]=figureLines(primitives.trace,80);
  assert.equal(title,'Last replay');
  assert.equal(rows.length,3);
  const parsed=rows.map(l=>l.match(/^(.+?) {2,}(·*)(─+)(·*) {2,}(\d+) ms$/));
  assert.ok(parsed.every(Boolean),rows.join('\n'));
  assert.deepEqual(parsed.map(m=>m[1]),['Read log','Build index','Compare']);
  assert.deepEqual(parsed.map(m=>m[5]),['12','54','18'],'each value carries the block unit');
  const at=parsed.map(m=>m[2].length), len=parsed.map(m=>m[3].length);
  assert.equal(at[0],0);
  assert.equal(at[1],at[0]+len[0]);
  assert.equal(at[2],at[1]+len[1]);
  assert.ok(len[1]>len[0] && len[1]>len[2],'the longest phase has the longest bar: '+len);
  assert.equal(new Set(parsed.map(m=>m[2].length+m[3].length+m[4].length)).size,1,'one track width');
});

test('an unknown block type draws text then label/value rows, and a custom kind wins; repeating title is omitted',()=>{
  assert.deepEqual(figureLines(primitives.request,80),['Echo asks','Replay past the gap?','Held from  running']);
  assert.deepEqual(figureLines(primitives.request,24),['Echo asks','Replay past the gap?','Held from  running']);
  assert.deepEqual(figureFrame(primitives.request,80).slice(0,4),['┃ subject','','Echo asks','Look here.'],
    'the title "Subject" only repeats the id: the head is stem and id; then the figure title and the headline');
  const figure={type:'sparkline',title:'Queue depth',text:'Sampled each minute.',rows:[['Peak',42],['Now',7]]};
  assert.deepEqual(figureLines(figure,60),['Queue depth','Sampled each minute.','Peak  42','Now   7']);
  const sparkline=b=>[{label:'Trend',value:b.rows.map(([,v])=>v).join(' → '),strong:true}];
  assert.deepEqual(figureLines(figure,60,{blocks:{sparkline}}),['Queue depth','Trend  42 → 7']);
});

test('links: each linked record is its stem, its id, its title; a missing one keeps its label and no state',()=>{
  const [first,second,missing]=figureLines(primitives.links,60);
  assert.equal(first,'┆ l1  First');
  assert.equal(second,'• l2  Second');
  assert.equal(missing,'· zz  Missing');
  const ansi=figureLines(primitives.links,60,{mode:'ansi'});
  assert.ok(ansi[0].includes('\x1b[1ml1\x1b[0m'),'the id in bold: '+JSON.stringify(ansi[0]));
});

test('comparison: expected, observed, then the difference in bold',()=>{
  assert.deepEqual(figureLines(primitives.comparison,60),['Posting count','Source      12,480','Replay      12,479','Difference  −1 posting']);
  const ansi=figureLines(primitives.comparison,60,{mode:'ansi'});
  assert.ok(ansi[3].endsWith('\x1b[1m−1 posting\x1b[0m'));
  assert.ok(ansi[1].endsWith('  12,480'),'expected and observed are plain');
});

// Every row shape composeRecord produces, from one custom kind, inside the cell budget.
test('every row shape keeps the cell budget, and a section keeps one key column',()=>{
  const shapes=()=>[
    {text:'A sentence long enough to wrap at a narrow width, word by word.'},
    {label:'Plain',value:'a value'},
    {label:'A much longer key than the others',value:'strong value',strong:true},
    {label:'Filled',value:'40%',track:{from:0,to:40}},
    {label:'Moving',value:'40% → 80%',strong:true,track:{from:0,to:40,next:80}},
    {label:'Falling',value:'80% → 20%',track:{from:0,to:80,next:20}},
    {label:'Span',value:'12',track:{from:25,to:75}},
    {record:'l1',label:'First'},{record:'zz',label:'Missing'}];
  const figure={type:'shapes',title:'Every shape'};
  const history=[{by:'atlas',kind:'agent',text:'Retried the replay after the gap was filled and the index rebuilt.',at:T0-120000},['System','Recorded']];
  for (const mode of ['plain','mono','ansi']) {
    for (const width of [24,28,34,40,54,80,118]) {
      const body=figureFrame(figure,width,{mode,blocks:{shapes},extra:{facts:[['Owner','Kim']],history}});
      if (mode!=='plain') continue;
      const section=body.slice(body.indexOf('Every shape'));
      assert.ok(section.some(l=>/^┆ l1 +First/.test(l)) && section.some(l=>/^· zz +Missing/.test(l)),width+' links');
      assert.ok(body.includes('details') && body.includes('activity'),width+' every section is drawn, chrome in lower case');
      if (width>=54) {
        const keyed=section.filter(l=>/^(Plain|A much|Filled|Moving|Falling|Span) /.test(l));
        assert.equal(keyed.length,6,width+'\n'+section.join('\n'));
        // Keys share one column, at most 16 cells, so values line up.
        assert.equal(new Set(keyed.map(l=>l.search(/ {2}\S/))).size,1,width+'\n'+keyed.join('\n'));
        assert.match(keyed[1],/^A much longer k… {2}strong value$/);
        assert.match(section.find(l=>l.startsWith('Falling')),/^Falling +─+╌+·+ {2}80% → 20%$/,'a falling target is dashed back from the value');
        assert.match(section.find(l=>l.startsWith('Span')),/^Span +·+─+·+ {2,}12$/);
      }
    }
  }
});

// ---------------------------------------------------------------------------
// Action marks, actions drawer, linked records, custom kinds & signal names
// ---------------------------------------------------------------------------

test('buttons carry no symbols: the explorer row names non-owning offered actions, the first in bold',async()=>{
  const t=await boot();
  await selectRecord(t,'RUN-191');
  await t.press('enter');
  assert.match(t.frame(118,32),/^\[a\] authorize  decline  ask for a decision…$/m);
  const r=await boot({principal:'atlas'});
  await selectRecord(r,'RUN-191');
  await r.press('enter');
  const frame=r.frame(118,32);
  assert.match(frame,/^\[a\] ask for a decision…$/m);
  assert.match(frame,/^needs a person: authorize, decline$/m,'withheld actions are listed with their reason');
  assert.ok(!/^\[a\].*[┆◇]/m.test(frame));
  const ansi=await boot({mode:'ansi'});
  await selectRecord(ansi,'RUN-191');
  await ansi.press('enter');
  assert.ok(ansi.frame(118,32).includes('\x1b[35;1m[a]\x1b[0m \x1b[1mauthorize\x1b[0m  \x1b[2mdecline  ask for a decision…'));
});

test('the actions drawer includes ownership ops and says what each action does when chosen',async()=>{
  const hints=async(t)=>{
    await t.press('a');
    return t.frame(118,32).split('\n').filter(drawerRow).map(l=>l.slice(2).trim().split(/\s{2,}/));
  };
  const op=await boot();
  assert.deepEqual(await hints(op),[['Retry replay','acts now'],['Take','acts now'],['Give…','asks for to'],
    ['Release','acts now'],['Ask for a decision…','asks for question']]);
  const atlas=await boot({principal:'atlas'});
  await selectRecord(atlas,'RUN-191');
  assert.deepEqual(await hints(atlas),[['Authorize','needs a person'],['Decline','needs a person'],
    ['Take','acts now'],['Give…','asks for to'],['Ask for a decision…','asks for question']]);
  // A destructive action is told apart by its confirmation, not by a mark in the drawer.
  const ansi=await boot({mode:'ansi'});
  await selectRecord(ansi,'RUN-191');
  await ansi.press('a','down');
  const drawer=ansi.frame(118,32);
  assert.match(drawer,/\x1b\[1;4mDecline\x1b\[0m/);
  assert.ok(!drawer.split('\n').filter(l=>/Decline|Give/.test(l)).some(l=>/[┆◇]/.test(l)),'no marks in the drawer');
});

test('o opens a linked record from any section in place, without changing the lens',async()=>{
  const records=[
    {id:'hub',version:1,title:'Hub',status:'held',attention:true,
      lead:{headline:'Two records depend on this.',figure:{type:'links',title:'Blocks',rows:[['l1','First']]}},
      blocks:[{type:'note',title:'Said',text:'Nothing to link.'},{type:'deps',title:'Depends on it',rows:[['l2','Second']]}]},
    {id:'l1',version:1,title:'First',status:'failed'},{id:'l2',version:1,title:'Second',status:'complete'}];
  const session=await connect({snapshot:()=>({revision:1,now:T0,ontology:primitiveOntology,records}),invoke:()=>{throw Error('no');}},()=>{});
  // A custom kind may yield {record} rows too: the drawer reads rows, not block types.
  const ui=createTerminal(session,{blocks:{deps:b=>b.rows.map(([record,label])=>({record,label}))}});
  assert.equal(session.client.read().record.id,'hub');
  ui.press('o');
  const frame=ui.frame({width:80,height:24,now:T0});
  assert.ok(frame.includes('hub  linked records'));
  assert.match(frame,/^› ┆ First +l1$/m);
  assert.match(frame,/^  • Second +l2$/m);
  ui.press('down'); ui.press('enter');
  assert.equal(session.client.read().lens,'inbox');
  assert.equal(session.client.read().record.id,'l2');
  assert.equal(session.client.read().detached,true);
  // A record with no links says so.
  ui.press('o');
  assert.match(ui.frame({width:80,height:24,now:T0}).split('\n').at(-1),/no linked records/);
});

// The custom kind the workbench draws in tests/browser.mjs, from the same function.
test('a custom kind is drawn by createTerminal from the rows it returns',async()=>{
  const {quota,quotaSnapshot}=await import('./kinds.mjs');
  const session=await connect({snapshot:()=>quotaSnapshot(T0),invoke:()=>{throw Error('no');}},()=>{});
  const ui=createTerminal(session,{blocks:{quota}});
  assert.equal(session.client.read().record.id,'Q-1');
  for (const width of [24,40,80,118]) {
    const lines=ui.frame({width,height:32,now:T0}).split('\n');
    for (const line of lines) assert.ok(cells(line)<=width,width+': '+line);
  }
  ui.press('enter');
  const body=ui.frame({width:80,height:32,now:T0}).split('\n').map(l=>l.trimEnd());
  assert.equal(body[2],'┃ Q-1  Storage quota','the head');
  const at=body.indexOf('Storage');
  assert.ok(at>0,body.join('\n'));
  assert.deepEqual(body.slice(at+1,at+3),['The quota is full.','New writes wait until space is released.'],'the headline, then the detail');
  // 80 cells: key 4, value 9, track 80-4-9-4 = 63, all of it filled.
  assert.equal(body[at+3],'Used  '+'─'.repeat(63)+'  4 of 4 TB');
  assert.equal(body[at+4],'Raised twice this year.');
  assert.equal(body[at+5],'• Q-2  Storage team','a linked record: stem, id, its own title');
  // Without the kind, the generic fallback keeps only the block's text.
  const bare=createTerminal(session);
  bare.press('enter');
  const plain=bare.frame({width:80,height:32,now:T0}).split('\n').map(l=>l.trimEnd());
  assert.deepEqual(plain.slice(plain.indexOf('Storage'),plain.indexOf('Storage')+5),
    ['Storage','The quota is full.','New writes wait until space is released.','Raised twice this year.','']);
  // Its link row is offered by o, like any other.
  ui.press('o');
  assert.match(ui.frame({width:80,height:24,now:T0}),/^› • Held by the owner +Q-2$/m);
});

test('custom signal names appear on group headings and the active signal indicator',()=>{
  const c=createClient({revision:1,now:T0,ontology:primitiveOntology,
    signals:{blocked:'Ready to invoice',error:'Rejected'},
    records:[
      {id:'INV-1',version:1,title:'Acme April',status:'held',attention:true,since:T0},
      {id:'INV-2',version:1,title:'Northwind April',status:'failed',attention:true,since:T0}]});
  const frame=renderFrame(c.read(),{width:80,height:20,now:T0});
  assert.match(frame,/^rejected 1$/m);
  assert.match(frame,/^ready to invoice 1$/m);
  const filtered=renderFrame(c.dispatch('signal','blocked'),{width:80,height:20,now:T0});
  assert.match(filtered.split('\n')[0],/ready to invoice$/);
});

// ---------------------------------------------------------------------------
// A record is an id and fields: the list and the explorer head
// ---------------------------------------------------------------------------

// The list without a selection, full width, so every line is the list's.
function listFrame(width,{layout='groups',height=40,mode='plain',lens,columns,snapshot}={}) {
  const base=snapshot ?? relayCore({clock:()=>T0}).snapshot();
  const c=createClient(columns ? {...base,columns} : base);
  if (lens) c.dispatch('lens',lens);
  if (layout==='table') c.dispatch('table');
  const v=c.read();
  assert.equal(v.record,null);
  const lines=renderFrame(v,{width,height,mode,now:T0}).split('\n');
  assert.equal(lines.length,height);
  for (const line of lines) assert.ok(cells(line)<=width,width+': '+line);
  const idw=Math.min(Math.max(6,Math.floor(width/2)),Math.max(2,...v.rows.map(r=>r.id.length)));
  const recordLine=r=>lines.find(l=>{const at=STATE_META[r.signal].tuiStem+' '+clip(r.id,idw);return l===at || l.startsWith(at+' ');});
  return {v,lines,head:lines.find(l=>/^ {2}id( |$)/.test(l)),recordLine,idw};
}

test('the list has one header: id, then the column labels in lower case, title first by default',()=>{
  for (const lens of [undefined,'replay','release']) {
    const {v,lines,head,recordLine}=listFrame(160,{lens});
    assert.ok(head,(lens ?? 'inbox')+' has a header');
    assert.equal(v.columns[0].key,'title',(lens ?? 'inbox')+' lists the title first');
    assert.deepEqual(head.trim().split(/\s+/),['id',...v.columns.map(c=>c.label.toLowerCase())],String(lens));
    assert.equal(lines.filter(l=>/^ {2}id( |$)/.test(l)).length,1,'one header for the whole list');
    assert.ok(lines.indexOf(head)<Math.min(...v.rows.map(r=>lines.indexOf(recordLine(r)))),'above the first record');
  }
});

test('one line per record: stem, id, title, then column values; agent owners draw ◇',()=>{
  const agents=new Set(relayCore({clock:()=>T0}).snapshot().participants.filter(p=>p.kind==='agent').map(p=>p.id));
  for (const layout of ['groups','table']) {
    const {v,lines,head,recordLine}=listFrame(160,{layout});
    const titleAt=head.indexOf('title');
    for (const r of v.rows) {
      const line=recordLine(r);
      assert.ok(line,layout+' '+r.id);
      assert.equal(line.indexOf(r.id),2,'the id is the first text after the stem');
      assert.ok(lines.filter(l=>l.includes(r.id)).length===1,r.id+' appears once');
      assert.ok(r.title.startsWith(line.slice(titleAt).split(/ {2,}/)[0].replace(/…$/,'')),r.id+' title under its label');
      for (const c of v.columns) {
        const drawn=line.slice(head.indexOf(c.label.toLowerCase())).split(/ {2,}/)[0].trim();
        const f=cell(r,c.key);
        const value=f ? (f.type==='participant' && agents.has(f.value)?'◇ ':'')+shown(r,c.key,T0) : '';
        assert.ok(value.startsWith(drawn.replace(/…$/,'')) && (drawn==='')===(value===''),r.id+' '+c.key+': '+drawn+' vs '+value);
      }
      // Nothing is stacked under a record: the next line is another record, a group heading, or blank.
      const next=lines[lines.indexOf(line)+1] ?? '';
      assert.ok(!/^ {2,}\S/.test(next),layout+' '+r.id+' has nothing beneath it: '+next);
    }
  }
  // Agent owner gets ◇; human owner does not; unowned is blank.
  const core=relayCore({clock:()=>T0});
  core.invoke({id:'run.take',target:'RUN-188',version:1});
  const {lines}=listFrame(160,{snapshot:core.snapshot()});
  assert.match(lines.find(l=>l.includes('RUN-184')),/^┆ RUN-184 Verify index replay +mismatch +1h 2m +◇ atlas +Ledger +eu-west$/);
  assert.match(lines.find(l=>l.includes('RUN-188')),/^┃ RUN-188 Expand the replay window +decision +1h 18m +Operator +Sessions +us-east$/);
  assert.match(lines.find(l=>l.includes('RUN-191')),/^┃ RUN-191 Promote compacted index +decision +20m {2,}Ledger +eu-west$/,'no owner: an empty cell');
  const ansi=listFrame(160,{mode:'ansi'}).lines.join('\n');
  assert.ok(ansi.includes('\x1b[1mRUN-184\x1b[0m'),'the id is bold');
});

test('columns drop from the right as the pane narrows, across column shapes at 24–160 cells',()=>{
  const shapes={
    default:undefined,
    later:['status','title','owner','Service'],
    untitled:['status','owner','Service','Region'],
    none:[]
  };
  for (const [shape,columns] of Object.entries(shapes)) {
    for (const layout of ['groups','table']) {
      let before=-1;
      for (let width=24;width<=160;width+=4) {
        const {v,lines,head,recordLine,idw}=listFrame(width,{layout,columns});
        const labels=v.columns.map(c=>c.label.toLowerCase());
        const drawn=head.trim().split(/\s+/).slice(1);
        assert.deepEqual(drawn.map(l=>l.replace(/…$/,'')),labels.slice(0,drawn.length).map((l,i)=>i===0?l.slice(0,drawn[0].replace(/…$/,'').length):l),
          shape+' '+width+': a prefix of the lens columns');
        if (labels.length) assert.ok(drawn.length>=1,shape+' '+width+': never fewer than one column');
        assert.ok(drawn.length>=before,shape+' '+layout+' '+width+': never fewer when wider');
        before=drawn.length;
        // The first column keeps at least 16 cells while any other column is shown.
        if (drawn.length>1) assert.ok(head.indexOf(drawn[1])-head.indexOf(drawn[0])>=16+2,shape+' '+width);
        for (const r of v.rows) {
          const line=recordLine(r);
          assert.ok(line,shape+' '+width+' '+r.id+' stays on one line');
          if (shape==='none') assert.equal(line.trimEnd(),STATE_META[r.signal].tuiStem+' '+clip(r.id,idw));
          if (shape==='untitled') assert.ok(!line.includes(r.title),r.id+': title is not drawn');
        }
        if (shape==='none') assert.ok(!lines.some(l=>v.rows.some(r=>r.title && l.includes(r.title))));
      }
      assert.equal(before,listFrame(160,{layout,columns}).v.columns.length,shape+' every column at 160');
      if (shape==='default') assert.deepEqual(listFrame(24,{layout}).head.trim().split(/\s+/),['id','title']);
    }
  }
});

test('the explorer head is the stem, the id in bold and the title, and nothing else',()=>{
  const c=createClient(relayCore({clock:()=>T0}).snapshot());
  const v=c.dispatch('inspect','RUN-184');
  const body=w=>renderFrame(v,{width:w,height:40,detail:true,now:T0}).split('\n').slice(2,-2);
  assert.equal(body(80)[0].trimEnd(),'┆ RUN-184  Verify index replay');
  assert.equal(body(80)[1],'','the head is one line; no status, age or owner beside or beneath it');
  // A narrow pane wraps the title under itself, never under the stem.
  const narrow=body(24);
  assert.equal(narrow[0].trimEnd(),'┆ RUN-184  Verify index');
  assert.equal(narrow[1].trimEnd(),'           replay');
  const ansi=renderFrame(v,{width:80,height:40,detail:true,now:T0,mode:'ansi'}).split('\n')[2];
  assert.ok(ansi.includes('\x1b[1mRUN-184\x1b[0m  Verify index replay'),JSON.stringify(ansi));
});

test('Details lists every field through fieldText, with chrome in lower case and owner chat separate',()=>{
  const snapshot=relayCore({clock:()=>T0}).snapshot();
  const agents=new Set(snapshot.participants.filter(p=>p.kind==='agent').map(p=>p.id));
  for (const id of ['RUN-184','RUN-197','RUN-191']) {
    const c=createClient(snapshot);
    const v=c.dispatch('inspect',id);
    const body=renderFrame(v,{width:80,height:80,detail:true,now:T0}).split('\n').map(l=>l.trimEnd());
    const at=body.indexOf('details');
    assert.ok(at>0,id+'\n'+body.join('\n'));
    const heading=body.find(l=>/^activity\b/i.test(l));
    assert.ok(!body.includes('Details') && heading==='activity','chrome is lower case: '+heading);
    const owner=v.participants.find(p=>p.id===v.record.owner && !p.you);
    const expectedChat=owner ? 'chat with '+(owner.kind==='agent'?'◇ ':'')+owner.id+'  [m] message' : null;
    assert.equal(body.some(l=>l.startsWith('chat with ')),!!expectedChat,id);
    if (expectedChat) assert.ok(body.includes(expectedChat),body.join('\n'));
    const fields=fieldsOf(v.record), kw=Math.max(...fields.map(f=>f.label.length));
    assert.deepEqual(body.slice(at+1,at+1+fields.length),
      fields.map(f=>f.label.padEnd(kw)+'  '+(f.type==='participant' && agents.has(f.value)?'◇ ':'')+fieldText(f,T0)),id);
    assert.equal(body[at+1+fields.length],'','every field, then the next section');
  }
  const c=createClient(snapshot);
  const body=renderFrame(c.dispatch('inspect','RUN-182'),{width:80,height:80,detail:true,now:T0}).split('\n').map(l=>l.trimEnd());
  const at=body.indexOf('details');
  assert.deepEqual(body.slice(at+1,at+7),['Status    mismatch','Age       35m','Owner     ◇ echo','Service   Sessions','Region    us-east','Duration  112 ms']);
});

test('narrow 24-cell detail frames keep activity and chat rows within width',()=>{
  const core=relayCore({clock:()=>T0});
  core.invoke({id:'say',target:null,input:{to:'atlas',text:'Verify the last posting offset cleanly',about:'RUN-184'}});
  const c=createClient(core.snapshot());
  const v=c.dispatch('inspect','RUN-184');
  for (const mode of ['plain','mono','ansi']) {
    const lines=renderFrame(v,{width:24,height:60,detail:true,mode,now:T0+3720000}).split('\n');
    for (const line of lines) assert.ok(cells(line)<=24,`${mode} overflow (${cells(line)}>24): ${line}`);
  }
});
