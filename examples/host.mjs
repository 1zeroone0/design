// Loopback-only, ephemeral host for an example kernel. Every client of one
// process shares one in-memory core. Demonstration identities, no authentication.
// Serves both the HTTP+SSE reference protocol and the single-socket WebSocket
// protocol (`/ws`, `/<name>/ws`) with zero external dependencies.
import {createServer} from 'node:http';
import {createHash, randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function wsFrame(opcode, payload) {
  const buf = typeof payload === 'string' ? Buffer.from(payload, 'utf8') : payload;
  const len = buf.length;
  const head = len < 126 ? Buffer.from([0x80 | opcode, len])
    : len < 65536 ? Buffer.from([0x80 | opcode, 126, len >> 8, len & 0xff])
    : Buffer.from([0x80 | opcode, 127, 0, 0, 0, 0, (len >>> 24) & 0xff, (len >>> 16) & 0xff, (len >>> 8) & 0xff, len & 0xff]);
  return Buffer.concat([head, buf]);
}

function attachWs(server, core, serverEpoch) {
  const sockets = new Set();
  const snap = principal => {
    const s = core.snapshot(principal);
    return s.epoch != null ? s : {...s, epoch: serverEpoch};
  };
  const invoke = (params, principal) => {
    const s = core.invoke(params, principal);
    return s.epoch != null ? s : {...s, epoch: serverEpoch};
  };
  server.on('upgrade', (req, socket, head) => {
    const origin = 'http://127.0.0.1:' + req.socket.localPort;
    if ('http://' + req.headers.host !== origin || (req.headers.origin && req.headers.origin !== origin)) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      return socket.destroy();
    }
    const url = new URL(req.url, origin);
    const [, who] = url.pathname.match(/^\/(?:([\w-]+)\/)?ws$/) || [];
    if (!/^\/(?:[\w-]+\/)?ws$/.test(url.pathname)) {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      return socket.destroy();
    }
    const key = req.headers['sec-websocket-key'];
    if (!key) { socket.write('HTTP/1.1 400 Bad Request\r\n\r\n'); return socket.destroy(); }
    const accept = createHash('sha1').update(key + WS_GUID).digest('base64');
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
    socket.setNoDelay?.(true);
    const principal = who || 'Operator';
    const send = obj => { if (!socket.destroyed) socket.write(wsFrame(0x1, JSON.stringify(obj))); };
    const unsubscribe = core.subscribe(revision => send({type:'changed', revision, epoch:core.epoch?.() ?? serverEpoch}));
    sockets.add(socket);
    let buf = head?.length ? Buffer.from(head) : Buffer.alloc(0);
    const cleanup = () => { unsubscribe(); sockets.delete(socket); };
    socket.on('close', cleanup);
    socket.on('error', () => { cleanup(); socket.destroy(); });
    socket.on('data', chunk => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 2) {
        const op = buf[0] & 0x0f, masked = (buf[1] & 0x80) !== 0;
        let len = buf[1] & 0x7f, off = 2;
        if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
        else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
        const maskLen = masked ? 4 : 0;
        if (len > 65536) { socket.destroy(); return; }
        if (buf.length < off + maskLen + len) return;
        let data = buf.subarray(off + maskLen, off + maskLen + len);
        if (masked) {
          const mask = buf.subarray(off, off + 4);
          data = Buffer.from(data);
          for (let i = 0; i < data.length; i++) data[i] ^= mask[i & 3];
        }
        buf = buf.subarray(off + maskLen + len);
        if (op === 0x8) { socket.write(wsFrame(0x8, Buffer.alloc(0))); socket.end(); return; }
        if (op === 0x9) { socket.write(wsFrame(0xa, data)); continue; }
        if (op !== 0x1) continue;
        let msg;
        try { msg = JSON.parse(data.toString('utf8')); } catch { continue; }
        const {id, method, params} = msg || {};
        if (id == null || typeof method !== 'string') continue;
        try {
          if (method === 'snapshot') send({id, result:snap(principal)});
          else if (method === 'help') send({id, result:{operations:core.catalog(principal)}});
          else if (method === 'invoke') send({id, result:invoke(params || {}, principal)});
          else send({id, error:{message:'Unknown method', code:'invalid_input'}});
        } catch (e) {
          send({id, error:{message:e.message, code:e.code || 'invalid'}});
        }
      }
    });
  });
  const origClose = server.closeAllConnections?.bind(server);
  if (origClose) server.closeAllConnections = () => {
    for (const s of [...sockets]) s.destroy();
    return origClose();
  };
}

