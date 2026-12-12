import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createCore} from '../examples/relay/core.js';
import {createClient} from '../dist/client.js';
import {cells,clip,renderFrame,ledgerBar} from '../dist/terminal.js';
import {computeLedgerSegments} from '../dist/grammar.js';

test('two operators and an agent: scoped authority, attributed actions and stale targets',()=>{
  const api=createCore();
  const a=createClient(api.snapshot()), b=createClient(api.snapshot());
  const plan=b.prepare('run.allow','RUN-191');
  assert.throws(()=>api.invoke(plan));
  assert.throws(()=>api.invoke({...plan,confirmed:true},'atlas'));
  assert.throws(()=>api.invoke({id:'run.retry',target:'RUN-182',version:1},'atlas'));
  const first=api.invoke({...a.prepare('run.decline','RUN-191'),confirmed:true});
  assert.throws(()=>api.invoke({...plan,confirmed:true}));
  assert.ok(!first.records.find(r=>r.id===plan.target).actions.length);
  const second=api.invoke({id:'run.retry',target:'RUN-184',version:1},'atlas');
  assert.equal(second.records.find(r=>r.id==='RUN-184').history[0][0],'atlas');
  assert.ok(second.records.every(r=>r.actions.every(x=>!x.confirm && r.agentId==='atlas')));
  assert.equal(api.snapshot().revision,3);
});

test('binding and pausing an agent changes the allowed operations on current records',()=>{
  const api=createCore();
  const client=createClient(api.snapshot());
  const record='RUN-191';
  assert.throws(()=>client.prepare('assign.pulse',record));
  client.accept(api.invoke({...client.prepare('agent.attach','pulse'),confirmed:true}));
  const plan=client.prepare('assign.pulse',record);
  api.invoke({...client.prepare('agent.pause','pulse'),confirmed:true});
  assert.throws(()=>api.invoke({...plan,confirmed:true}));
});

test('terminal frames keep cell budget and selection across width, height and color modes',()=>{
  const c=createClient(createCore().snapshot());
  c.dispatch('lens','replay');
  const v=c.dispatch('inspect','RUN-184');
  for(const mode of ['plain','mono','ansi']){
    for(const width of [20,40,54,80,95,96,118,160]){
      for(const height of [6,12,30]){
        const frame=renderFrame(v,{mode,width,height});
        const lines=frame.split('\n');
        assert.equal(lines.length,height);
        for(const line of lines) assert.ok(cells(line)<=width,line);
        if(mode==='plain') assert.ok(!frame.includes('\x1b'));
        if(mode==='mono') assert.ok(!/\x1b\[[\d;]*(3\d|9\d)m/.test(frame));
        if(width>=96 && height>=12) assert.ok(frame.includes('Verify index replay'));
        if(mode==='ansi' && width>=40 && height>=12) assert.ok(frame.includes('\x1b[7;1;31mRUN-184\x1b[0m'));
      }
    }
  }
  assert.match(renderFrame(v,{width:54,detail:true}),/12,479/);
  assert.match(renderFrame(v,{choices:['alpha','beta'],cursor:1}),/› beta/);
});

test('width and escape discipline for untrusted labels and skewed ledgers',()=>{
  assert.equal(cells('日本e\u0301👨‍👩‍👧‍👧'),7);
  assert.equal(clip('日本語',4),'日…');
  assert.ok(!clip('x\x1b[31m\ny',40).includes('\x1b'));
  const ledger=computeLedgerSegments({error:1,blocked:1,working:1,done:999999,idle:20});
  for(let w=0;w<=160;w++) assert.equal(cells(ledgerBar(ledger,w)),w);
});

test('seeded delivery schedules: stale snapshots, duplicate commands and two clients converge',()=>{
  // A reproducible transport simulation. Only accepted commands enter the log.
  for (const seed of [1, 17, 1234, 65537]) {
    let state=seed;
    const pick=xs=>xs[(state=(Math.imul(1664525,state)+1013904223)>>>0)%xs.length];
    const api=createCore();
    const log=[], queue=[api.snapshot()];
    const clients=[createClient(queue[0]), createClient(queue[0])];
    for(let step=0;step<100;step++){
      const c=pick(clients);
      const before=c.read().revision;
      const packet=step%3===0?queue.at(-1):pick(queue);
      c.accept(packet);
      assert.equal(c.read().revision,Math.max(before,packet.revision));
      const action=pick(c.search().filter(x=>x.type==='action'));
      const command={...c.prepare(action.id,action.target,action.version),confirmed:true};
      const current=queue.at(-1).records.find(r=>r.id===action.target);
      if(current.version!==command.version || !current.actions.some(a=>a.id===command.id)){
        assert.throws(()=>api.invoke(command));
      } else {
        queue.push(api.invoke(command));
        log.push(command);
        assert.throws(()=>api.invoke(command));
      }
      assert.equal(api.snapshot().revision,1+log.length);
    }
    const replay=createCore();
    for(const command of log) replay.invoke(command);
    assert.deepEqual(replay.snapshot(),api.snapshot(),'seed '+seed);
    for(const c of clients){
      c.accept(queue.at(-1));
      c.dispatch('search','');
      assert.equal(c.read().revision,api.snapshot().revision);
    }
    assert.deepEqual(clients[0].read(),clients[1].read());
  }
});
