// Reference wire transports for browsers and Node 18+ (HTTP+SSE and WebSocket).
//
// HTTP + SSE (`remote(base)`):
//   GET  {base}/api            the authorized snapshot (`?after=N` holds until newer)
//   POST {base}/api            one operation: {id, target, version, confirmed, input}
//   GET  {base}/api/help       the operation catalog
//   GET  /events               server-sent revision numbers
//
// WebSocket (`realtime(url)`):
//   Single bidirectional JSON socket with correlated RPCs and push invalidations:
//   -> {id, method:'snapshot'|'invoke'|'help', params?}
//   <- {id, result} | {id, error:{message, code}}
//   <- {type:'changed', revision, epoch?} | {type:'snapshot', snapshot}
//
// Errors keep the application's `code`. Both transports automatically resync on
// reconnect (including across server restarts carrying a new `epoch`).

const errOf = (message, code) => Object.assign(Error(message), code ? {code} : {});

export function remote(base = '', live = true) {
  // Events are served at the origin; `/api` and `/api/help` stay scoped to `base`.
  const root = path => !base ? path
    : /^[a-z]+:\/\//i.test(base) ? new URL(path, base).href
    : globalThis.location ? new URL(path, new URL(base, globalThis.location.href)).href : path;
  async function request(action, suffix = '') {
    const res = await fetch(base+'/api'+suffix, action ? {
      method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(action)
    } : {});
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw errOf(data.error || res.statusText, data.code);
    return data;
  }
  // Node has no EventSource. Read the same stream with fetch so a terminal
  // hears a change as soon as a browser does. Reconnects force a clean resync.
  function subscribe(fn, onStatus = () => {}) {
    if (typeof EventSource === 'function') {
      // A browser allows about six connections to one origin, and every stream
      // holds one for as long as it is open. A hidden tab gives its stream back,
      // and the server's first message on return brings it up to date.
      let stream, dropped = false;
      const open = () => {
        if (stream || globalThis.document?.visibilityState === 'hidden') return;
        stream = new EventSource(root('/events'));
        stream.onopen = () => {
          if (dropped) { dropped = false; onStatus('connected'); fn(); }
        };
        stream.onerror = () => {
          if (stream?.readyState !== 2 && !dropped) { dropped = true; onStatus('reconnecting'); }
        };
        stream.onmessage = e => {
          const n = Number(e.data);
          fn(Number.isFinite(n) ? n : undefined);
        };
      };
      const shut = () => { stream?.close(); stream = undefined; };
      const seen = () => globalThis.document.visibilityState === 'hidden' ? shut() : open();
      globalThis.addEventListener?.('visibilitychange', seen);
      globalThis.addEventListener?.('pagehide', shut);
      globalThis.addEventListener?.('pageshow', open);
      open();
      return () => {
        shut();
        globalThis.removeEventListener?.('visibilitychange', seen);
        globalThis.removeEventListener?.('pagehide', shut);
        globalThis.removeEventListener?.('pageshow', open);
      };
    }
    const abort = new AbortController();
    (async () => {
      let dropped = false, delay = 250;
      while (!abort.signal.aborted) {
        try {
          const res = await fetch(root('/events'), {signal:abort.signal});
          if (!res.ok || !res.body) throw Error('Event stream unavailable');
          if (dropped) { dropped = false; onStatus('connected'); fn(); }
          delay = 250;
          let text = '';
          for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) {
            text += chunk;
            const lines = text.split('\n');
            text = lines.pop();
            for (const line of lines) if (line.startsWith('data: ')) {
              const n = Number(line.slice(6));
              fn(Number.isFinite(n) ? n : undefined);
            }
          }
          if (!abort.signal.aborted) { dropped = true; onStatus('reconnecting'); }
        } catch {
          if (!abort.signal.aborted && !dropped) { dropped = true; onStatus('reconnecting'); }
        }
        if (!abort.signal.aborted) {
          await new Promise(r => setTimeout(r, delay));
          delay = Math.min(4000, delay * 2);
        }
      }
    })();
    return () => abort.abort();
  }
  return {
    snapshot:() => request(), invoke:request,
    // Resolves with the first snapshot newer than `revision`.
    after:revision => request(null, '?after='+revision),
    help:() => request(null, '/help'),
    subscribe:live ? subscribe : undefined
  };
}

