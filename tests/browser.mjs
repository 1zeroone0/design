// Optional integration gate. Use Playwright from the dev environment, not the client bundle.
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {relayServer} from '../examples/relay/serve.mjs';
import {spawn} from 'node:child_process';
import {once} from 'node:events';

const {chromium}=createRequire(import.meta.url)('playwright');
const server=relayServer();
await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
const {port}=server.address();
const base='http://127.0.0.1:'+port;
let browser;
const errors=[];
async function run(script,args,input=''){
  const child=spawn(process.execPath,['examples/relay/'+script+'.mjs',...args],
    {env:{...process.env,PORT:String(port)}});
  let data='',err='';
  child.stdout.on('data',c=>data+=c);
  child.stderr.on('data',c=>err+=c);
  child.stdin.end(input);
  const [code]=await once(child,'close');
  assert.equal(code,0,err);
  return data.trim();
}
try {
  browser=await chromium.launch();
  const page=await browser.newPage();
  page.setDefaultTimeout(3500);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>route.request().url().startsWith(base+'/')?route.continue():route.abort());
  const get=selector=>page.locator(selector);
  const cmd=(action,value)=>get('[data-cmd="'+action+'"]'+(value?'[data-value="'+value+'"]':''));
  const key=k=>page.keyboard.press(k);
  const widths=[320,390,768,860,861,980,1060,1061,1280,1440];
  for (const width of widths) {
    await page.setViewportSize({width,height:820});
    await page.goto(base+'/?view=replay&layout=table');
    await cmd('inspect','RUN-184').waitFor();
    assert.ok(await get('.dg-row-title').first().evaluate(el=>el.offsetWidth>95));
    assert.ok(await get('.dg-ledger').evaluate(el=>el.scrollWidth<=el.clientWidth+1),String(width));
    assert.equal(await get('nav button[aria-label]').count(),4);
    await cmd('inspect','RUN-184').click();
    const box=await get('.dg-inspector').boundingBox();
    assert.ok(box.width>=300 && box.x+box.width<=width,JSON.stringify({width,box}));
    if(width<=860) assert.ok(box.width>=width-18);
    await key('Escape');
    assert.equal(await page.evaluate(()=>document.activeElement.dataset.value),'RUN-184');
  }
  await page.goto(base+'/');
  await cmd('inspect','RUN-184').click();
  await cmd('invoke','run.retry').focus();
  await key('j');
  assert.equal(await get('.dg-detail-id').textContent(),'RUN-182');
  assert.ok(await get('.dg-detail-title').evaluate(el=>el===document.activeElement));
  await key('Escape');
  await cmd('metric','unassigned').click();
  assert.equal(await cmd('inspect').count(),3);
  await cmd('signal','blocked').click();
  await cmd('table').click();
  assert.equal(await get('.dg-table-row').count(),3);
  await key('Control+k');
  await get('dialog input').fill('Replay');
  await key('Shift+Tab');
  assert.ok(await get('dialog').evaluate(el=>el.contains(document.activeElement)));
  await get('dialog input').focus();
  await key('Enter');
  assert.equal(await get('h1').textContent(),'Results');
  await get('.dg-filter-input').fill('Ledger');
  assert.ok(await cmd('inspect','RUN-184').count());
  assert.equal(await cmd('inspect','RUN-182').count(),0);
  await cmd('inspect','RUN-184').click();
  await cmd('invoke','assign.echo').click();
  assert.ok(await get('dialog').isVisible());

  const snapshot=JSON.parse(await run('cli',['snapshot']));
  const record=snapshot.records.find(r=>r.id==='RUN-184');
  const messages=[
    {method:'initialize',params:{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'test',version:'1'}}},
    {method:'tools/list'},
    {method:'tools/call',params:{name:'relay_inspect',arguments:{id:record.id}}},
    {method:'tools/call',params:{name:'relay_invoke',arguments:{id:'run.retry',target:record.id,version:record.version}}}
  ].map((q,i)=>JSON.stringify({...q,id:i+1,jsonrpc:'2.0'}));
  messages.splice(1,0,JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'}));
  const replies=(await run('mcp',[],messages.join('\n')+'\n')).split('\n').map(JSON.parse);
  assert.equal(replies[1].result.tools.length,3);
  assert.equal(JSON.parse(replies[2].result.content[0].text).actions.length,1);
  assert.equal(JSON.parse(replies[3].result.content[0].text).history[0][0],'atlas');
  await get('.dg-inspector').getByText('Execution',{exact:true}).waitFor();
  await cmd('confirm').click();
  await get('[role=status]').filter({hasText:'no longer available'}).waitFor();
  const updated=JSON.parse(await run('cli',['ls','--json','--lens','replay']));
  assert.equal(updated.find(r=>r.id===record.id).agentId,'atlas');
  assert.ok(!(await run('cli',['top'])).includes('\x1b'));
  await cmd('lens','agents').click();
  await cmd('inspect','pulse').click();
  await cmd('invoke','agent.attach').click();
  await cmd('confirm').click();
  await cmd('invoke','agent.pause').waitFor();
  await cmd('lens','release').click();
  await cmd('inspect','RUN-191').click();
  await cmd('invoke','assign.pulse').click();
  await cmd('confirm').click();
  await get('.dg-inspector dd').getByText('Pulse').waitFor();

  await page.setViewportSize({width:390,height:844});
  await page.goto(base+'/specimens/workbench.html');
  await get('[data-record="INV-2038"]').first().click();
  assert.ok((await get('#detail-pane').boundingBox()).width>=370);
  assert.ok((await get('#detail-pane').innerText()).includes('+$0.40 / unit'));
  await page.goto(base+'/specimens/terminal.html?width=narrow');
  assert.ok((await get('body').innerText()).includes('sbx-2e91'));
  assert.deepEqual(errors,[]);
  console.log('PASS · widths, explorer, keyboard, lenses, delegation, MCP → SSE → stale confirmation, CLI, specimens');
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
}
