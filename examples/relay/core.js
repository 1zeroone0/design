// An in-memory example of the application side. No renderer imports. The
// principal is supplied by the host, not by the action payload.
const ontology = { mismatch:'error', decision:'blocked', running:'working',
  verified:'done', declined:'idle', paused:'idle', available:'idle', detached:'idle' };
const initial = [
  ['RUN-184','Verify index replay','Replay','mismatch','Ledger · eu-west','84 ms','atlas'],
  ['RUN-182','Restore session checkpoint','Replay','mismatch','Sessions · us-east','112 ms','echo'],
  ['RUN-191','Promote compacted index','Release','decision','Ledger · eu-west','2 shards'],
  ['RUN-188','Expand the replay window','Replay','decision','Sessions · us-east','24 hours'],
  ['RUN-185','Publish trace archive','Release','decision','Storage · us-west','6.4 GB'],
  ['RUN-197','Replay the write log','Replay','running','Storage · us-west','68%','echo'],
  ['RUN-194','Build search projection','Release','running','Search · eu-west','41%'],
  ['RUN-177','Verify schema migration','Replay','verified','Ledger · eu-west','76 ms','atlas'],
  ['RUN-172','Refresh tail samples','Replay','paused','Search · us-east','16 spans']
];
const failures = {
  'RUN-184': {key:'Posting count', expected:'12,480', observed:'12,479', delta:'−1 posting',
    cause:'The last write did not reach the rebuilt index.', effect:'The current index stays live.'},
  'RUN-182': {key:'Resume offset', expected:'8,192', observed:'8,128', delta:'−64 bytes',
    cause:'The checkpoint ends inside a frame.', effect:'Session restore cannot proceed.'}
};
const gates = {
  'RUN-191':['Replace the read index on two shards','Canary verification passed. Readers switch at the next revision.'],
  'RUN-188':['Extend replay from 6 to 24 hours','Adds 18 hours of writes to this run.'],
  'RUN-185':['Publish 6.4 GB to the team archive','All workspace members will be able to read the trace.']
};
const workers = [
  ['atlas','Atlas','Mira','Replay','available'],
  ['echo','Echo','Sam','Replay','available'],
  ['pulse','Pulse','You','Release','detached']
];
const attention = r => ['decision','mismatch'].includes(r.status);
const action = (id,label,confirm) => ({id,label,confirm});

