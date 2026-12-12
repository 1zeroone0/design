export function remote(base = '', live = true) {
  async function request(action) {
    const res = await fetch(base+'/api', action ? {
      method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(action)
    } : {});
    const data = await res.json();
    if (!res.ok) throw Error(data.error || res.statusText);
    return data;
  }
  return {
    snapshot:()=>request(), invoke:request,
    subscribe:live ? fn=>{
      const stream = new EventSource(base+'/events');
      stream.onmessage = e => fn(Number(e.data));
      return ()=>stream.close();
    } : undefined
  };
}