// Persistent bidirectional WebSocket ClientApi (browsers + Node 22+ native WebSocket).
// Multiplexes correlated snapshot/invoke/help RPCs with server-pushed invalidations
// over one socket, with automatic backoff reconnect and clean epoch resync.
export function realtime(url, {reconnect = true, WebSocket: WS = globalThis.WebSocket} = {}) {
  if (typeof WS !== 'function') throw Error('WebSocket is not available in this runtime.');
  const wsUrl = /^wss?:\/\//i.test(url) ? url
    : /^https?:\/\//i.test(url) ? url.replace(/^http/i, 'ws')
    : (globalThis.location ? (globalThis.location.protocol === 'https:' ? 'wss://' : 'ws://') + globalThis.location.host + url : url);

  let sock = null, nextId = 1, closed = false, delay = 150, timer = null, openedOnce = false;
  let lastEpoch = null;
  const pending = new Map();     // id -> {resolve, reject, method}
  const queued = [];             // non-mutating requests waiting for open
  const listeners = new Set();   // (hint) => void
  const statusFns = new Set();   // (state) => void
  const waiters = new Set();     // {after, resolve, timer}

  const emitStatus = s => { for (const fn of statusFns) fn(s); };
  const notify = hint => { for (const fn of listeners) fn(hint); };
  const flushWaiters = snap => {
    for (const w of [...waiters]) {
      if (w.epoch == null && snap.epoch != null) w.epoch = snap.epoch;
      const epochReset = w.epoch != null && snap.epoch != null && snap.epoch !== w.epoch;
      if (snap.revision > w.after || epochReset) { clearTimeout(w.timer); waiters.delete(w); w.resolve(snap); }
    }
  };

  function connectSocket() {
    if (closed || sock) return;
    const ws = new WS(wsUrl);
    sock = ws;
    ws.addEventListener('open', () => {
      if (sock !== ws) return;
      delay = 150;
      const wasReconnect = openedOnce;
      openedOnce = true;
      emitStatus('connected');
      while (queued.length && ws.readyState === 1) ws.send(queued.shift());
      if (wasReconnect) {
        notify(undefined);
        if (waiters.size) call('snapshot').catch(() => {});
      }
    });
    ws.addEventListener('message', ev => {
      let msg;
      try { msg = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data)); } catch { return; }
      if (msg.id != null && pending.has(msg.id)) {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) p.reject(errOf(msg.error.message || 'Request failed', msg.error.code));
        else {
          if (msg.result && typeof msg.result.revision === 'number') {
            if (msg.result.epoch != null) lastEpoch = msg.result.epoch;
            flushWaiters(msg.result);
          }
          p.resolve(msg.result);
        }
        return;
      }
      if (msg.type === 'snapshot' && msg.snapshot) {
        if (msg.snapshot.epoch != null) lastEpoch = msg.snapshot.epoch;
        flushWaiters(msg.snapshot);
        notify({snapshot: msg.snapshot});
      } else if (msg.type === 'changed') {
        const epochChanged = msg.epoch != null && lastEpoch != null && msg.epoch !== lastEpoch;
        if (msg.epoch != null) lastEpoch = msg.epoch;
        notify(epochChanged ? undefined : (typeof msg.revision === 'number' ? msg.revision : undefined));
        if (waiters.size) call('snapshot').catch(() => {});
      }
    });
    const onClose = () => {
      if (sock !== ws) return;
      sock = null;
      // Never replay an in-flight or queued mutation across a dropped socket; re-queue safe reads on reconnect.
      for (const [id, p] of [...pending]) {
        if (p.method === 'invoke' || !reconnect || closed) {
          pending.delete(id);
          const qi = queued.indexOf(p.payload);
          if (qi !== -1) queued.splice(qi, 1);
          p.reject(errOf('Connection closed', 'offline'));
        } else if (!queued.includes(p.payload)) {
          queued.push(p.payload);
        }
      }
      if (closed) {
        while (queued.length) queued.shift();
        emitStatus('offline');
        return;
      }
      if (reconnect) {
        emitStatus('reconnecting');
        const wait = delay + Math.floor(Math.random() * 60);
        delay = Math.min(4000, delay * 2);
        timer = setTimeout(() => { timer = null; connectSocket(); }, wait);
      } else emitStatus('offline');
    };
    ws.addEventListener('close', onClose);
    ws.addEventListener('error', () => { try { ws.close(); } catch {} });
  }

  function call(method, params) {
    if (closed) return Promise.reject(errOf('Connection closed', 'offline'));
    connectSocket();
    const id = nextId++;
    const payload = JSON.stringify(params === undefined ? {id, method} : {id, method, params});
    return new Promise((resolve, reject) => {
      pending.set(id, {resolve, reject, method, payload});
      if (sock && sock.readyState === 1) sock.send(payload);
      else if (method === 'invoke') {
        // Wait briefly for initial handshake if still connecting; otherwise fail fast.
        if (sock && sock.readyState === 0) queued.push(payload);
        else { pending.delete(id); reject(errOf('Not connected', 'offline')); }
      } else queued.push(payload);
    });
  }

  return {
    snapshot: () => call('snapshot'),
    invoke: request => call('invoke', request),
    help: () => call('help'),
    after: revision => new Promise((resolve, reject) => {
      const w = {after: revision, epoch: lastEpoch, resolve, reject, timer: setTimeout(() => {
        waiters.delete(w);
        call('snapshot').then(resolve, reject);
      }, 25000)};
      waiters.add(w);
      call('snapshot').catch(e => { clearTimeout(w.timer); waiters.delete(w); reject(e); });
    }),
    subscribe(fn, onStatus) {
      listeners.add(fn);
      if (onStatus) statusFns.add(onStatus);
      connectSocket();
      return () => {
        listeners.delete(fn);
        if (onStatus) statusFns.delete(onStatus);
      };
    },
    close() {
      closed = true;
      clearTimeout(timer);
      for (const w of waiters) { clearTimeout(w.timer); w.reject(errOf('Connection closed', 'offline')); }
      waiters.clear();
      for (const [, p] of pending) p.reject(errOf('Connection closed', 'offline'));
      pending.clear();
      queued.length = 0;
      try { sock?.close(); } catch {}
      sock = null;
    }
  };
}