export function createCore() {
  let revision = 1;
  const listeners = new Set();
  const runs = initial.map(([id,title,kind,status,subtitle,value,agentId]) =>
    ({id,title,kind,status,subtitle,value,agentId}));
  const agents = workers.map(([id,title,owner,scope,status]) =>
    ({id,title,owner,scope,status,kind:'agent',subtitle:owner+' · '+scope}));
  const all = [...runs,...agents];
  for (const r of all) {
    r.version = 1;
    r.history = [['System',r.kind === 'agent' ? 'Registered '+r.title : 'Recorded '+r.status]];
  }
  const assigned = a => runs.filter(r => r.agentId === a.id);
  function actions(r) {
    if (r.kind === 'agent') {
      if (r.status === 'detached') return [action('agent.attach','Connect '+r.title,'Allow '+r.scope+' work for '+r.owner+'?')];
      if (r.status === 'paused') return [action('agent.resume','Resume assignments')];
      return [action('agent.pause','Pause assignments','Prevent new assignments? Existing work is unchanged.')];
    }
    const verbs = {
      mismatch:[action('run.retry','Retry replay')],
      decision:[action('run.allow','Authorize','Authorize: '+r.title+'?'),
        action('run.decline','Decline','Stop this request?')],
      running:[action('run.pause','Pause run')],
      paused:[action('run.resume','Resume run')], verified:[], declined:[]
    }[r.status];
    if (!['verified','declined'].includes(r.status)) {
      for (const a of agents) {
        if (a.status === 'available' && a.scope === r.kind && a.id !== r.agentId)
          verbs.push(action('assign.'+a.id,'Delegate to '+a.title,'Give '+a.title+' responsibility for '+r.id+'?'));
      }
    }
    return verbs;
  }
  function describe(r) {
    if (r.kind === 'agent') {
      const jobs = assigned(r);
      return {...r, value:r.status === 'detached' ? 'Connect' : jobs.length+' assigned',
        signal:r.status === 'available' && jobs.some(j => j.status === 'running') ? 'working' : ontology[r.status],
        facts:[['Owner',r.owner],['Scope',r.scope],['Assignments',jobs.length],['Needs attention',jobs.filter(attention).length]],
        blocks:[{type:'capability',title:'Capabilities',text:'Can inspect and execute '+r.scope.toLowerCase()+' work. Cannot authorize decisions.'},
          ...(jobs.length ? [{type:'links',title:'Assignments',rows:jobs.map(j=>[j.id,j.title])}] : [])],
        };
    }
    const agent = agents.find(a => a.id === r.agentId);
    const facts = [['Service',r.subtitle.split(' · ')[0]],['Delegate',agent?.title || 'Unassigned'],
      ['Region',r.subtitle.split(' · ')[1]],['Revision',r.version]];
    let lead;
    if (r.status === 'mismatch') {
      const f = failures[r.id];
      lead = {type:'comparison',title:f.key,text:f.cause+' '+f.effect,
        rows:[['Source',f.expected],['Replay',f.observed],['Difference',f.delta]]};
    } else if (r.status === 'decision') {
      const [title,text] = gates[r.id];
      lead = {type:'decision',title,text,rows:[['Required','Operator authorization']]};
    } else {
      lead = {type:'evidence',title:{declined:'Declined',running:'Execution',paused:'Paused',verified:'Result'}[r.status],
        text:r.status === 'verified' ? 'All checks passed. No differences found.' : r.history[0][1]};
    }
    const blocks = [lead];
    if (failures[r.id]) blocks.push({type:'trace',title:'Last replay · ms',
      rows:r.id === 'RUN-184' ? [['Read log',12],['Build index',54],['Compare',18]]
        : [['Load',46],['Decode',50],['Compare',16]]});
    return {...r,attention:attention(r),tags:[agent?.title || ''],facts,blocks};
  }
  // Each transport binds a principal. Never accept one in the action body.
  function permitted(r, principal) {
    if (principal === 'Operator') return actions(r);
    if (r.agentId !== principal) return [];
    return actions(r).filter(a=>a.id.startsWith('run.') && !a.confirm);
  }
  function snapshot(principal = 'Operator') {
    const lenses = ['Replay','Release'].map(kind => {
      const rows = runs.filter(r => r.kind === kind);
      const ids = rows.map(r => r.id);
      const assignedIds = rows.filter(r => r.agentId).map(r => r.id);
      return {id:kind.toLowerCase(), label:kind+'s', ids,
        metrics:[{id:'assigned',label:'Assigned',value:assignedIds.length,ids:assignedIds}]};
    });
    const unassigned = runs.filter(r=>attention(r) && !r.agentId).map(r=>r.id);
    const connected = agents.filter(a=>a.status!=='detached').map(a=>a.id);
    const metrics = {
      inbox:[{id:'unassigned',label:'Unassigned',value:unassigned.length,ids:unassigned}],
      agents:[{id:'connected',label:'Connected',value:connected.length,ids:connected}]
    };
    return structuredClone({revision,ontology,records:all.map(r=>({...describe(r), actions:permitted(r,principal)})),lenses,metrics});
  }
  function invoke({id,target,version,confirmed}, principal = 'Operator') {
    const r = all.find(x => x.id === target);
    if (!r || r.version !== version) throw Error('Record changed. Inspect the latest revision.');
    const verb = permitted(r,principal).find(a => a.id === id);
    if (!verb || (verb.confirm && confirmed !== true)) throw Error('Action unavailable or not confirmed.');
    if (id.startsWith('assign.')) r.agentId = id.slice(7);
    else {
      r.status = {'run.retry':'running','run.allow':'running','run.decline':'declined',
        'run.pause':'paused','run.resume':'running','agent.attach':'available',
        'agent.pause':'paused','agent.resume':'available'}[id];
      if (r.kind !== 'agent') r.value = r.status === 'running' ? 'Started' : r.status;
    }
    r.version++;
    r.history.unshift([principal,verb.label+' · '+r.id]);
    revision++;
    for (const notify of listeners) notify(revision);
    return snapshot(principal);
  }
  return {snapshot,invoke,subscribe(fn){listeners.add(fn);return ()=>listeners.delete(fn);}};
}
