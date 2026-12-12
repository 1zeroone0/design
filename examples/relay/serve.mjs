// Loopback-only, ephemeral demo. All clients share one in-memory kernel.
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {createCore} from './core.js';
import {pathToFileURL} from 'node:url';

export function relayServer(core=createCore()) {
  return createServer(async (req,res)=>{
    const origin='http://127.0.0.1:'+req.socket.localPort;
    const json=(status,data)=>{
      res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});
      res.end(JSON.stringify(data));
    };
    if ('http://'+req.headers.host!==origin || req.headers.origin && req.headers.origin!==origin)
      return json(403,{error:'Use the loopback origin'});
    const pathname=req.url.split('?')[0];
    // Demonstration identities only: this loopback server has no authentication.
    const principal=pathname==='/atlas/api'?'atlas':'Operator';
    const isApi=pathname==='/api' || pathname==='/atlas/api';
    if (req.method==='POST' && isApi) {
      if (req.headers['content-type']!=='application/json') return json(415,{error:'Expected JSON'});
      let body='';
      try {
        req.setEncoding('utf8');
        for await (const chunk of req) {
          body+=chunk;
          if (body.length>8192) return json(413,{error:'Command too large'});
        }
        return json(200,core.invoke(JSON.parse(body),principal));
      } catch(e) {return json(409,{error:e.message});}
    }
    if (req.method!=='GET') return json(405,{error:'Method not allowed'});
    if (isApi) return json(200,core.snapshot(principal));
    if (pathname==='/events') {
      res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store'});
      const push=revision=>res.write('data: '+revision+'\n\n');
      const unsubscribe=core.subscribe(push);
      res.on('close',unsubscribe);
      return push(core.snapshot().revision);
    }
    const file=pathname==='/'?'/templates/web-starter.html':pathname;
    if (!/^\/(templates|dist|specimens|examples\/relay)\/[\w-]+\.(html|css|js)$/.test(file))
      return json(404,{error:'Not found'});
    try {
      const data=await readFile(new URL('../..'+file,import.meta.url));
      res.writeHead(200,{'Content-Type':'text/'+(file.endsWith('.js')?'javascript':file.split('.').pop())+'; charset=utf-8'});
      res.end(data);
    } catch {json(404,{error:'Not found'});}
  });
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  const server=relayServer();
  server.listen(Number(process.env.PORT || 4173),'127.0.0.1',()=>{
    console.log('Relay · http://127.0.0.1:'+server.address().port);
  });
}
