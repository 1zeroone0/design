// An in-memory example of the application side. No renderer imports. The
// principal is supplied by the host, not by the action payload. Every surface
// (GUI, TUI, CLI, MCP) is a projection of the one operation table below.
import { createKernel } from '../kernel.js';

const ontology = { mismatch:'error', decision:'blocked', question:'blocked', running:'working',
  verified:'done', declined:'idle', paused:'idle' };
const MINUTE = 60000;
// id, title, kind, status, context, value, owner, minutes in this status
const initial = [
  ['RUN-184','Verify index replay','Replay','mismatch','Ledger · eu-west','84 ms','atlas',62],
  ['RUN-182','Restore session checkpoint','Replay','mismatch','Sessions · us-east','112 ms','echo',35],
  ['RUN-191','Promote compacted index','Release','decision','Ledger · eu-west','2 shards',,20],
  ['RUN-188','Expand the replay window','Replay','decision','Sessions · us-east','24 hours',,78],
  ['RUN-185','Publish trace archive','Release','decision','Storage · us-west','6.4 GB',,240],
  ['RUN-197','Replay the write log','Replay','running','Storage · us-west','68%','echo',6],
  ['RUN-194','Build search projection','Release','running','Search · eu-west','41%',,14],
  ['RUN-177','Verify schema migration','Replay','verified','Ledger · eu-west','76 ms','atlas',180],
  ['RUN-172','Refresh tail samples','Replay','paused','Search · us-east','16 spans',,2880]
];
const failures = {
  'RUN-184': {say:'The replay is one posting short.', key:'Posting count', expected:'12,480', observed:'12,479', delta:'−1 posting',
    cause:'The last write did not reach the rebuilt index.', effect:'The current index stays live.'},
  'RUN-182': {say:'The restore stops 64 bytes early.', key:'Resume offset', expected:'8,192', observed:'8,128', delta:'−64 bytes',
    cause:'The checkpoint ends inside a frame.', effect:'Session restore cannot proceed.'}
};
const gates = {
  'RUN-191':['Replace the read index on two shards?','Canary verification passed. Readers switch at the next revision.',['Read index','Live','Compacted']],
  'RUN-188':['Extend the replay window to 24 hours?','Adds 18 hours of writes to this run.',['Replay window','6 hours','24 hours']],
  'RUN-185':['Publish the trace to the team archive?','All workspace members will be able to read the trace.',['Trace · 6.4 GB','Private','Team']]
};
const services = ['Ledger · eu-west','Sessions · us-east','Storage · us-west','Search · eu-west'];
const attention = r => ['decision','mismatch','question'].includes(r.status);
const closed = r => ['verified','declined'].includes(r.status);
export function createCore({clock = Date.now} = {}) {
  let serial = 198;
  const started = clock();
  // Every value is a field with a name. What a run measures differs by run, so
  // the measure carries its own label.
  const measured = value => /%$/.test(value) ? {label:'Progress',value:parseInt(value),type:'percent'}
    : /ms$/.test(value) ? {label:'Duration',value:parseInt(value),unit:'ms'}
    : /hours|GB/.test(value) ? {label:/GB/.test(value) ? 'Size' : 'Window',value:parseFloat(value),unit:value.split(' ')[1]}
    : {label:/shards/.test(value) ? 'Shards' : 'Spans',value:parseInt(value)};
  const runs = initial.map(([id,title,kind,status,context,value,owner,minutes]) =>
    ({id,title,kind,status,service:context.split(' · ')[0],region:context.split(' · ')[1],measure:measured(value),owner,since:started-minutes*MINUTE}));
  for (const r of runs) {
    if (!r.owner) delete r.owner;
    r.version = 1;
    r.history = [{at:r.since,by:'System',kind:'system',rev:1,text:'Recorded '+r.status}];
  }
  const move = (r, status) => { r.status = status; r.since = clock(); if (status === 'running') delete r.measure; };

  // The operation table: what can be done to a run. Anyone connected may use an
  // operation unless it says it needs a person (`human`). Who owns a run changes
  // nothing about that; owning, giving and releasing come from the kernel.
  const ops = {
    'run.retry': {label:'Retry replay', on:'run', about:'Run a mismatched replay again.',
      when:r => r.status === 'mismatch', apply:r => move(r,'running')},
    'run.allow': {label:'Authorize', on:'run', human:true, about:'Authorize a run that is held at a decision.',
      when:r => r.status === 'decision', confirm:() => 'The run starts now and cannot be recalled.', apply:r => move(r,'running')},
    'run.decline': {label:'Decline', on:'run', human:true, tone:'danger', about:'Stop a run that is held at a decision.',
      when:r => r.status === 'decision', confirm:() => 'The request stops and leaves the inbox.', apply:r => move(r,'declined')},
    'run.answer': {label:'Answer', on:'run', human:true, about:'Reply to a question that holds a run. The run resumes its earlier status.',
      when:r => r.status === 'question', input:() => [{name:'reply',label:'Reply',type:'text',multiline:true}],
      apply:(r,{reply},who) => { r.reply = {by:who,text:reply}; move(r,r.ask.was); delete r.ask; },
      text:(r,{reply}) => 'Answered: '+reply},
    'run.pause': {label:'Pause run', on:'run', about:'Pause a running run.',
      when:r => r.status === 'running', apply:r => move(r,'paused')},
    'run.resume': {label:'Resume run', on:'run', about:'Resume a paused run.',
      when:r => r.status === 'paused', apply:r => move(r,'running')},
    'run.ask': {label:'Ask for a decision', on:'run', about:'Hold the run and put a question in the inbox for a person to answer.',
      when:r => !closed(r) && r.status !== 'question', rank:() => 3, input:() => [{name:'note',label:'Question',type:'text',multiline:true}],
      apply:(r,{note},who) => { r.ask = {by:who,note,was:r.status}; delete r.reply; move(r,'question'); },
      text:(r,{note}) => 'Asked: '+note},
    'replay.start': {label:'Start a replay', on:null, key:'n', about:'Create and start a replay run.',
      input:() => [{name:'service',label:'Service',type:'choice',options:services.map(s => ({value:s,label:s}))},
        {name:'hours',label:'Window in hours',type:'number',min:1,max:72,value:6}],
      apply:(_,{service,hours},who) => {
        const [name, region] = service.split(' · ');
        const r = {id:'RUN-'+serial++,title:'Replay '+name.toLowerCase()+' writes',kind:'Replay',status:'running',
          service:name,region,measure:{label:'Window',value:hours,unit:'hours'},since:clock(),version:0,history:[]};
        runs.push(r);
        return r;
      }, text:(_,{service,hours}) => 'Started a '+hours+' hour replay of '+service}
  };
  // The only rule: some operations need a person. It belongs to the operation.
  const may = (who, op) => !op.human || who.kind === 'human' || 'Needs a person';
  // Every record states where it stands in one sentence, with one figure that
  // proves it. Supporting evidence follows as blocks; identity is never repeated.
  function describe(r) {
    const f = failures[r.id], percent = r.measure?.type === 'percent' && r.measure.value;
    let lead;
    if (r.status === 'question') lead = {headline:'Held for an answer to '+r.ask.by+'.',figure:{type:'request',title:'Question from '+r.ask.by,text:r.ask.note,rows:[['Held from',r.ask.was]]}};
    else if (r.status === 'mismatch') lead = {headline:f.say,detail:f.cause+' '+f.effect,
      figure:{type:'comparison',title:f.key,rows:[['Source',f.expected],['Replay',f.observed],['Difference',f.delta]]}};
    else if (r.status === 'decision') {
      const [headline,detail,change] = gates[r.id];
      lead = {headline,detail,figure:{type:'change',rows:[change]}};
    } else if (r.status === 'running') lead = {headline:percent ? 'Running, '+percent+'% done.' : 'Running.',
      figure:percent ? {type:'meter',rows:[['',percent]]} : undefined};
    else lead = {headline:{verified:'All checks passed.',declined:'Declined. Nothing was changed.',paused:'Paused. Nothing runs until it is resumed.'}[r.status],
      detail:r.status === 'verified' ? 'No differences between source and replay.' : undefined};
    const blocks = [];
    if (r.reply) blocks.push({type:'request',title:r.reply.by+' replied',text:r.reply.text});
    if (f) blocks.push({type:'trace',title:'Last replay',unit:'ms',
      rows:r.id === 'RUN-184' ? [['Read log',12],['Build index',54],['Compare',18]]
        : [['Load',46],['Decode',50],['Compare',16]]});
    const {ask, reply, service, region, measure, ...row} = r;
    return {...row,attention:attention(r),tags:[r.owner ? '' : 'Unowned'],lead,
      facts:[['Service',service],['Region',region],...(measure ? [measure] : [])],blocks};
  }
  // A lens is a place: a kind of record. A condition such as "unowned" is not
  // one; it is found with the filter, which reads the tags above.
  function view() {
    return {
      // Which columns each list shows after the id, most important first.
      columns:['title','status','age','owner','Service','Region'],
      lenses:['Replay','Release'].map(kind => ({id:kind.toLowerCase(), label:kind+'s', ids:runs.filter(r => r.kind === kind).map(r => r.id)})),
      // How anything joins: it connects under a name. Nothing is registered first.
      connect:{title:'Plug in an agent',text:'It joins by connecting under any name, and appears here when it does.',
        rows:[['MCP','node examples/relay/mcp.mjs <name>'],['API','/<name>/api']]}
    };
  }
  return createKernel({clock, ontology, ops, describe, may, view, records:() => runs, kind:() => 'run',
    // A run can have an owner until it is closed.
    owned:[{on:'run', when:r => !closed(r)}],
    // Already connected when the example starts, each saying what it is doing.
    participants:[{id:'Operator',kind:'human'},{id:'atlas',state:'blocked',on:'RUN-184',note:'Waiting on the mismatch'},
      {id:'echo',state:'working',on:'RUN-197',note:'Replaying the write log'}]});
}
