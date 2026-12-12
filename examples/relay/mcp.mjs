// A small stdio bridge for the demo, not a second action registry. The server
// supplies both action discovery and enforcement for the Atlas principal.
import {createInterface} from 'node:readline';
import {createClient} from '../../dist/client.js';
import {remote} from './http.js';

const api=remote('http://127.0.0.1:'+(process.env.PORT || 4173)+'/atlas',false);
const schema = properties => ({type:'object',properties,required:Object.keys(properties),additionalProperties:false});
const string={type:'string'};
const tools=[
  {name:'relay_search',description:'Search records and available operations. Empty query lists all.',inputSchema:schema({query:string})},
  {name:'relay_inspect',description:'Read evidence, version and available actions for a record.',inputSchema:schema({id:string})},
  {name:'relay_invoke',description:'Execute an offered action on a specific record version as Atlas.',
    inputSchema:schema({id:string,target:string,version:{type:'integer'}})}
];

async function call(name,args) {
  const tool=tools.find(t=>t.name===name);
  if(!tool || !args || Object.keys(args).length!==tool.inputSchema.required.length ||
    tool.inputSchema.required.some(k=>k==='version'?!Number.isSafeInteger(args[k]):typeof args[k]!=='string'))
    throw Error('Invalid tool or arguments');
  if(name==='relay_search') {
    return createClient(await api.snapshot()).search(args.query).filter(x=>x.type==='record'||x.type==='action');
  }
  const snapshot=name==='relay_invoke'?await api.invoke({...args,confirmed:false}):await api.snapshot();
  const record=snapshot.records.find(r=>r.id===(args.target??args.id));
  if(!record) throw Error('No such record');
  return record;
}
const write=obj=>console.log(JSON.stringify({jsonrpc:'2.0',...obj}));
for await(const line of createInterface({input:process.stdin})) {
  let request;
  try {request=JSON.parse(line);}
  catch {write({id:null,error:{code:-32700,message:'Parse error'}});continue;}
  if (!request || request.jsonrpc!=='2.0' || typeof request.method!=='string') {
    write({id:null,error:{code:-32600,message:'Invalid request'}});continue;
  }
  const {id,method,params}=request;
  if (id==null) continue;
  if(method==='initialize') write({id,result:{protocolVersion:'2025-11-25',capabilities:{tools:{}},
    serverInfo:{name:'relay',version:'1.0.0'}}});
  else if(method==='ping') write({id,result:{}});
  else if(method==='tools/list') write({id,result:{tools}});
  else if(method==='tools/call') {
    try {
      const data=await call(params?.name,params?.arguments);
      write({id,result:{content:[{type:'text',text:JSON.stringify(data)}]}});
    } catch(e) {write({id,result:{isError:true,content:[{type:'text',text:e.message}]}});}
  } else write({id,error:{code:-32601,message:'Unknown method'}});
}
