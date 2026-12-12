// A stdio MCP server for any application API. It holds no action registry of its
// own: the tool list is generated from the application's operation catalog, and
// the application enforces every call for the principal the transport is bound to.
import { createInterface } from 'node:readline';
import { createClient } from './client.js';

const object=(properties,required=Object.keys(properties))=>({type:'object',properties,required,additionalProperties:false});
const fieldSchema=(f,onRecord)=>f.type==='number' ? {type:'number',minimum:f.min,maximum:f.max,description:f.label}
  : {type:'string',description:f.label+(f.type==='choice'?(onRecord?'. One of the values the inspect tool offers.':'. One of the values offered by this operation.'):'')};

export async function serveMcp(api,{name='app',input=process.stdin,output=process.stdout}={}) {
  const reads=[
    {name:name+'_search',description:'Search records and the operations offered on them. An empty query lists everything you may see.',
      inputSchema:object({query:{type:'string'}})},
    {name:name+'_inspect',description:'Read one record: evidence, activity (what happened to it), owner, version, offered actions with their input, and the reason for any withheld action.',
      inputSchema:object({id:{type:'string'}})},
    {name:name+'_participants',description:'Who is connected, what each reports doing, and what was said between each of them and you.',
      inputSchema:object({})},
    {name:name+'_wait',description:'Wait for the next change after a revision (up to 25 s). Returns the new revision, who changed what since then, and what was said to you (entries marked said).',
      inputSchema:object({after:{type:'integer'}})}
  ];
  // One tool per operation, typed from the same schema the GUI renders as a form.
  async function tools() {
    const {operations}=await api.help();
    return [...reads,...operations.map(op=>({name:name+'_'+op.id.replace(/\W/g,'_'),operation:op,
      description:op.about+(op.on?' Target a record at the version you last read.':''),
      inputSchema:object({...(op.on?{target:{type:'string'},version:{type:'integer'}}:{}),
        ...Object.fromEntries(op.input.map(f=>[f.name,fieldSchema(f,!!op.on)]))},
        [...(op.on?['target','version']:[]),...op.input.filter(f=>f.required!==false).map(f=>f.name)])}))];
  }
  let client;
  async function sync(snapshot) {
    snapshot ??= await api.snapshot();
    if (client) client.accept(snapshot); else client=createClient(snapshot);
    return client;
  }
  async function call(tool,args={}) {
    const found=(await tools()).find(t=>t.name===tool);
    if(!found) throw Error('Unknown tool');
    const {required,properties}=found.inputSchema;
    const valid=(k,v)=>properties[k].type==='string' ? typeof v==='string'
      : properties[k].type==='integer' ? Number.isSafeInteger(v) : typeof v==='number';
    if(Object.keys(args).some(k=>!Object.hasOwn(properties,k) || !valid(k,args[k])) || required.some(k=>!(k in args)))
      throw Error('Invalid arguments for '+tool);
    if(tool===name+'_search') return (await sync()).search(args.query).filter(x=>x.type==='record'||x.type==='action');
    if(tool===name+'_inspect') {
      const record=(await sync()).record(args.id);
      if(!record) throw Error('No such record');
      return record;
    }
    if(tool===name+'_participants') return (await sync()).read().participants;
    if(tool===name+'_wait') {
      const now=await sync(await api.after(args.after));
      return {revision:now.read().revision,changes:now.since(args.after)};
    }
    const {target=null,version,...given}=args, op=found.operation;
    const after=await sync(await api.invoke({id:op.id,target,version,confirmed:false,input:op.input.length?given:undefined}));
    return target===null ? {revision:after.read().revision} : after.record(target);
  }
  const write=obj=>output.write(JSON.stringify({jsonrpc:'2.0',...obj})+'\n');
  for await(const line of createInterface({input})) {
    let request;
    try {request=JSON.parse(line);}
    catch {write({id:null,error:{code:-32700,message:'Parse error'}});continue;}
    if (!request || request.jsonrpc!=='2.0' || typeof request.method!=='string') {
      write({id:null,error:{code:-32600,message:'Invalid request'}});continue;
    }
    const {id,method,params}=request;
    if (id==null) continue;
    if(method==='initialize') write({id,result:{protocolVersion:'2025-11-25',capabilities:{tools:{}},
      serverInfo:{name,version:'1.0.0'}}});
    else if(method==='ping') write({id,result:{}});
    else if(method==='tools/list') {
      try {write({id,result:{tools:(await tools()).map(({operation,...tool})=>tool)}});}
      catch(e) {write({id,error:{code:-32603,message:e.message}});}
    }
    else if(method==='tools/call') {
      try {
        const data=await call(params?.name,params?.arguments);
        write({id,result:{content:[{type:'text',text:JSON.stringify(data)}]}});
      // The application's error code lets an agent tell stale from forbidden from invalid.
      } catch(e) {write({id,result:{isError:true,content:[{type:'text',text:JSON.stringify({error:e.message,code:e.code})}]}});}
    } else write({id,error:{code:-32601,message:'Unknown method'}});
  }
}