export function serveCore(core,{page, epoch = randomUUID()}={}) {
  const withEpoch = s => s.epoch != null ? s : {...s, epoch};
  const server = createServer(async (req,res)=>{
    const origin='http://127.0.0.1:'+req.socket.localPort;
    const json=(status,data)=>{
      res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});
      res.end(JSON.stringify(data));
    };
    if ('http://'+req.headers.host!==origin || req.headers.origin && req.headers.origin!==origin)
      return json(403,{error:'Use the loopback origin'});
    const url=new URL(req.url,origin), pathname=url.pathname;
    // The path names the participant: `/api` is the operator, `/<name>/api` anyone else.
    const [,who,route]=pathname.match(/^\/(?:([\w-]+)\/)?(api(?:\/help)?)$/) || [];
    // Whoever connects under a name is that participant. Nothing is registered first.
    const principal=who || 'Operator';
    if (req.method==='POST' && route==='api') {
      if (req.headers['content-type']!=='application/json') return json(415,{error:'Expected JSON'});
      let body='';
      try {
        req.setEncoding('utf8');
        for await (const chunk of req) {
          body+=chunk;
          if (body.length>8192) return json(413,{error:'Command too large'});
        }
        let request;
        try {request=JSON.parse(body);} catch {return json(400,{error:'Malformed JSON',code:'invalid_input'});}
        return json(200,withEpoch(core.invoke(request,principal)));
      } catch(e) {return json(e.code==='forbidden'?403:e.code==='invalid_input'?400:409,{error:e.message,code:e.code||'invalid'});}
    }
    if (req.method!=='GET') return json(405,{error:'Method not allowed'});
    if (route==='api/help') return json(200,{operations:core.catalog(principal)});
    if (route) {
      // `?after=N` holds the read until a newer revision exists: one request
      // instead of a polling loop for agents and scripts.
      const after=url.searchParams.get('after');
      if (after!==null && Number(after)>=core.revision()) {
        await new Promise(done=>{
          const stop=core.subscribe(finish), timer=setTimeout(finish,25000);
          function finish(){stop();clearTimeout(timer);done();}
          res.on('close',finish);
        });
      }
      return json(200,withEpoch(core.snapshot(principal)));
    }
    if (pathname==='/events') {
      res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store'});
      const push=revision=>res.write('data: '+revision+'\n\n');
      const unsubscribe=core.subscribe(push);
      res.on('close',unsubscribe);
      return push(core.revision());
    }
    const file=pathname==='/'?page:pathname;
    if (!/^\/(templates|dist|specimens|examples(?:\/[\w-]+)?)\/[\w-]+\.(html|css|js)$/.test(file))
      return json(404,{error:'Not found'});
    try {
      const data=await readFile(new URL('..'+file,import.meta.url));
      res.writeHead(200,{'Content-Type':'text/'+(file.endsWith('.js')?'javascript':file.split('.').pop())+'; charset=utf-8'});
      res.end(data);
    } catch {json(404,{error:'Not found'});}
  });
  attachWs(server, core, epoch);
  return server;
}
export function listen(server,name,fallback) {
  server.listen(Number(process.env.PORT || fallback),'127.0.0.1',()=>{
    console.log(name+' · http://127.0.0.1:'+server.address().port);
  });
}
