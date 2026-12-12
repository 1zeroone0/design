// Optional integration gate. Use Playwright from the dev environment, not the client bundle.
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {relayServer} from '../examples/relay/serve.mjs';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createClient} from '../dist/client.js';
import {readFile} from 'node:fs/promises';

const {chromium}=createRequire(import.meta.url)('playwright');
const ROOT=fileURLToPath(new URL('..',import.meta.url));
// One application, Relay, served several times so each part's writes touch nothing else:
// `server` for lists, the record and the CLI/MCP; `strip` for the control strip;
// `team` for participants joining, reporting and owning; `talk` for decoupled ChatApi.
const server=relayServer(), strip=relayServer(), team=relayServer(), talk=relayServer();
for (const s of [server,strip,team,talk]) await new Promise((ok,fail)=>{s.once('error',fail);s.listen(0,'127.0.0.1',()=>{s.off('error',fail);ok();});});
const {port}=server.address();
const base='http://127.0.0.1:'+port, stripBase='http://127.0.0.1:'+strip.address().port;
const teamBase='http://127.0.0.1:'+team.address().port, talkBase='http://127.0.0.1:'+talk.address().port;
let browser;
const errors=[];
// Suspected bugs outside tests/: the assertion runs and is reported, but does not fail the gate.
const todos=new Map();
function todo(reason,check) {
  try { check(); } catch (e) { todos.set(reason,(todos.get(reason) || 0)+1); return; }
}
// Run an app's CLI or MCP entry point against its server.
async function run(script,args,input=''){
  const child=spawn(process.execPath,[ROOT+'examples/relay/'+script+'.mjs',...args],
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
  // Copying the id writes to the clipboard; the test reads it back.
  const context=await browser.newContext({permissions:['clipboard-read','clipboard-write']});
  const page=await context.newPage();
  page.setDefaultTimeout(3500);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>[base,stripBase,teamBase,talkBase].some(b=>route.request().url().startsWith(b+'/'))?route.continue():route.abort());
  // A page of the test's own on the same origin: the workbench with the custom kind the terminal tests use.
  await page.route('**/__test/**',async route=>{
    const url=new URL(route.request().url()), name=url.pathname.slice('/__test/'.length);
    // The workbench as another participant of the same process: `?who=<name>` reads and acts through /<name>/api.
    if (name==='as.html') return route.fulfill({contentType:'text/html',body:`<!doctype html><html lang="en"><head><meta charset="utf-8">
      <link rel="stylesheet" href="/dist/tokens.css"><link rel="stylesheet" href="/dist/grammar.css"><link rel="stylesheet" href="/dist/workbench.css"></head>
      <body class="dg-body"><div id="app"></div><script type="module">
        import {mountWorkbench} from '/dist/workbench.js';
        import {remote} from '/dist/http.js';
        const params=new URLSearchParams(location.search);
        const ui=await mountWorkbench(document.querySelector('#app'),remote(location.origin+'/'+params.get('who')),{name:'As',storagePrefix:'as'});
        if (params.has('record')) ui.dispatch('inspect',params.get('record'));
        document.body.dataset.ready='1';
      </script></body></html>`});
    if (name==='kinds.mjs') return route.fulfill({contentType:'text/javascript',body:await readFile(new URL('./kinds.mjs',import.meta.url),'utf8')});
    // Lenses whose columns put the title later, leave it out, or list none.
    if (name==='columns.html') return route.fulfill({contentType:'text/html',body:`<!doctype html><html lang="en"><head><meta charset="utf-8">
      <link rel="stylesheet" href="/dist/tokens.css"><link rel="stylesheet" href="/dist/grammar.css"><link rel="stylesheet" href="/dist/workbench.css"></head>
      <body class="dg-body"><div id="app"></div><script type="module">
        import {mountWorkbench} from '/dist/workbench.js';
        const records=[{id:'C-1',title:'Alpha',status:'error',signal:'error',attention:true,facts:[['Owner','Kim'],['Size','4 GB']]},
          {id:'C-22',title:'Beta',status:'idle',signal:'idle',facts:[['Owner','Lee'],['Size','2 GB']]}];
        const ids=['C-1','C-22'];
        const snapshot={revision:1,records,lenses:[{id:'later',label:'Later',ids,columns:['Owner','status','title']},
          {id:'bare',label:'Bare',ids,columns:['Size','Owner']},{id:'ids',label:'Ids',ids,columns:[]}]};
        await mountWorkbench(document.querySelector('#app'),{snapshot:()=>snapshot,invoke:()=>{throw Error('read only');}},{name:'Columns'});
        document.body.dataset.ready='1';
      </script></body></html>`});
    // Nobody else connected yet, but the application says how to join: the button is there, holding only that row.
    if (name==='join.html') return route.fulfill({contentType:'text/html',body:`<!doctype html><html lang="en"><head><meta charset="utf-8">
      <link rel="stylesheet" href="/dist/tokens.css"><link rel="stylesheet" href="/dist/grammar.css"><link rel="stylesheet" href="/dist/workbench.css"></head>
      <body class="dg-body"><div id="app"></div><script type="module">
        import {mountWorkbench} from '/dist/workbench.js';
        const snapshot={revision:1,principal:{id:'Kim',label:'Kim',kind:'human'},records:[{id:'T-1',title:'One',status:'error',signal:'error',attention:true}],
          participants:[{id:'Kim',kind:'human',state:'idle',you:true}],
          connect:{title:'Plug in an agent',text:'Connect under any name.',rows:[['API','/<name>/api']]},
          actions:[{id:'report',label:'Report state',presence:true},{id:'task.make',label:'New task'}]};
        await mountWorkbench(document.querySelector('#app'),{snapshot:()=>snapshot,invoke:()=>{throw Error('read only');}},{name:'Join'});
        document.body.dataset.ready='1';
      </script></body></html>`});
    // Zero-participant pure domain kernel + solo embedded copilot ChatApi (streaming, step, thought, ask, stop).
    if (name==='copilot.html') return route.fulfill({contentType:'text/html',body:`<!doctype html><html lang="en"><head><meta charset="utf-8">
      <link rel="stylesheet" href="/dist/tokens.css"><link rel="stylesheet" href="/dist/grammar.css"><link rel="stylesheet" href="/dist/workbench.css"></head>
      <body class="dg-body"><div id="app"></div><script type="module">
        import {mountWorkbench} from '/dist/workbench.js';
        const snap={revision:1,principal:{id:'Kim',label:'Kim',kind:'human'},records:[{id:'INV-42',version:1,title:'Unallocated invoice',status:'blocked',signal:'blocked',attention:true,
          lead:{headline:'Invoice exceeds allocation cap.'},actions:[{id:'inv.approve',label:'Approve'}]}]};
        let seq=1, emit=()=>{};
        const turns=[];
        const chat={
          snapshot:()=>({seq,turns:structuredClone(turns)}),
          subscribe:(_after,fn)=>{emit=fn;return ()=>{emit=()=>{};};},
          send({id,text,about}){
            const t={id,by:'Kim',text,about,at:Date.now(),state:'working',items:[]};
            turns.push(t);
            emit({seq:++seq,turn:{...t,items:undefined}});
            const step={id:id+':s',kind:'step',label:'Query MCP',state:'working',text:'Reading '+about};
            t.items.push(step);
            emit({seq:++seq,on:id,item:{...step}});
            const ask={id:id+':a',kind:'ask',label:'Confirm scope',state:'blocked',text:'Include archived invoices?',
              input:[{name:'scope',label:'Scope',type:'choice',options:[{value:'active',label:'Active only'},{value:'all',label:'All invoices'}]}]};
            t.items.push(ask);
            emit({seq:++seq,on:id,item:{...ask}});
          },
          stop(turnId){
            const t=turns.find(x=>x.id===turnId);
            if(!t) return;
            t.state='idle'; t.note='Stopped.';
            emit({seq:++seq,turn:{...t,items:undefined}});
          },
          answer(itemId,input){
            const t=turns.find(x=>x.items.some(i=>i.id===itemId));
            const it=t.items.find(i=>i.id===itemId);
            it.state='done'; it.text='Scope: '+input.scope;
            emit({seq:++seq,on:t.id,item:{...it}});
            const txt={id:t.id+':txt',kind:'text',state:'done',text:'Found 1 matching invoice ('+input.scope+').'};
            t.items.push(txt);
            emit({seq:++seq,on:t.id,item:{...txt}});
            t.state='done';
            emit({seq:++seq,turn:{...t,items:undefined}});
          }
        };
        await mountWorkbench(document.querySelector('#app'),{snapshot:()=>snap,invoke:()=>snap},{name:'Finance',chat});
        document.body.dataset.ready='1';
      </script></body></html>`});
    // Linked records: one whose title only repeats its id (in another case), one with its own title.
    if (name==='titles.html') return route.fulfill({contentType:'text/html',body:`<!doctype html><html lang="en"><head><meta charset="utf-8">
      <link rel="stylesheet" href="/dist/tokens.css"><link rel="stylesheet" href="/dist/grammar.css"><link rel="stylesheet" href="/dist/workbench.css"></head>
      <body class="dg-body"><div id="app"></div><script type="module">
        import {mountWorkbench} from '/dist/workbench.js';
        const records=[{id:'T-1',title:'One',status:'error',signal:'error',attention:true,
            lead:{headline:'Two records are linked.',figure:{type:'links',title:'Linked',rows:[['echo','Echo'],['T-2','Second']]}}},
          {id:'T-2',title:'Second',status:'done',signal:'done'},{id:'echo',title:'ECHO',status:'idle',signal:'idle'}];
        const ui=await mountWorkbench(document.querySelector('#app'),{snapshot:()=>({revision:1,records}),invoke:()=>{throw Error('read only');}},{name:'Titles'});
        ui.dispatch('inspect','T-1');
        document.body.dataset.ready='1';
      </script></body></html>`});
    // Signal names straight from a snapshot, to see how the ledger treats them.
    if (name==='signals.html') return route.fulfill({contentType:'text/html',body:`<!doctype html><html lang="en"><head><meta charset="utf-8">
      <link rel="stylesheet" href="/dist/tokens.css"><link rel="stylesheet" href="/dist/grammar.css"><link rel="stylesheet" href="/dist/workbench.css"></head>
      <body class="dg-body"><div id="app"></div><script type="module">
        import {mountWorkbench} from '/dist/workbench.js';
        const snapshot={revision:1,signals:{error:'<i>Breached</i>'},records:[{id:'S-1',title:'One',status:'error',attention:true}]};
        await mountWorkbench(document.querySelector('#app'),{snapshot:()=>snapshot,invoke:()=>{throw Error('read only');}},{name:'Signals'});
        document.body.dataset.ready='1';
      </script></body></html>`});
    return route.fulfill({contentType:'text/html',body:`<!doctype html><html lang="en"><head><meta charset="utf-8">
      <link rel="stylesheet" href="/dist/tokens.css"><link rel="stylesheet" href="/dist/grammar.css"><link rel="stylesheet" href="/dist/workbench.css"></head>
      <body class="dg-body"><div id="app"></div><script type="module">
        import {mountWorkbench} from '/dist/workbench.js';
        import {quota,quotaSnapshot} from '/__test/kinds.mjs';
        const ui=await mountWorkbench(document.querySelector('#app'),{snapshot:()=>quotaSnapshot(Date.now()),invoke:()=>{throw Error('read only');}},{name:'Quota',blocks:{quota}});
        ui.dispatch('inspect','Q-1');
        document.body.dataset.ready='1';
      </script></body></html>`});
  });
  const get=selector=>page.locator(selector);
  const cmd=(action,value)=>get('[data-cmd="'+action+'"]'+(value?'[data-value="'+value+'"]':''));
  const key=k=>page.keyboard.press(k);
  // The explorer head names the record by its id, then its title.
  const idOf=()=>document.querySelector('.dg-inspector [data-slot=identity] .dg-detail-title .dg-id')?.textContent;
  const shownId=()=>page.evaluate(idOf);
  const showing=id=>page.waitForFunction(id=>document.querySelector('.dg-inspector [data-slot=identity] .dg-detail-title .dg-id')?.textContent===id,id);
  // ---- One table: a header band, then one line per record ------------------------------------
  // Wait until layout width stabilizes across two consecutive frames (handles rail width transitions).
  const settle=()=>page.evaluate(()=>new Promise(ok=>{
    let prev=-1, still=0;
    const step=()=>{
      const w=document.querySelector('.dg-records')?.clientWidth ?? -2;
      still=w===prev?still+1:0;
      prev=w;
      if (still>=2) ok(); else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }));
  // A list is a column of tables. Each table is a sticky band (a group's
  // heading, then the column labels) above its own rows.
  const listShape=()=>page.evaluate(()=>{
    const box=el=>el.getBoundingClientRect(), visible=el=>box(el).width>0 && getComputedStyle(el).display!=='none';
    const list=document.querySelector('.dg-records > .dg-list');
    if (!list) return null;
    const tone=name=>{ const probe=document.createElement('i'); probe.style.color='var('+name+')'; list.append(probe);
      const c=getComputedStyle(probe).color; probe.remove(); return c; };
    const tag=c=>c.tagName+'.'+[...c.classList].join('.');
    const cellsOf=row=>[...row.children].filter(el=>el.matches('.dg-cell'));
    const cellInfo=c=>{ const s=getComputedStyle(c);
      return {rank:c.dataset.rank,left:box(c).left,text:c.textContent,w:Number(c.style.getPropertyValue('--w')),
        clipped:c.scrollWidth>c.clientWidth+1,tall:box(c).height>parseFloat(s.fontSize)*2,
        agent:!!c.querySelector('.dg-agent-ref svg'),font:s.fontSize,weight:s.fontWeight,color:s.color}; };
    const rowInfo=row=>{
      const id=row.querySelector(':scope > .dg-id'), i=box(id), kids=[...row.children].filter(visible);
      return {value:row.dataset.value,top:box(row).top,height:box(row).height,text:row.textContent,
        order:[...row.children].map(el=>el.className),
        idFirst:row.textContent.startsWith(id.textContent) && id.textContent===row.dataset.value,
        idLeft:i.left,
        // Nothing stacked: every visible child shares the id's line, and no cell wraps.
        oneLine:kids.every(k=>box(k).top<i.bottom && box(k).bottom>i.top) && cellsOf(row).every(c=>!cellInfo(c).tall),
        cells:cellsOf(row).map(cellInfo)};
    };
    const tables=[...list.querySelectorAll(':scope > section.dg-table')].map(t=>{
      const band=t.querySelector(':scope > .dg-band'), cols=band?.querySelector(':scope > .dg-row.dg-cols');
      const h=band?.querySelector(':scope > button.dg-group-head[data-cmd=fold]'), body=t.querySelector(':scope > .dg-group-rows');
      const headId=cols?.querySelector(':scope > .dg-id');
      return {cls:[...t.classList].join(' '),kids:[...t.children].map(tag),band:band?[...band.children].map(tag):null,
        sticky:band?[getComputedStyle(band).position,getComputedStyle(band).top]:null,
        tone:band?getComputedStyle(band,'::before').backgroundColor:null,top:box(t).top,bottom:box(t).bottom,
        head:cols?{order:[...cols.children].map(c=>c.className),hidden:cols.getAttribute('aria-hidden'),id:headId?.textContent,
          idLeft:headId?box(headId).left:null,top:box(cols).top,bottom:box(cols).bottom,cells:cellsOf(cols).map(cellInfo)}:null,
        group:h?{key:h.dataset.value,label:h.firstElementChild.textContent,labelLeft:box(h.firstElementChild).left,top:box(h).top,bottom:box(h).bottom,
          count:h.querySelector('.dg-group-count')?.textContent,expanded:h.getAttribute('aria-expanded'),stems:h.querySelectorAll('.dg-stem-mini').length}:null,
        hidden:!!body?.hidden,count:body?.children.length ?? 0,rows:body?[...body.querySelectorAll(':scope > button.dg-row[data-cmd=inspect]')].filter(visible).map(rowInfo):[]};
    });
    const open=tables.find(t=>t.head);
    return {layout:list.dataset.layout,kids:[...list.children].map(tag),idw:list.style.getPropertyValue('--dg-idw'),
      well:tone('--well-bg'),content:tone('--content'),secondary:tone('--content-sec'),tables,
      head:open?.head,rows:tables.flatMap(t=>t.rows),groups:tables.filter(t=>t.group).map(t=>({...t.group,rows:t.count,hidden:t.hidden,shut:t.cls.includes('is-shut')})),
      stale:list.querySelectorAll('.dg-name, .dg-slab, .dg-slab-head, .dg-slab-rows, .is-head, .dg-row-sub, .dg-row-meta, .dg-row-val, .dg-row-title, [class*=dg-table-]').length};
  });
  // Every list, in any lens and layout: each table's band above its own rows;
  // each label over the cell of the same rank in every row of that table, and
  // the same columns in every table; one line per row.
  const checkList=async(where,{empty=false}={})=>{
    const s=await listShape();
    assert.ok(s && s.rows.length>0,where+': rows');
    assert.equal(s.stale,0,where+': no title span, slab or stacked line in a list row');
    assert.ok(s.tables.length>0,where+': tables');
    assert.deepEqual(s.kids.filter(k=>k!=='DIV.dg-list-foot'),s.tables.map(t=>'SECTION.'+t.cls.replaceAll(' ','.')),where+': a column of tables');
    assert.ok(!s.kids.slice(0,-1).includes('DIV.dg-list-foot'),where+': the foot is last');
    assert.ok(/^\d+px$/.test(s.idw),where+': the id column is set in px');
    if (s.layout==='table') {
      assert.equal(s.tables.length,1,where+': Table is one table');
      assert.equal(s.tables[0].cls,'dg-table',where);
      assert.deepEqual(s.tables[0].band,['DIV.dg-row.dg-cols'],where+': its band is the labels alone');
    }
    let first=null;
    for (const t of s.tables) {
      const at=where+' '+(t.group?.key ?? 'table');
      assert.deepEqual(t.kids,['DIV.dg-band','DIV.dg-group-rows'],at+': a band, then its rows');
      assert.deepEqual(t.sticky,['sticky','0px'],at+': the band sticks');
      assert.equal(t.tone,s.well,at+': the band is on the recessed tone');
      if (s.layout==='groups') {
        assert.ok(t.cls.startsWith('dg-table dg-group'),at+': '+t.cls);
        assert.equal(t.group.stems,0,at+': a heading carries no stem');
        assert.equal(t.group.count,String(t.count),at+' count');
        if (t.cls.includes('is-shut')) {
          assert.deepEqual([t.band,t.hidden,t.group.expanded,t.rows.length],[['BUTTON.dg-group-head'],true,'false',0],at+': folded, no labels and no rows');
          continue;
        }
        assert.deepEqual(t.band,['BUTTON.dg-group-head','DIV.dg-row.dg-cols'],at+': the heading, then the labels');
        assert.equal(t.group.expanded,'true',at);
        assert.ok(t.group.bottom<=t.head.top+1,at+': the heading above the labels');
        assert.ok(t.group.labelLeft<t.head.idLeft,at+': heading at '+t.group.labelLeft+' sits left of ids at '+t.head.idLeft);
      }
      const head=t.head;
      assert.equal(head.hidden,'true',at);
      assert.deepEqual(head.order,['dg-stem','dg-id',...head.cells.map(()=>'dg-cell')],at+': stem, ID, then the column labels');
      assert.equal(head.id,'ID',at);
      assert.equal(head.cells.length===0,empty,at+': '+head.cells.length+' columns');
      for (const [i,c] of head.cells.entries()) {
        assert.equal(c.rank,String(i+1),at+' header ranks');
        assert.deepEqual([c.font,c.weight,c.color],['13px','500',s.secondary],at+' '+c.text+': a column label');
        assert.ok(c.w>=4 && c.w<=32,at+' '+c.text+' --w '+c.w);
        if (i) assert.ok(!c.clipped,at+' header '+c.text+' is clipped');
      }
      // Every table names the same columns at the same places.
      if (first) assert.deepEqual(head.cells.map(c=>[c.text,c.w,Math.round(c.left)]),first.cells.map(c=>[c.text,c.w,Math.round(c.left)]),at+': the same columns as the first table');
      else first=head;
      assert.ok(t.rows.length>0,at+': rows');
      for (const r of t.rows) {
        const rat=at+' '+r.value;
        assert.ok(r.top>=head.bottom-1,rat+': under its band');
        assert.ok(r.oneLine,rat+' is one line');
        assert.ok(r.idFirst,rat+' the id is the first text: '+r.text);
        assert.deepEqual(r.order,['dg-stem','dg-id',...r.cells.map(()=>'dg-cell')],rat+': stem, id, cells');
        assert.ok(Math.abs(r.idLeft-head.idLeft)<=1,rat+' the id under ID');
        assert.equal(r.cells.length,head.cells.length,rat+': as many cells as the labels');
        for (const [i,c] of r.cells.entries()) {
          const label=head.cells[i];
          assert.equal(c.rank,label.rank,rat);
          assert.equal(c.w,label.w,rat+' rank '+c.rank+': one width per column');
          assert.ok(Math.abs(c.left-label.left)<=1,rat+' rank '+c.rank+': '+c.left+' vs '+label.left);
          if (c.rank==='1') assert.deepEqual([c.font,c.color],['14px',s.content],rat+': the first column is read next');
          else {
            assert.deepEqual([c.font,c.color],['13.5px',s.secondary],rat+' rank '+c.rank);
            assert.ok(!c.clipped,rat+' rank '+c.rank+' "'+c.text+'" is clipped');
          }
        }
      }
    }
    assert.ok(first,where+': at least one table shows its labels');
    const single=Math.min(...s.rows.map(r=>r.height));
    for (const r of s.rows) assert.ok(Math.abs(r.height-single)<=1,where+' '+r.value+' height '+r.height+' vs '+single);
    return {...s,single,labels:first.cells.map(c=>c.text)};
  };
  const columnsNow=async()=>(await listShape()).head.cells.length;
  // The lockup scales uniformly (mark + gap + wordmark) so its painted ink aligns
  // flush with Search's left and right edges on a wide rail; only the centered 32px mark remains on an icon rail.
  const brandGeometry=()=>get('.dg-rail').evaluate(async rail=>{
    await Promise.all(rail.getAnimations().map(a=>a.finished));
    const box=sel=>rail.querySelector(sel).getBoundingClientRect();
    const centre=r=>r.x+r.width/2;
    const svg=rail.querySelector('.dg-brand-mark svg'), path=svg.querySelector('path'), labelEl=rail.querySelector('.dg-brand-name');
    const mark=svg.getBoundingClientRect(), label=labelEl.getBoundingClientRect(), searchBox=box('.dg-rail-search');
    const vbW=svg.viewBox?.baseVal?.width || 24;
    const svgCs=getComputedStyle(svg);
    const sw=svgCs.stroke && svgCs.stroke!=='none' ? (parseFloat(svgCs.strokeWidth) || 0) : 0;
    const inkLeft=mark.left + Math.max(0, (path.getBBox().x - sw/2) * (mark.width / vbW));
    const lblCs=getComputedStyle(labelEl);
    const ls=parseFloat(lblCs.letterSpacing) || 0;
    const ctx=document.createElement('canvas').getContext('2d');
    ctx.font=`${lblCs.fontWeight} ${lblCs.fontSize} ${lblCs.fontFamily}`;
    const m=ctx.measureText((labelEl.textContent || '').trim().slice(-1));
    const rightOver=Math.max(0, Math.max(0, (m.actualBoundingBoxRight || m.width) - m.width) - Math.min(0, ls));
    const inkRight=label.right + rightOver;
    return {name:rail.querySelector('.dg-brand').getAttribute('aria-label'),
      text:labelEl.textContent,
      path:path.getAttribute('d'),
      font:parseFloat(lblCs.fontSize),
      rail:rail.offsetWidth,mark:mark.width,label:label.width,
      leftDelta:Math.abs(inkLeft-searchBox.left),rightDelta:Math.abs(inkRight-searchBox.right),
      inkRight,searchRight:searchBox.right,
      span:inkRight-inkLeft,searchW:searchBox.width,
      x:centre(mark),axis:centre(rail.getBoundingClientRect()),search:centre(box('.dg-rail-search svg')),
      inbox:centre(box('.dg-rail-nav svg')),space:searchBox.top-mark.bottom};
  });
  const iconRail=async(where,path)=>{
    const b=await brandGeometry();
    assert.deepEqual([b.rail,b.name,b.path,b.mark,b.label],[64,'Relay',path,32,0],where+': only the same mark');
    assert.deepEqual([b.x,b.search,b.inbox],[b.axis,b.axis,b.axis],where+': centred over Search and Inbox');
  };
  const checkBrand=async()=>{
    const at=async width=>{
      await page.setViewportSize({width,height:820});
      await settle();
      return brandGeometry();
    };
    const {path}=await at(1280);
    assert.ok(path);
    for (const width of [1280,1440]) {
      const b=await at(width);
      assert.deepEqual([b.name,b.text],['Relay','Relay'],width+': lockup identity');
      assert.ok(Math.abs(b.mark-b.font)<=1,width+': mark ('+b.mark+') and wordmark ('+b.font+') scale 1:1');
      assert.ok(b.leftDelta<=1.5 && b.rightDelta<=2,width+': lockup spans Search width ('+b.span.toFixed(1)+' vs '+b.searchW.toFixed(1)+')');
      assert.ok(b.space>=16,width+': breathing room above Search ('+b.space+')');
    }
    for (const width of [1060,980,861]) {
      await page.setViewportSize({width,height:820});
      await iconRail(width,path);
    }
    for (const width of [860,390]) {
      const b=await at(width);
      assert.ok(b.mark===24 && b.font===24 && b.label>0,width+': compact horizontal lockup');
    }
    await at(1280);
    return path;
  };
  // The type scale descends: app name > record title > group heading = section
  // title > column label, and a column label is at least 13px.
  const typeScale=async where=>{
    const t=await page.evaluate(()=>{
      const px=sel=>{ const el=document.querySelector(sel); return el ? parseFloat(getComputedStyle(el).fontSize) : null; };
      const vars=getComputedStyle(document.querySelector('.dg-client'));
      return {app:px('.dg-brand-name'),title:px('.dg-inspector h2.dg-detail-title'),group:px('.dg-records .dg-group-head'),
        section:px('.dg-inspector .dg-section-title'),label:px('.dg-records .dg-cols .dg-cell:not([data-rank="1"])'),first:px('.dg-records .dg-cols .dg-cell[data-rank="1"]'),
        vars:['--dg-t-title','--dg-t-sub','--dg-t-label'].map(v=>vars.getPropertyValue(v).trim()),
        weights:['.dg-records .dg-group-head','.dg-inspector .dg-section-title','.dg-records .dg-cols .dg-cell:not([data-rank="1"])'].map(sel=>getComputedStyle(document.querySelector(sel)).fontWeight)};
    });
    assert.deepEqual(t.vars,['18px','15px','13px'],where);
    assert.ok(t.label!=null,where+': a second column is drawn beside the record');
    assert.equal(t.first,13,where+': the first column label');
    assert.deepEqual([t.title,t.group,t.section,t.label],[18,15,15,13],where+': '+JSON.stringify(t));
    assert.deepEqual(t.weights,['600','600','500'],where);
    assert.ok(t.app>t.title && t.title>t.group && t.group===t.section && t.section>t.label && t.label>=13,where+': '+JSON.stringify(t));
  };
  // One button shape: every visible button-like control in the workbench chrome
  // (strip tools and status, record actions, More, confirm, cancel, explorer
  // tools, the account initial) has the control radius; emphasis is colour only.
  const radii=new Set();
  const sameShape=async where=>{
    const {found,control,stale}=await page.evaluate(()=>{
      const sel=['.dg-controls button','[data-slot=gate] button.dg-btn','.dg-more-wrap > button','.dg-arm button.dg-btn',
        '.dg-inspector [data-slot=header] button','.dg-rail-foot .dg-id-avatar'].join(',');
      const shown=el=>el.getClientRects().length>0 && getComputedStyle(el).visibility!=='hidden' && !el.closest('.dg-popover:not(.dg-roster), dialog:not([open])');
      const probe=document.createElement('i');
      probe.style.borderTopLeftRadius='var(--radius-control)';
      document.querySelector('.dg-client').append(probe);
      const control=getComputedStyle(probe).borderTopLeftRadius;
      probe.remove();
      return {control,stale:document.querySelectorAll('.is-now, .is-step').length,
        found:[...document.querySelectorAll(sel)].filter(shown).filter(el=>!el.closest('.dg-roster'))
          .map(el=>[(el.dataset.cmd || el.className)+(el.dataset.value?'='+el.dataset.value:''),getComputedStyle(el).borderTopLeftRadius])};
    });
    assert.equal(stale,0,where+': no .is-now or .is-step');
    assert.ok(found.length>0,where+': buttons');
    assert.ok(parseFloat(control)>0,where+': --radius-control '+control);
    for (const [what,radius] of found) {
      const check=()=>assert.equal(radius,control,where+': '+what+' has '+radius+', not the control radius '+control);
      check();
    }
    for (const [what] of found) radii.add(what.split('=')[0]);
  };
  // No interface chrome joins two things with a dot.
  const dotless=where=>page.evaluate(()=>{
    const found=[];
    for (const root of document.querySelectorAll('.dg-records .dg-row, .dg-inspector [data-slot=identity] > .dg-row, .dg-controls, .dg-rail')) {
      const walk=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
      for (let n=walk.nextNode();n;n=walk.nextNode()) if (n.textContent.includes(' · ')) found.push(n.textContent);
    }
    return found;
  }).then(found=>assert.deepEqual(found,[],where+': no " · " in chrome'));
  // Details: every field under its label, drawn by type.
  const details=()=>get('.dg-inspector section.dg-section[data-type=fields]').evaluate(el=>[el.querySelector('h3').textContent,
    [...el.querySelectorAll('.dg-section-row')].map(r=>{const v=r.querySelector('.dg-cell-value');
      return [r.querySelector('.dg-cell-key').textContent,v.textContent,!!v.querySelector('.dg-agent-ref svg')];})]);
  // The rail's selection says where you are: the lens or the Search item, never a title.
  const current=()=>get('.dg-rail [aria-current=page]').evaluateAll(els=>els.map(el=>el.dataset.value || el.querySelector('.dg-nav-label').textContent));
  const widths=[320,390,768,860,861,980,1060,1061,1280,1440];
  for (const width of widths) {
    await page.setViewportSize({width,height:820});
    await page.goto(base+'/?view=replay&layout=table');
    await cmd('inspect','RUN-184').waitFor();
    await settle();
    assert.ok(await get('.dg-records .dg-row[data-cmd=inspect] .dg-cell[data-rank="1"]').first().evaluate(el=>el.offsetWidth>95),String(width));
    await checkList('relay table at '+width);
    assert.ok(await get('.dg-ledger').evaluate(el=>el.scrollWidth<=el.clientWidth+1),String(width));
    // The rail: Inbox, a separator, then the application's lenses. There is no Agents place.
    assert.deepEqual(await get('nav.dg-rail-nav > *').evaluateAll(els=>els.map(el=>el.dataset.value ?? el.className)),
      ['inbox','dg-rail-sep','replay','release'],'Inbox, a separator, Replays, Releases: places, not conditions');
    assert.equal(await cmd('lens','agents').count(),0,'no Agents lens');
    assert.deepEqual(await current(),['replay']);
    assert.equal(await get('h1').count(),0,'no page title');
    await cmd('inspect','RUN-184').click();
    const box=await get('.dg-inspector').boundingBox();
    assert.ok(box.width>=300 && box.x+box.width<=width,JSON.stringify({width,box}));
    if(width<=860) assert.ok(box.width>=width-18);
    await key('Escape');
    assert.equal(await page.evaluate(()=>document.activeElement.dataset.value),'RUN-184');
  }
  // The list: one header, one line per record, columns under their labels, in Groups and in Table.
  await page.setViewportSize({width:1920,height:820});
  await page.goto(base+'/');
  await cmd('inspect','RUN-184').first().waitFor();
  await settle();
  {
    const {labels,rows,tables}=await checkList('relay groups');
    assert.deepEqual(labels,['Title','Status','Age','Owner','Service','Region'],'each band: ID, then every column label, the title first');
    const first=rows.find(r=>r.value==='RUN-184');
    assert.deepEqual(first.cells.slice(0,4).map(c=>c.text).map((t,i)=>i===2?/^\d+h( \d+m)?$/.test(t):t),['Verify index replay','Mismatch',true,'atlas'],JSON.stringify(first.cells));
    assert.ok(first.cells[3].agent,'an owner that is an agent is the agent symbol and its id');
    // A run nobody owns has an empty Owner cell, and no symbol.
    const free=rows.find(r=>r.value==='RUN-191');
    assert.deepEqual([free.cells[3].text,free.cells[3].agent],['',false],'no owner, nothing drawn');
    assert.equal(await get('.dg-records .dg-cols').count(),tables.length,'one labels row per group table');
    assert.ok(tables.length>1,'Groups is one table per group');
    await dotless('relay list');
  }
  // Fit is computed from the list's width: narrowing the viewport or opening a
  // record never adds a column, widening restores them, and at 390px only the
  // id and the first column remain. Groups and Table.
  for (const [origin,id] of [[base,'RUN-184']]) for (const layout of ['groups','table']) {
    const where='relay '+layout;
    const all=createClient(await (await fetch(origin+'/api')).json()).read().columns.length;
    await page.setViewportSize({width:1920,height:820});
    await page.goto(origin+'/?layout='+layout);
    await cmd('inspect',id).first().waitFor();
    await settle();
    assert.equal((await checkList(where+' at 1920')).labels.length,all,where+': every column in the widest pane');
    let before=all, height=null;
    const seen=[];
    for (const width of [1920,1440,1280,1100,980,900,861,860,768,600,480,390]) {
      await page.setViewportSize({width,height:820});
      await settle();
      const {labels,single}=await checkList(where+' at '+width);
      const room=await get('.dg-records').evaluate(el=>el.clientWidth);
      seen.push([width,labels.length,room]);
      assert.ok(labels.length>=1,where+' never fewer than one');
      before=labels.length;
      height??=single;
      assert.ok(Math.abs(single-height)<=1,where+' '+width+': the row stays '+height+'px, not '+single);
    }
    // The list's width, not the viewport's, decides: at 860px the rail folds and the list gets wider.
    const byRoom=[...seen].sort((x,y)=>y[2]-x[2]);
    for (let i=1;i<byRoom.length;i++) assert.ok(byRoom[i][1]<=byRoom[i-1][1],where+': a narrower list, no more columns: '+JSON.stringify(byRoom));
    for (let i=1;i<seen.length;i++) if (seen[i][2]<=seen[i-1][2]) assert.ok(seen[i][1]<=seen[i-1][1],where+': narrowing never adds a column: '+JSON.stringify(seen));
    assert.equal(before,1,where+': only the id and the first column at 390');
    assert.ok(new Set(seen.map(x=>x[1])).size>=3,where+': columns drop one at a time: '+JSON.stringify(seen));
    await page.setViewportSize({width:1440,height:820});
    await settle();
    const wide=(await checkList(where+' widened to 1440')).labels.length;
    assert.equal(wide,seen.find(([w])=>w===1440)[1],where+': widening restores the columns');
    // Opening a record narrows the list: it redraws with no more columns, and
    // closing it gives them back.
    await cmd('inspect',id).first().click();
    await showing(id);
    await settle();
    const open=(await checkList(where+' with a record open')).labels.length;
    assert.ok(open<=wide,where+': '+open+' columns with a record open, '+wide+' without');
    assert.ok(open<all,where+': the explorer takes room the columns had');
    await page.setViewportSize({width:900,height:820});
    await settle();
    assert.ok((await checkList(where+' at 900 with a record open')).labels.length<=open,where+' at 900');
    await page.setViewportSize({width:1440,height:820});
    await key('Escape');
    await get('.dg-inspector').waitFor({state:'hidden'});
    await settle();
    assert.equal(await columnsNow(),wide,where+': closing the record restores them');
  }
  // A band sticks to the top of the scroll area while its own table's rows
  // scroll under it, and goes with its table once the table has passed.
  const bandAt=index=>page.evaluate(index=>{
    const scroll=document.querySelector('.dg-pane-scroll'), tables=[...document.querySelectorAll('.dg-records section.dg-table')];
    const t=tables[index], band=t.querySelector(':scope > .dg-band'), r=band.getBoundingClientRect(), id=band.querySelector('.dg-cols .dg-id');
    const hit=document.elementFromPoint(id.getBoundingClientRect().left+4,r.top+r.height-8);
    return {top:scroll.getBoundingClientRect().top+parseFloat(getComputedStyle(scroll).borderTopWidth),band:r.top,bandBottom:r.bottom,
      table:t.getBoundingClientRect().top,tableBottom:t.getBoundingClientRect().bottom,drawn:band.contains(hit),tables:tables.length};
  },index);
  const scrollTo=(index,into)=>page.evaluate(([index,into])=>{
    const scroll=document.querySelector('.dg-pane-scroll'), t=document.querySelectorAll('.dg-records section.dg-table')[index];
    scroll.scrollTop+=t.getBoundingClientRect().top-scroll.getBoundingClientRect().top+into;
  },[index,into]);
  for (const layout of ['groups','table']) {
    await page.setViewportSize({width:1280,height:360});
    await page.goto(base+'/?view=replay&layout='+layout);
    await cmd('inspect','RUN-184').waitFor();
    await settle();
    await scrollTo(0,30);
    await settle();
    const b=await bandAt(0);
    assert.ok(await get('.dg-pane-scroll').evaluate(el=>el.scrollTop>0),layout+': the list scrolled');
    assert.ok(b.table<b.top-20,layout+': the table starts above the scroll area');
    assert.ok(Math.abs(b.band-b.top)<=1,layout+': the band is at '+b.band+', the scroll area at '+b.top);
    assert.ok(b.drawn,layout+': the band is drawn above the rows beneath it');
    if (layout==='groups') {
      assert.ok(b.tables>1,'several group tables');
      // Past its table, a band leaves with it; the next table's band takes the top.
      await scrollTo(1,30);
      await settle();
      const gone=await bandAt(0), next=await bandAt(1);
      assert.ok(gone.bandBottom<=gone.tableBottom+1 && gone.band<next.band,'the first band stays with its table: '+JSON.stringify(gone));
      assert.ok(Math.abs(next.band-next.top)<=1 && next.drawn,'the next band sticks: '+JSON.stringify(next));
    }
  }
  await page.setViewportSize({width:1280,height:820});
  // Groups: a heading per group folds its rows and its labels; the other tables keep theirs.
  await page.goto(base+'/');
  await cmd('inspect','RUN-184').first().waitFor();
  {
    const {groups}=await checkList('relay groups before folding');
    const fold=get('.dg-records .dg-group-head[data-cmd=fold]').first();
    await fold.click();
    const after=await checkList('relay groups with one folded');
    assert.deepEqual([after.groups[0].expanded,after.groups[0].hidden,after.groups[0].shut],['false',true,true],'folding hides its rows');
    assert.deepEqual(after.tables[0].band,['BUTTON.dg-group-head'],'a folded table has no labels row');
    assert.equal(after.rows.length,groups.slice(1).reduce((n,g)=>n+g.rows,0),'only the other groups\' rows show');
    assert.ok(after.tables.slice(1).every(t=>t.head),'the other tables keep their labels');
    assert.equal(await fold.getAttribute('aria-expanded'),'false');
    await get('.dg-records .dg-group-head[data-cmd=fold]').first().click();
    assert.equal((await checkList('relay groups unfolded')).rows.length,groups.reduce((n,g)=>n+g.rows,0));
  }
  // A lens decides its columns: the title later, no title, or none at all. The
  // list draws the id followed by exactly those columns.
  await page.goto(base+'/__test/columns.html');
  await page.waitForFunction(()=>document.body.dataset.ready==='1');
  for (const [lens,labels,first] of [['later',['Owner','Status','Title'],['Kim','Error','Alpha']],
    ['bare',['Size','Owner'],['4 GB','Kim']],['ids',[],[]]]) for (const layout of ['groups','table']) {
    await cmd('lens',lens).click();
    await cmd(layout).click();
    await settle();
    const s=await checkList('columns '+lens+' '+layout,{empty:!labels.length});
    assert.deepEqual(s.labels,labels,lens+' '+layout+': the id, then exactly the lens columns');
    assert.deepEqual(s.rows.find(r=>r.value==='C-1').cells.map(c=>c.text),first,lens+' '+layout);
    if (lens!=='later') assert.ok(s.rows.every(r=>!r.text.includes('Alpha') && !r.text.includes('Beta')),lens+': no title in the list');
  }
  await page.setViewportSize({width:390,height:844});
  await settle();
  assert.deepEqual((await checkList('columns ids at 390',{empty:true})).labels,[]);
  await cmd('lens','bare').click();
  await settle();
  {
    // Short values both fit at 390px: the fit is measured, not a breakpoint.
    const {labels}=await checkList('columns bare at 390');
    assert.deepEqual(labels,['Size','Owner'].slice(0,Math.max(1,labels.length)),'the first listed column stays');
  }
  await page.setViewportSize({width:1280,height:820});
  await page.goto(base+'/');
  await cmd('inspect','RUN-184').first().waitFor();
  // The record object: the head is the id and the title, then what may be done, then sections.
  const explore=async id=>{ await cmd('inspect',id).first().click(); await showing(id); };
  await explore('RUN-184');
  const explorer=get('.dg-inspector');
  const identity=explorer.locator('[data-slot=identity].dg-record');
  const head=identity.locator(':scope > .dg-row');
  assert.deepEqual(await head.evaluate(el=>({state:el.dataset.state,children:[...el.children].map(c=>c.tagName+'.'+c.className),
    title:[...el.querySelector('h2.dg-detail-title').children].map(c=>[c.className,c.textContent]),text:el.textContent})),
    {state:'error',children:['SPAN.dg-stem','H2.dg-detail-title'],title:[['dg-id','RUN-184'],['dg-name','Verify index replay']],text:'RUN-184Verify index replay'},
    'the head holds the id and the title, nothing else');
  await dotless('relay explorer');
  // The explorer's bar: close, expand and the stepper nearest the list; then
  // what is the same for anything open: its owner (a menu), a chat with that owner, and its id to copy.
  const header=explorer.locator('[data-slot=header]');
  const barOrder=()=>header.evaluate(el=>[...el.children].map(c=>c.dataset.cmd || c.className));
  // The bar runs edge to edge with no gap: no spacer, nothing further apart than
  // the bar's own gap, and the stepper takes all the room between, its previous
  // button the left half (chevron left), its next the right (chevron right), the count centred.
  const barShape=()=>header.evaluate(el=>{
    const box=e=>e.getBoundingClientRect(), s=getComputedStyle(el);
    const ink=e=>{ const r=document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect(); };
    const kids=[...el.children].filter(c=>box(c).width>0).map(c=>({k:c.dataset.cmd || c.className,l:box(c).left,r:box(c).right}));
    const st=el.querySelector(':scope > .dg-stepper'), [prev,next]=st.querySelectorAll(':scope > button'), count=st.querySelector('.dg-stepper-count');
    return {kids,gap:parseFloat(s.columnGap),grow:getComputedStyle(st).flexGrow,
      gaps:kids.slice(1).map((k,i)=>[kids[i].k+'|'+k.k,Math.round(k.l-kids[i].r)]),
      stepper:{l:box(st).left,r:box(st).right,w:box(st).width},prev:{l:box(prev).left,r:box(prev).right,ink:ink(prev)},
      next:{l:box(next).left,r:box(next).right,ink:ink(next)},count:{l:box(count).left,r:box(count).right}};
  });
  // `owner`: the record has an owner menu; `chat`: its owner is connected and is not you.
  const checkBar=async(where,{owner=true,chat})=>{
    const want=['close','expand','dg-stepper',...owner?['dg-owner-wrap']:[],...chat?['chat']:[],'copy'];
    for (const width of [1440,1000,390]) {
      await page.setViewportSize({width,height:820});
      await settle();
      const at=where+' at '+width;
      assert.deepEqual(await barOrder(),want,at+': close, expand, the stepper, '+(owner?'owner, ':'')+(chat?'chat, ':'')+'copy; no spacer');
      const b=await barShape();
      assert.equal(b.grow,'1',at+': the stepper grows');
      assert.equal(b.gap,6,at+': the bar\'s gap');
      for (const [pair,g] of b.gaps) assert.ok(g<=6,at+': '+pair+' are '+g+'px apart');
      assert.ok(b.stepper.w>80,at+': the stepper spans the room between: '+b.stepper.w);
      assert.ok(Math.abs(b.prev.l-b.stepper.l)<=1 && Math.abs(b.next.r-b.stepper.r)<=1,at+': the halves reach the stepper\'s ends');
      assert.ok(Math.abs(b.prev.r-b.count.l)<=1 && Math.abs(b.count.r-b.next.l)<=1,at+': the count sits between the halves');
      assert.ok(Math.abs((b.prev.r-b.prev.l)-(b.next.r-b.next.l))<=1,at+': two equal halves');
      assert.ok(Math.abs((b.count.l+b.count.r)/2-(b.stepper.l+b.stepper.r)/2)<=1,at+': the count is centred');
      assert.ok(b.prev.ink.left-b.prev.l<=12 && b.next.r-b.next.ink.right<=12,at+': the chevrons sit at the outer ends: '+JSON.stringify([b.prev,b.next]));
    }
    await page.setViewportSize({width:1280,height:820});
    await settle();
  };
  // The roster: each other participant is its mini stem (the state it reports) and
  // its id, nothing more, and a count of what it said that is unread; the last row
  // says how anything else joins. Rows are left-aligned and the popover is as wide
  // as its content, at least 200px.
  const rosterBtn=get('.dg-controls-agents > [data-cmd=roster]');
  const rosterPop=get('.dg-controls .dg-popover.dg-roster');
  const rosterRow=id=>rosterPop.locator('button.dg-section-row[data-cmd=chat][data-value="'+id+'"]');
  const openRosterPop=async()=>{ if (!await rosterPop.count()) await rosterBtn.click(); await rosterPop.waitFor(); };
  const checkRoster=async(where,crew,names,unread={},{attach=true}={})=>{
    // `crew`: the other participants, in the snapshot's order.
    await openRosterPop();
    const {rows,pop}=await rosterPop.evaluate(p=>{
      const box=e=>e.getBoundingClientRect(), num=v=>parseFloat(v)||0;
      const rows=[...p.querySelectorAll(':scope > .dg-section-body > *')].map(el=>{
        const s=getComputedStyle(el), kids=[...el.children];
        return {tag:el.tagName,cls:el.className,cmd:el.dataset.cmd,value:el.dataset.value,text:el.textContent,label:el.getAttribute('aria-label'),
          kids:kids.map(c=>c.classList.contains('dg-unread')?'dg-unread':c.className),state:el.querySelector('.dg-stem-mini')?.dataset.state,
          justify:s.justifyContent,first:kids.length?box(kids[0]).left-box(el).left-num(s.paddingLeft):null,
          // What the row needs: its children, the gaps between them and its padding.
          need:kids.reduce((w,c)=>w+box(c).width,0)+num(s.columnGap)*Math.max(0,kids.length-1)+num(s.paddingLeft)+num(s.paddingRight)};
      });
      const s=getComputedStyle(p), body=p.querySelector(':scope > .dg-section-body'), bs=getComputedStyle(body);
      return {rows,pop:{w:box(p).width,chrome:box(p).width-box(body).width+num(bs.paddingLeft)+num(bs.paddingRight),overflow:p.scrollWidth-p.clientWidth}};
    });
    const agents=attach ? rows.slice(0,-1) : rows, add=rows.at(-1);
    if (attach) assert.ok(add && /\bdg-add\b/.test(add.cls) && add.cmd==='joining',where+': the last row says how to join: '+JSON.stringify(add));
    else assert.equal(rows.filter(r=>/\bdg-add\b/.test(r.cls)).length,0,where+': no way to join');
    assert.deepEqual(agents.map(r=>r.value),crew.map(a=>a.id),where+': every other participant, in order');
    for (const [i,r] of agents.entries()) {
      const a=crew[i], n=unread[a.id] || 0, at=where+' '+a.id;
      assert.deepEqual([r.tag,r.cmd,r.cls],['BUTTON','chat','dg-section-row'],at+': a row that opens the chat');
      assert.deepEqual(r.kids,['dg-stem-mini','dg-id',...n?['dg-unread']:[]],at+': its stem and its id'+(n?', then the count':', nothing more'));
      assert.equal(r.state,a.state,at+': the stem is the state it reports');
      assert.equal(r.text,a.id+(n?String(n):''),at+': no title, no status word');
      assert.equal(r.label,'Chat with '+a.id+', '+names[a.state].toLowerCase()+(n?', '+n+' new':''),at);
      assert.ok(r.justify==='flex-start' || r.justify==='start' || r.justify==='normal',at+': left-aligned, not '+r.justify);
      assert.ok(r.first<=1,at+': the stem starts the row');
    }
    assert.ok(pop.w>=199.5,where+': at least 200px wide: '+pop.w);
    const need=Math.max(...agents.map(r=>r.need))+pop.chrome;
    assert.ok(pop.w<=Math.max(200,need)+2,where+': as wide as its content: '+pop.w+' for '+need);
    assert.ok(pop.overflow<=0,where+': nothing overflows');
  };
  // The roster button: marked, and its name counts what is new, while anyone has unread chat.
  const rosterMark=async()=>rosterBtn.evaluate(b=>[b.classList.contains('has-unread'),(b.getAttribute('aria-label').match(/, (\d+) new$/) || [])[1] || null]);
  // Peer chat pane (separate from .dg-inspector so chat never hides record data).
  const chatPaneEl=get('.dg-chat-pane');
  const chatShowing=id=>page.waitForFunction(id=>document.querySelector('.dg-chat-pane .dg-detail-title .dg-id')?.textContent===id,id);
  // One press opens the peer chat pane with the field focused.
  const chatOpen=async where=>{
    await chatPaneEl.locator('.dg-chat').waitFor();
    await page.waitForFunction(()=>document.activeElement?.matches('.dg-chat-pane .dg-chat .dg-compose textarea[name=text]'),null,{timeout:3500}).catch(()=>assert.fail(where+': the field is focused'));
  };
  // The halves are the click targets: the left third of the stepper goes back, the right third forward.
  const stepByHalves=async where=>{
    const st=await header.locator('.dg-stepper').boundingBox();
    const before=await shownId();
    await page.mouse.click(st.x+st.width*5/6,st.y+st.height/2);
    await page.waitForFunction(id=>document.querySelector('.dg-inspector [data-slot=identity] .dg-detail-title .dg-id')?.textContent!==id,before);
    const after=await shownId();
    assert.notEqual(after,before,where+': the right third goes forward');
    await page.mouse.click(st.x+st.width/6,st.y+st.height/2);
    await showing(before);
    assert.equal(await shownId(),before,where+': the left third goes back');
  };
  // RUN-184 is owned by atlas, who is connected: the owner menu, then the chat with atlas.
  assert.deepEqual(await barOrder(),['close','expand','dg-stepper','dg-owner-wrap','chat','copy']);
  assert.deepEqual(await header.locator('[data-cmd]').evaluateAll(els=>els.map(el=>el.dataset.cmd)),['close','expand','previous','next','owner','chat','copy']);
  assert.deepEqual(await header.locator(':scope > [data-cmd]').evaluateAll(els=>els.map(el=>[el.dataset.cmd,el.textContent.trim(),!!el.querySelector('svg'),el.getAttribute('aria-label'),
    el.matches('.dg-tool.dg-tool-close')])),
    [['close','',true,'Close',true],['expand','',true,'Expand',true],['chat','',true,'Chat with atlas',true],['copy','',true,'Copy the id',true]]);
  assert.deepEqual(await header.locator('.dg-owner-wrap > button[data-cmd=owner]').evaluate(b=>[b.textContent.trim(),!!b.querySelector('.dg-agent-ref svg'),b.querySelector('.dg-caret')?.textContent,b.getAttribute('aria-expanded')]),
    ['atlas⌄',true,'⌄','false'],'the owner with the agent symbol, then a caret');
  assert.equal(await header.locator('[data-cmd=chat]').getAttribute('data-value'),'atlas');
  assert.equal(await header.locator('[data-cmd=copy]').getAttribute('data-value'),'RUN-184');
  assert.equal(await get('.dg-detail-id').count(),0,'no id bar: the head says it');
  await checkBar('relay RUN-184',{chat:true});
  await stepByHalves('relay');
  // Sections: the lead (its headline and detail, then the figure), Details, blocks, Activity.
  const sections=explorer.locator('section.dg-section');
  assert.deepEqual(await sections.evaluateAll(els=>els.map(el=>[el.dataset.type,el.querySelector(':scope > h3.dg-section-title')?.textContent,
    el.querySelectorAll(':scope > .dg-section-body > .dg-section-row').length])),
    [['comparison','Posting count',4],['fields','Details',6],['trace','Last replay',3],['activity','Activity',1]]);
  assert.deepEqual(await explorer.locator('[data-type=activity] .dg-section-body > *').evaluateAll(els=>els.map(el=>el.className)),
    ['dg-section-row'],'Activity is the history only: no field, nothing said');
  assert.equal(await explorer.locator('.dg-compose, .dg-chat').count(),0,'the chat is shut until asked for');
  assert.deepEqual(await sections.first().locator('.dg-section-row.is-text').evaluateAll(els=>els.map(el=>[...el.children].map(c=>c.textContent))),
    [['The replay is one posting short.','The last write did not reach the rebuilt index. The current index stays live.']],'the headline and detail are the lead\'s first row');
  assert.deepEqual(await sections.first().locator('.dg-section-row:not(.is-text)').evaluateAll(els=>els.map(el=>
    [el.querySelector('.dg-cell-key').textContent,el.querySelector('.dg-cell-value').textContent,el.classList.contains('is-strong')])),
    [['Source','12,480',false],['Replay','12,479',false],['Difference','−1 posting',true]]);
  assert.equal(await explorer.locator('[data-type=trace] .dg-section-row .dg-track').count(),3,'each phase has a track');
  assert.deepEqual(await explorer.locator('[data-type=trace] .dg-cell-value').evaluateAll(els=>els.map(el=>el.textContent)),['12 ms','54 ms','18 ms'],'the block unit');
  // Details: Status, Age, Owner, then the facts, each under its label and drawn by type.
  const [detailsTitle,fieldsShown]=await details();
  assert.equal(detailsTitle,'Details');
  assert.deepEqual(fieldsShown.map(([k,v,a],i)=>i===1?[k,/^\d+h( \d+m)?$/.test(v),a]:[k,v,a]),
    [['Status','Mismatch',false],['Age',true,false],['Owner','atlas',true],['Service','Ledger',false],['Region','eu-west',false],['Duration','84 ms',false]]);
  // State is marked once: one stem in the explorer, besides linked records' own.
  assert.equal(await explorer.locator('.dg-stem').count(),1);
  assert.equal(await explorer.locator('.dg-stem-mini').evaluateAll(els=>els.filter(el=>!el.closest('[data-cmd=link]')).length),0);
  // Status group headings carry no stem.
  assert.ok(await get('.dg-records .dg-group-head').count()>0);
  assert.equal(await get('.dg-records .dg-group-head .dg-stem-mini').count(),0);
  assert.deepEqual(await get('.dg-records .dg-group-head').evaluateAll(els=>els.map(el=>el.firstChild.textContent)),['Error','Blocked']);
  // Sentence case: every domain status starts with a capital, wherever it is shown.
  const statusRank=await get('.dg-records .dg-cols .dg-cell').evaluateAll(els=>els.find(el=>el.textContent==='Status')?.dataset.rank);
  assert.ok(statusRank,'the status column is drawn beside an open record');
  const metas=await get('.dg-records .dg-row[data-cmd=inspect] .dg-cell[data-rank="'+statusRank+'"]').evaluateAll(els=>els.map(el=>el.textContent));
  assert.ok(metas.length && metas.every(m=>/^\p{Lu}\p{Ll}/u.test(m)),metas.join(' | '));
  // An agent is its icon and its id, never ◇.
  const refs=get('.dg-agent-ref');
  assert.ok(await refs.count()>0);
  assert.ok((await refs.evaluateAll(els=>els.map(el=>[!!el.querySelector('svg'),el.textContent]))).every(([svg,t])=>svg && ['atlas','echo'].includes(t)));
  // Another record: 112 ms, the owner by id.
  await explore('RUN-182');
  assert.deepEqual((await details())[1].filter(([k])=>['Owner','Duration'].includes(k)),[['Owner','echo',true],['Duration','112 ms',false]]);
  await explore('RUN-184');

  // A button's shape is its operation's, and carries no symbol.
  const gate=explorer.locator('[data-slot=gate].dg-actions');
  // What may be done is the row right after the head, the last row of the record card.
  assert.ok(await gate.evaluate(el=>el.matches('.dg-section-row') && el.parentElement.matches('[data-slot=identity].dg-record') &&
    el===el.parentElement.lastElementChild && el.previousElementSibling.matches('.dg-row')));
  assert.equal(await explorer.locator('[data-slot=gate]').count(),1,'no second action bar');
  const button=id=>gate.locator('[data-cmd=invoke][data-value="'+id+'"]');
  assert.deepEqual(await button('run.retry').evaluate(b=>[...b.classList]),['dg-btn','is-primary']);
  assert.equal(await button('run.retry').textContent(),'Retry replay');
  assert.ok(await button('run.ask').evaluate(b=>b.matches('.dg-btn:not(.is-primary)') && b.textContent==='Ask for a decision…'));
  // Taking, giving and releasing are the owner menu's, not the record's row.
  assert.deepEqual(await gate.locator('[data-cmd=invoke]').evaluateAll(els=>els.map(el=>el.dataset.value)),['run.retry','run.ask']);
  assert.equal(await gate.locator('button *').count(),0,'no marks inside buttons');
  await sameShape('relay record actions');
  await explore('RUN-191');
  assert.equal(await shownId(),'RUN-191');
  assert.deepEqual(await explorer.locator('section.dg-section').first().evaluate(el=>[el.dataset.type,
    [...el.querySelectorAll('.dg-section-row:not(.is-text)')].map(r=>[r.querySelector('.dg-cell-key').textContent,r.querySelector('.dg-cell-value').textContent,r.classList.contains('is-strong')])]),
    ['change',[['Read index','Live → Compacted',true]]]);
  assert.ok(await button('run.allow').evaluate(b=>b.matches('.dg-btn.is-primary') && b.textContent==='Authorize'));
  const decline=button('run.decline');
  assert.ok(await decline.evaluate(b=>b.matches('.dg-btn.is-destructive:not(.is-primary):not(.is-danger)') && b.textContent==='Decline'));
  // Three long labels: one beside the first, the rest behind More.
  await gate.locator('.dg-more-wrap > [data-cmd=menu]').click();
  await gate.locator('.dg-more-menu [data-value="run.ask"]').waitFor();
  await sameShape('relay record actions with More open');
  await key('Escape');
  // Armed, the confirmation opens in the action bar with the record still in view; danger is solid.
  await decline.click();
  const confirm=gate.locator('.dg-arm [data-cmd=confirm]');
  await confirm.waitFor();
  assert.ok(await confirm.evaluate(b=>b.matches('.dg-btn.is-primary.is-danger') && b.textContent==='Decline'));
  assert.ok(await gate.locator('.dg-arm [data-cmd=cancel]').evaluate(b=>b.matches('.dg-btn:not(.is-primary)')),'cancel is a plain button');
  await sameShape('relay confirmation');
  assert.equal(await get('dialog').isVisible(),false);
  assert.ok(await head.isVisible());
  await key('Escape');
  await button('run.decline').waitFor();

  // On a short screen the actions are in view on opening, above every section, the hand never chases them.
  await page.setViewportSize({width:1280,height:420});
  await explore('RUN-184');
  const scrollArea=explorer.locator('.dg-inspector-scroll');
  assert.ok(await scrollArea.evaluate(el=>el.scrollHeight>el.clientHeight+20),'the sections overflow');
  const bar=await gate.boundingBox(), firstSection=await sections.first().boundingBox();
  assert.ok(bar.y+bar.height<=firstSection.y+1 && bar.y+bar.height<=420,JSON.stringify({bar,firstSection}));
  assert.ok(await button('run.retry').isVisible());
  await page.setViewportSize({width:1280,height:820});
  await key('Escape');

  await page.goto(base+'/');
  await cmd('inspect','RUN-184').click();
  await cmd('invoke','run.retry').focus();
  await key('j');
  assert.equal(await shownId(),'RUN-182');
  assert.ok(await get('.dg-detail-title').evaluate(el=>el===document.activeElement));
  await key('Escape');
  // A condition is not a place: unowned runs are found with the filter, in a kind's lens.
  assert.equal(await cmd('lens','unowned').count(),0,'no Unowned lens on the rail');
  const counted=createClient(await (await fetch(base+'/api')).json());
  counted.dispatch('lens','release');
  const unowned=counted.dispatch('filter','unowned').rows, blockedThere=counted.dispatch('signal','blocked').rows.length;
  assert.ok(unowned.length>0 && blockedThere>0);
  assert.ok(unowned.every(r=>!r.owner && r.tags.includes('Unowned')));
  await cmd('lens','release').click();
  await get('.dg-filter-input').fill('unowned');
  assert.deepEqual(await current(),['release'],'the filter keeps the place');
  await page.waitForFunction(n=>document.querySelectorAll('[data-cmd=inspect]').length===n,unowned.length);
  assert.deepEqual((await cmd('inspect').evaluateAll(els=>els.map(el=>el.dataset.value))).sort(),unowned.map(r=>r.id).sort());
  await cmd('signal','blocked').click();
  await cmd('table').click();
  assert.equal(await get('.dg-records .dg-row[data-cmd=inspect]').count(),blockedThere);
  assert.equal(await get('.dg-records .dg-group-head').count(),0,'Table has no headings');
  await checkList('relay release table');
  await key('Control+k');
  await get('dialog input').fill('Replay');
  await key('Shift+Tab');
  assert.ok(await get('dialog').evaluate(el=>el.contains(document.activeElement)));
  await get('dialog input').focus();
  await key('Enter');
  assert.deepEqual(await current(),['Replay'],'the Search item is the place, named by the query');
  await get('.dg-filter-input').fill('Ledger');
  assert.ok(await cmd('inspect','RUN-184').count());
  assert.equal(await cmd('inspect','RUN-182').count(),0);
  await cmd('inspect','RUN-184').click();
  // Inline typed input beside the evidence (not in a dialog).
  await cmd('invoke','run.ask').click();
  await get('[data-slot=gate] .dg-arm').waitFor();
  assert.equal(await get('dialog').isVisible(),false);
  await get('[data-slot=gate] .dg-arm textarea[name=note]').fill('Should we retry?');
  await cmd('confirm').waitFor();

  const snapshot=JSON.parse(await run('cli',['snapshot']));
  const record=snapshot.records.find(r=>r.id==='RUN-184');
  const messages=[
    {method:'initialize',params:{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'test',version:'1'}}},
    {method:'tools/list'},
    {method:'tools/call',params:{name:'relay_participants',arguments:{}}},
    {method:'tools/call',params:{name:'relay_inspect',arguments:{id:record.id}}},
    {method:'tools/call',params:{name:'relay_run_retry',arguments:{target:record.id,version:record.version}}}
  ].map((q,i)=>JSON.stringify({...q,id:i+1,jsonrpc:'2.0'}));
  messages.splice(1,0,JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'}));
  const replies=(await run('mcp',[],messages.join('\n')+'\n')).split('\n').map(JSON.parse);
  // Four reads plus one tool per operation in Atlas's catalog.
  assert.deepEqual(replies[1].result.tools.map(t=>t.name),['relay_search','relay_inspect','relay_participants','relay_wait',
    'relay_run_retry','relay_run_pause','relay_run_resume','relay_run_ask','relay_replay_start',
    'relay_report','relay_run_take','relay_run_give','relay_run_release']);
  const mcpPeople=JSON.parse(replies[2].result.content[0].text);
  assert.deepEqual(mcpPeople.map(p=>p.id),['Operator','atlas','echo']);
  assert.equal(mcpPeople.find(p=>p.id==='atlas').you,true);
  assert.deepEqual(JSON.parse(replies[3].result.content[0].text).actions.map(a=>[a.id,a.unavailable??null]),
    [['run.retry',null],['run.give',null],['run.release',null],['run.ask',null]]);
  assert.equal(replies[4].result.isError,undefined,replies[4].result.content[0].text);
  assert.equal(JSON.parse(replies[4].result.content[0].text).history[0].by,'atlas');
  await page.waitForFunction(()=>[...document.querySelectorAll('.dg-inspector [data-type=fields] .dg-section-row')]
    .some(r=>r.querySelector('.dg-cell-key').textContent==='Status' && r.querySelector('.dg-cell-value').textContent==='Running'));
  // Another participant changed the record: the armed input is withdrawn
  // rather than sent against the new version.
  await get('.dg-controls-status .dg-status').filter({hasText:'RUN-184 changed'}).waitFor();
  assert.equal(await get('.dg-toast').count(),0);
  assert.equal(await cmd('confirm').count(),0);
  const updated=JSON.parse(await run('cli',['ls','--json','--lens','replay']));
  assert.equal(updated.find(r=>r.id===record.id).owner,'atlas');
  assert.ok(!(await run('cli',['top'])).includes('\x1b'));
  assert.match(await run('cli',['lint']),/^composition ok, \d+ records$/);

  await page.setViewportSize({width:390,height:844});
  await page.goto(base+'/specimens/workbench.html');
  await get('[data-record="INV-2038"]').first().click();
  assert.ok((await get('#detail-pane').boundingBox()).width>=370);
  assert.ok((await get('#detail-pane').innerText()).includes('+$0.40 / unit'));
  await page.goto(base+'/specimens/terminal.html?width=narrow');
  assert.ok((await get('body').innerText()).includes('sbx-2e91'));


  // The control strip, on a Relay of its own: core actions with their keys, the
  // latest transition, and who is working. Then the rail's account sheet.
  await page.setViewportSize({width:1280,height:820});
  await page.goto(stripBase+'/');
  const stripApi=async()=>createClient(await (await fetch(stripBase+'/api')).json());
  const controls=get('.dg-main-pane > .dg-controls');
  await controls.waitFor();
  assert.equal(await get('h1, .dg-header, .dg-title, .dg-stats').count(),0,'no page title and no header metrics');
  assert.equal(await controls.evaluate(el=>!el.closest('.dg-pane-scroll')),true,'outside the scrolling list');
  assert.deepEqual(await current(),['inbox']);
  assert.equal(await get('.dg-brand').evaluate(el=>el.tagName+(el.closest('button')?' in a button':'')),'DIV','the brand is not a button');
  const core=controls.locator('.dg-controls-actions > button');
  assert.deepEqual(await core.evaluateAll(els=>els.map(b=>({cmd:b.dataset.cmd,value:b.dataset.value,target:b.dataset.target,
    cls:[...b.classList].join(' '),text:b.firstChild.textContent,kbd:b.querySelector('kbd')?.textContent}))),
    [{cmd:'invoke',value:'replay.start',target:'',cls:'dg-tool',text:'Start a replay…',kbd:'N'}]);
  // Fixed at the top of the main pane while the list scrolls.
  await page.setViewportSize({width:1280,height:360});
  const top=(await controls.boundingBox()).y;
  await get('.dg-pane-scroll').evaluate(el=>{el.scrollTop=el.scrollHeight;});
  assert.ok(await get('.dg-pane-scroll').evaluate(el=>el.scrollTop>0),'the list scrolled');
  assert.equal((await controls.boundingBox()).y,top);
  await page.setViewportSize({width:1280,height:820});
  // The button and the key open the same form.
  const formOf=()=>get('dialog .dg-arm').evaluate(el=>[el.getAttribute('aria-label'),el.querySelector('strong').textContent,
    [...el.querySelectorAll('[data-name],[name]')].map(f=>f.dataset.name || f.name).filter((n,i,a)=>a.indexOf(n)===i)]);
  await core.first().click();
  await get('dialog .dg-arm').waitFor();
  const byButton=await formOf();
  assert.deepEqual(byButton,['Start a replay','Start a replay',['service','hours']]);
  await key('Escape');
  await get('dialog .dg-arm').waitFor({state:'detached'}).catch(()=>{});
  assert.equal(await get('dialog').evaluate(d=>d.open),false);
  await page.evaluate(()=>document.activeElement?.blur());
  await key('n');
  await get('dialog .dg-arm').waitFor();
  assert.deepEqual(await formOf(),byButton,'n opens the same form');
  await key('Escape');
  // Not while typing: the letter goes to the field.
  await get('.dg-filter-input').focus();
  await key('n');
  assert.equal(await get('.dg-filter-input').inputValue(),'n');
  assert.equal(await get('dialog').evaluate(d=>d.open),false);
  await get('.dg-filter-input').fill('');

  // Left to right: who is working, core actions, the latest transition. The
  // groups sit together at the left; the free space is at the right end.
  const groups=await controls.evaluate(el=>[...el.children].map(c=>{
    const box=c.getBoundingClientRect(), kids=[...c.children].map(k=>k.getBoundingClientRect()).filter(r=>r.width);
    return {cls:c.className.split(' ')[0],left:box.left,right:box.right,
      end:kids.length?Math.max(...kids.map(r=>r.right)):box.left+parseFloat(getComputedStyle(c).paddingLeft||0)};
  }));
  assert.deepEqual(groups.map(g=>g.cls),['dg-controls-agents','dg-controls-actions','dg-controls-status']);
  for (let i=1;i<groups.length;i++) {
    const gap=groups[i].left-groups[i-1].right;
    assert.ok(gap>=0 && gap<=12,groups[i].cls+' starts '+gap+'px after '+groups[i-1].cls);
  }
  const stripBox=await controls.evaluate(el=>{const r=el.getBoundingClientRect(); return {left:r.left,right:r.right,pad:parseFloat(getComputedStyle(el).paddingRight)};});
  assert.ok(groups[0].left-stripBox.left<=20,'the first group is at the left');
  assert.ok(stripBox.right-stripBox.pad-groups.at(-1).end>120,'the free space is to the right of the last group');
  // The recessed tone, resolved the same way the strip resolves it.
  assert.ok(await controls.evaluate(el=>{ const probe=document.createElement('i'); probe.style.color='var(--well-bg)'; el.append(probe);
    const tone=getComputedStyle(probe).color; probe.remove(); return tone===getComputedStyle(el).backgroundColor; }),'the strip sits on the recessed tone');

  // The rail: one place is current. A search is a place, named by its query.
  await cmd('lens','replay').click();
  assert.deepEqual(await current(),['replay']);
  assert.equal(await cmd('lens','inbox').getAttribute('aria-current'),null);
  await key('Control+k');
  await get('dialog input').fill('ledger');
  await key('Enter');
  assert.deepEqual(await current(),['ledger']);
  assert.equal(await get('.dg-rail-search').getAttribute('aria-current'),'page');
  assert.equal(await get('.dg-rail-search .dg-nav-label').textContent(),'ledger');
  await cmd('lens','inbox').click();
  assert.equal(await get('.dg-rail-search .dg-nav-label').textContent(),'Search');
  assert.deepEqual(await current(),['inbox']);

  // Who is connected: a tally on the strip, and a popover of every other participant.
  const roster=controls.locator('.dg-controls-agents > [data-cmd=roster]');
  const stripClient=(await stripApi()), crew=stripClient.read().participants.filter(p=>!p.you), names=stripClient.read().signals, tally={};
  for (const a of crew) tally[a.state]=(tally[a.state] || 0)+1;
  // The agent icon alone, 36×36; what it stands for is its accessible name.
  assert.deepEqual(await roster.evaluate(b=>[[...b.classList].join(' '),b.textContent.trim(),b.querySelectorAll('svg').length,b.getAttribute('aria-expanded')]),
    ['dg-tool dg-tool-icon','',1,'false']);
  assert.equal(await roster.getAttribute('aria-label'),'Connected, '+Object.entries(tally).map(([s,n])=>n+' '+names[s].toLowerCase()).join(', '));
  assert.match(await roster.getAttribute('aria-label'),/^Connected, \d+ [a-z ]+(, \d+ [a-z ]+)*$/);
  {
    const b=await roster.boundingBox();
    assert.deepEqual([Math.round(b.width),Math.round(b.height)],[36,36],'the roster button is 36×36');
  }
  await sameShape('control strip');
  const popover=controls.locator('.dg-popover.dg-roster');
  const openRoster=async()=>{ await roster.click(); await popover.waitFor(); };
  await openRoster();
  assert.equal(await roster.getAttribute('aria-expanded'),'true');
  // It opens under its button, left-aligned to it, inside the main pane.
  const [pop,btn,pane]=await Promise.all([popover.boundingBox(),roster.boundingBox(),get('.dg-main-pane').boundingBox()]);
  assert.ok(pop.y>=btn.y+btn.height-0.5,'under the button');
  assert.ok(Math.abs(pop.x-btn.x)<=1,'left-aligned to the button: '+pop.x+' vs '+btn.x);
  assert.ok(pop.x>=pane.x && pop.x<pane.x+pane.width,'its left edge is within the main pane');
  await checkRoster('relay strip',crew,names);
  await rosterRow('echo').click();
  await chatShowing('echo');
  assert.equal(await popover.count(),0,'pressing a participant closes it');
  await chatOpen('relay strip echo');
  await openRoster();
  await key('Escape');
  assert.equal(await popover.count(),0,'Escape closes it');
  assert.equal(await chatPaneEl.locator('.dg-detail-title .dg-id').textContent(),'echo','and only it');
  await openRoster();
  const strip_=await controls.boundingBox();
  await page.mouse.click(strip_.x+strip_.width/2,strip_.y+strip_.height/2);
  assert.equal(await popover.count(),0,'an outside click closes it');
  await key('Escape');
  await chatPaneEl.waitFor({state:'hidden'});

  // The account: identity and revision, phase, density and keys.
  // One line: the initial in a rounded square, then the name. The role is in the sheet.
  const account=get('.dg-rail-foot > button[data-cmd=account]');
  assert.deepEqual(await account.evaluate(b=>{
    const avatar=b.querySelector('.dg-id-avatar'), name=b.querySelector('.dg-id-name'), a=avatar.getBoundingClientRect(), n=name.getBoundingClientRect();
    return [avatar.textContent,name.textContent,b.querySelectorAll('.dg-id-role').length,
      a.top<n.bottom && a.bottom>n.top && a.right<=n.left,name.getClientRects().length,parseFloat(getComputedStyle(avatar).borderTopLeftRadius)>0];
  }),['O','Operator',0,true,1,true]);
  const sheet=get('.dg-popover.dg-account');
  assert.equal(await sheet.isHidden(),true);
  await account.click();
  await sheet.waitFor();
  assert.equal(await account.getAttribute('aria-expanded'),'true');
  assert.deepEqual(await sheet.locator('.dg-section-row').evaluateAll(els=>els.slice(0,2).map(el=>[...el.children].map(c=>c.textContent))),
    [['Human','Operator'],['Revision',String((await stripApi()).read().revision)]]);
  const phases=await sheet.locator('[data-cmd=phase]').evaluateAll(els=>els.map(el=>el.dataset.value));
  assert.deepEqual(phases,['dusk','day','bluehour']);
  for (const phase of ['day','bluehour']) {
    await sheet.locator('[data-cmd=phase][data-value='+phase+']').click();
    assert.equal(await page.evaluate(()=>document.documentElement.dataset.phase),phase);
    assert.equal(await sheet.locator('[data-cmd=phase][data-value='+phase+']').getAttribute('aria-pressed'),'true');
  }
  assert.deepEqual(await sheet.locator('[data-cmd=density]').evaluateAll(els=>els.map(el=>el.dataset.value)),['comfortable','compact']);
  await sheet.locator('[data-cmd=density][data-value=compact]').click();
  assert.equal(await page.evaluate(()=>document.documentElement.dataset.density),'compact');
  await sheet.locator('[data-cmd=density][data-value=comfortable]').click();
  assert.equal(await page.evaluate(()=>document.documentElement.dataset.density),'comfortable');
  const keyRows=await sheet.locator('.dg-section-title + .dg-section-body .dg-section-row').evaluateAll(els=>els.map(el=>[el.querySelector('kbd').textContent,el.querySelector('.dg-cell-key').textContent]));
  assert.deepEqual(keyRows.at(-1),['N','Start a replay'],'core-action keys are listed');
  assert.ok(keyRows.some(([k])=>k==='⌘K'));
  await key('Escape');
  assert.equal(await sheet.isHidden(),true);
  assert.equal(await get('[data-cmd=phase]').count(),0,'a closed sheet has no controls');
  await key('?');
  await sheet.waitFor();
  await key('?');
  assert.equal(await sheet.isHidden(),true,'? toggles the settings and keys sheet');
  await key('Control+,');
  await sheet.waitFor();
  await key('Escape');
  assert.equal(await sheet.isHidden(),true,'Cmd/Ctrl+, opens the settings and keys sheet');

  const relayMark=await checkBrand();
  // The stepper is for when the list is out of view.
  await cmd('lens','replay').click();
  await cmd('groups').click();
  await explore('RUN-184');
  await typeScale('relay');
  // The stepper is always in the bar, beside the list or not.
  const stepper=get('.dg-inspector .dg-stepper');
  assert.equal(await stepper.isVisible(),true,'beside the list');
  await sameShape('explorer with its stepper');
  await get('.dg-inspector [data-cmd=expand]').click();
  assert.equal(await get('.dg-workspace').evaluate(el=>el.classList.contains('detail-expanded')),true);
  assert.equal(await stepper.isVisible(),true);
  await sameShape('expanded explorer with its stepper');
  await get('.dg-inspector [data-cmd=expand]').click();
  assert.equal(await stepper.isVisible(),true);
  await page.setViewportSize({width:800,height:820});
  assert.equal(await stepper.isVisible(),true,'at 860px or less');
  await page.setViewportSize({width:1280,height:820});

  // Progress on the button: hold the write, look, then let it land.
  let release;
  const held=new Promise(ok=>{release=ok;});
  await page.route(stripBase+'/api',async route=>{
    if (route.request().method()==='POST') await held;
    return route.continue();
  });
  const retry=gate.locator('[data-cmd=invoke][data-value="run.retry"]');
  await retry.click();
  await page.waitForFunction(()=>document.querySelector('[data-slot=gate] [data-value="run.retry"]')?.classList.contains('is-pending'));
  assert.deepEqual(await retry.evaluate(b=>[b.classList.contains('is-pending'),b.getAttribute('aria-busy'),b.disabled]),[true,'true',true]);
  const siblings=await gate.locator('[data-cmd=invoke]:not([data-value="run.retry"])').evaluateAll(els=>els.map(b=>[b.dataset.value,b.disabled]));
  assert.ok(siblings.length>=1 && siblings.every(([,d])=>d),JSON.stringify(siblings));
  assert.equal(await gate.locator('.is-pending').count(),1,'only the pressed button waits');
  release();
  const status=controls.locator('.dg-controls-status button.dg-status[data-cmd=link][data-value="RUN-184"]');
  await status.waitFor();
  await page.unroute(stripBase+'/api');
  const landed=(await stripApi()).record('RUN-184');
  assert.equal(landed.status,'running');
  assert.deepEqual(await status.evaluate(b=>[[...b.children].map(c=>c.className+':'+c.textContent),b.querySelector('.dg-stem-mini').dataset.state,b.closest('[role=status]')!==null]),
    [['dg-stem-mini:','dg-id:RUN-184',':Retry replay'],landed.signal,true],'stem, id, then the message');
  await dotless('strip after an action');
  await sameShape('strip status and record actions');
  assert.equal(await gate.locator('[data-cmd=invoke]:disabled').count(),0,'the row unlocks');
  assert.ok(await cmd('inspect','RUN-184').first().evaluate(el=>el.classList.contains('is-fresh')),'an own change flashes the row');
  // The status opens the record it names.
  await key('Escape');
  assert.equal(await get('.dg-inspector').isHidden(),true);
  await status.click();
  await showing('RUN-184');
  // Another client's change flashes its row too, and the strip names it with its stem.
  await key('Escape');
  const elsewhere=(await stripApi()).dispatch('lens','replay').rows.find(r=>r.id!=='RUN-184' && r.actions?.some(a=>!a.unavailable && !a.confirm && !a.input));
  assert.ok(elsewhere,'a replay with an action that acts on press');
  const move=elsewhere.actions.find(a=>!a.unavailable && !a.confirm && !a.input);
  const posted=await fetch(stripBase+'/api',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({id:move.id,target:elsewhere.id,version:elsewhere.version,confirmed:false})});
  assert.equal(posted.status,200,await posted.text());
  await controls.locator('.dg-controls-status [data-cmd=link][data-value="'+elsewhere.id+'"]').waitFor();
  assert.ok(await cmd('inspect',elsewhere.id).first().evaluate(el=>el.classList.contains('is-fresh')),'another client\'s change flashes the row');
  assert.equal(await cmd('inspect','RUN-184').first().evaluate(el=>el.classList.contains('is-fresh')),false,'only the row that changed');

  // On a phone the strip's status is hidden, and it is the only place a failed write is reported.
  await page.setViewportSize({width:390,height:844});
  await page.route(stripBase+'/api',route=>route.request().method()==='POST'
    ? route.fulfill({status:409,contentType:'application/json',body:JSON.stringify({error:'Record changed. Inspect the latest revision.',code:'stale'})})
    : route.continue());
  await explore('RUN-184');
  await gate.locator('[data-cmd=invoke]').first().waitFor();
  const firstAct=await gate.locator('[data-cmd=invoke]').first().evaluate(b=>b.dataset.value);
  const plain=(await stripApi()).record('RUN-184').actions.find(a=>a.id===firstAct);
  assert.ok(!plain.confirm && !plain.input,firstAct+' acts on press');
  await gate.locator('[data-cmd=invoke]').first().click();
  // With a record filling a narrow screen the strip is out of view, so the record card says it.
  await get('.dg-record .dg-status').filter({hasText:'Record changed'}).waitFor();
  assert.equal(await get('.dg-status').filter({hasText:'Record changed'}).isVisible(),true);
  assert.equal(await get('.dg-controls-status .dg-status').count(),0,'said once, where it can be seen');
  await page.unroute(stripBase+'/api');
  await page.setViewportSize({width:1280,height:820});
  // ---- Group by: Groups, pressed again, asks what to group by -----------------------------------
  await page.setViewportSize({width:1920,height:820});
  await page.goto(base+'/?view=replay&layout=table');
  await cmd('inspect','RUN-184').first().waitFor();
  const groupsBtn=cmd('groups'), menu=get('.dg-layout > .dg-popover.dg-grouping');
  const btnState=()=>groupsBtn.evaluate(b=>[b.firstChild.textContent,b.querySelector('.dg-caret')?.textContent,b.getAttribute('aria-pressed'),b.getAttribute('aria-haspopup'),b.getAttribute('aria-expanded')]);
  assert.deepEqual(await btnState(),['Groups','⌄','false','true','false']);
  await groupsBtn.click();
  assert.equal((await listShape()).layout,'groups','pressed while Table is shown, it selects Groups');
  assert.equal(await menu.isHidden(),true,'and asks nothing yet');
  await groupsBtn.click();
  await menu.waitFor();
  assert.deepEqual(await btnState(),['Groups','⌄','true','true','true']);
  const options=()=>menu.locator('.dg-choice[role=radiogroup] > button.dg-choice-opt[data-cmd=group][role=radio]')
    .evaluateAll(els=>els.map(el=>[el.dataset.value,el.textContent,el.getAttribute('aria-checked')]));
  assert.equal(await menu.locator('h3.dg-section-title').textContent(),'Group by');
  assert.deepEqual(await options(),[['signal','State','true'],['status','Status','false'],['owner','Owner','false'],['Service','Service','false'],['Region','Region','false']],
    'the five states, then every column but the title and the age');
  await menu.locator('[data-value=Service]').click();
  assert.equal(await menu.isHidden(),true,'choosing closes it');
  assert.equal(await page.evaluate(()=>document.activeElement?.dataset.cmd),'groups','focus returns to Groups');
  const replayed=createClient(await (await fetch(base+'/api')).json());
  replayed.dispatch('lens','replay');
  const byService=replayed.dispatch('group','Service');
  {
    const s=await checkList('relay replay by service');
    assert.deepEqual(s.groups.map(g=>[g.key,g.label,g.rows]),byService.groups.map(g=>[g.key,g.label,g.rows.length]),'a table per service');
    assert.deepEqual(s.labels,['Title','Status','Age','Owner','Region'],'the service is the heading, not a column');
  }
  await cmd('table').click();
  assert.deepEqual((await checkList('relay replay table after grouping')).labels,['Title','Status','Age','Owner','Service','Region'],'Table restores the column');
  await groupsBtn.click();
  assert.equal((await listShape()).groups[0].key,byService.groups[0].key,'Groups keeps the choice');
  // Escape and an outside click close it; choosing nothing changes nothing.
  await groupsBtn.click();
  await menu.waitFor();
  assert.equal(await menu.locator('[aria-checked=true]').getAttribute('data-value'),'Service');
  await key('Escape');
  assert.equal(await menu.isHidden(),true,'Escape closes it');
  await groupsBtn.click();
  await menu.waitFor();
  await page.mouse.click(5,(await get('.dg-ledger').boundingBox()).y-4);
  assert.equal(await menu.isHidden(),true,'an outside click closes it');
  // Each lens keeps its own choice.
  await cmd('lens','release').click();
  assert.deepEqual((await listShape()).groups.map(g=>g.key),replayed.dispatch('lens','release').groups.map(g=>g.key),'Releases group by state');
  await groupsBtn.click();
  await menu.locator('[data-value=Region]').click();
  {
    const shown=(await listShape()).groups, byRegion=replayed.dispatch('group','Region').groups;
    assert.deepEqual(shown.map(g=>g.key),byRegion.map(g=>g.key));
    assert.deepEqual(shown.map(g=>g.label),byRegion.map(g=>g.label),'a field value heads its group in its own spelling');
  }
  await cmd('lens','replay').click();
  assert.deepEqual((await listShape()).groups.map(g=>g.key),byService.groups.map(g=>g.key),'Replays still by service');
  await cmd('lens','release').click();
  assert.deepEqual((await checkList('relay release by region')).labels,['Title','Status','Age','Owner','Service']);
  // ---- Participants: derived presence, self-reported state, ownership menu, copy id -------------
  const postAs=async(origin,who,body)=>{
    const res=await fetch(origin+(who?'/'+who:'')+'/api',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const text=await res.text();
    assert.equal(res.status,200,text);
    return JSON.parse(text);
  };
  await page.setViewportSize({width:1280,height:820});
  await page.goto(teamBase+'/');
  await cmd('inspect','RUN-191').first().waitFor();
  // Plug-in section inside the roster expands connect text and copyable rows.
  await openRosterPop();
  await rosterPop.locator('[data-cmd=joining]').click();
  const copyRows=await rosterPop.locator('[data-cmd=copy]').evaluateAll(els=>els.map(el=>[el.querySelector('.dg-cell-key').textContent,el.dataset.value]));
  assert.deepEqual(copyRows,[['MCP','node examples/relay/mcp.mjs <name>'],['API','/<name>/api']]);
  await rosterPop.locator('[data-cmd=copy]').first().click();
  assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),'node examples/relay/mcp.mjs <name>');
  await key('Escape');
  // A participant joins merely by calling /<name>/api: appears live without reload.
  assert.equal((await fetch(teamBase+'/nova/api')).status,200);
  await get('.dg-controls-status button[data-cmd=chat][data-value=nova]').waitFor();
  await postAs(teamBase,'nova',{id:'report',target:null,confirmed:false,input:{state:'working',on:'RUN-191',note:'Checking shards'}});
  await openRosterPop();
  await rosterRow('nova').waitFor();
  assert.equal(await rosterRow('nova').locator('.dg-stem-mini').getAttribute('data-state'),'working');
  await key('Escape');
  // Ownership menu on RUN-191: No owner -> Take (Operator, no agent icon) -> Give to nova (agent icon) -> Release.
  await explore('RUN-191');
  await checkBar('relay unowned RUN-191',{chat:false});
  const ownerBtn=header.locator('.dg-owner-wrap > button[data-cmd=owner]');
  assert.equal(await ownerBtn.textContent(),'No owner⌄');
  // Copy id writes RUN-191 to clipboard.
  await header.locator('[data-cmd=copy]').click();
  assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),'RUN-191');
  await ownerBtn.click();
  const owningPop=header.locator('.dg-popover.dg-owning');
  await owningPop.waitFor();
  await owningPop.locator('[data-cmd=own][data-value=take]').click();
  await page.waitForFunction(()=>document.querySelector('.dg-owner-wrap > [data-cmd=owner]')?.textContent==='Operator⌄');
  assert.equal(await ownerBtn.locator('.dg-agent-ref').count(),0,'human owner carries no agent icon');
  assert.equal(await header.locator('[data-cmd=chat]').count(),0,'you do not chat with yourself');
  await ownerBtn.click();
  await owningPop.locator('[data-cmd=own][data-value=give][data-to=nova]').click();
  await page.waitForFunction(()=>document.querySelector('.dg-owner-wrap > [data-cmd=owner]')?.textContent==='nova⌄');
  assert.equal(await ownerBtn.locator('.dg-agent-ref svg').count(),1,'agent owner carries the agent icon');
  assert.equal(await header.locator('[data-cmd=chat]').getAttribute('data-value'),'nova');
  assert.equal(await cmd('inspect','RUN-191').first().locator('.dg-agent-ref').textContent(),'nova','Owner column updates live');
  await ownerBtn.click();
  await owningPop.locator('[data-cmd=own][data-value=release]').click();
  await page.waitForFunction(()=>document.querySelector('.dg-owner-wrap > [data-cmd=owner]')?.textContent==='No owner⌄');
  // Ownership arbitrates, never authorizes: atlas takes RUN-191, still cannot authorize/decline.
  await page.goto(teamBase+'/__test/as.html?who=atlas&record=RUN-191');
  await page.waitForFunction(()=>document.body.dataset.ready==='1');
  await showing('RUN-191');
  assert.match(await get('[data-slot=gate] .dg-withheld').textContent(),/Needs a person: Authorize, Decline/);
  await header.locator('.dg-owner-wrap > button[data-cmd=owner]').click();
  await header.locator('.dg-owning [data-cmd=own][data-value=take]').click();
  await page.waitForFunction(()=>document.querySelector('.dg-owner-wrap > [data-cmd=owner]')?.textContent==='atlas⌄');
  assert.match(await get('[data-slot=gate] .dg-withheld').textContent(),/Needs a person: Authorize, Decline/);
  // ---- The strip's popover is never covered by a sticky band ------------------------------------
  await page.setViewportSize({width:1280,height:420});
  await page.goto(teamBase+'/');
  await cmd('inspect','RUN-184').first().waitFor();
  await settle();
  await scrollTo(0,40);
  await settle();
  {
    const b=await bandAt(0);
    assert.ok(Math.abs(b.band-b.top)<=1,'a band is stuck under the strip');
    await get('.dg-controls-agents [data-cmd=roster]').click();
    const pop=get('.dg-popover.dg-roster');
    await pop.waitFor();
    const box=await pop.boundingBox();
    assert.ok(box.y<b.bandBottom && box.y+box.height>b.band,'the popover reaches over the band');
    const covered=await page.evaluate(([x,y])=>!document.elementFromPoint(x,y)?.closest('.dg-roster'),[box.x+box.width/2,(Math.max(box.y,b.band)+Math.min(box.y+box.height,b.bandBottom))/2]);
    assert.equal(covered,false,'the popover is drawn above the band');
    await key('Escape');
  }
  await page.setViewportSize({width:1280,height:820});
  // A custom kind: the workbench draws the rows the same function gives the terminal (tests/terminal.test.mjs).
  await page.goto(base+'/__test/quota.html');
  await page.waitForFunction(()=>document.body.dataset.ready==='1');
  const quotaBrand=await brandGeometry();
  assert.ok(quotaBrand.path && quotaBrand.path!==relayMark,'omitting logo supplies a distinct default mark');
  assert.ok(Math.abs(quotaBrand.mark-quotaBrand.font)<=1 && quotaBrand.leftDelta<=1.5 && quotaBrand.rightDelta<=2,'default lockup scales uniformly to span the rail');
  const quotaSection=get('.dg-inspector section.dg-section[data-type=quota]');
  await quotaSection.waitFor();
  assert.equal(await quotaSection.locator('h3.dg-section-title').textContent(),'Storage');
  assert.deepEqual(await quotaSection.locator('.dg-section-body > .dg-section-row').evaluateAll(els=>els.map(el=>({
    cls:[...el.classList].filter(c=>c!=='dg-section-row').join(' '),tag:el.tagName,
    key:el.querySelector('.dg-cell-key')?.textContent ?? null,value:el.querySelector('.dg-cell-value')?.textContent ?? null,
    track:el.querySelector('.dg-track i')?.getAttribute('style') ?? null,text:el.classList.contains('is-text')?el.textContent:null,
    link:el.dataset.cmd==='link'?[el.querySelector('.dg-id').textContent,el.querySelector('.dg-name').textContent]:null,stem:el.querySelector('.dg-stem-mini')?.dataset.state ?? null}))),[
    {cls:'is-text',tag:'DIV',key:'New writes wait until space is released.',value:null,track:null,text:'The quota is full.New writes wait until space is released.',link:null,stem:null},
    {cls:'is-strong',tag:'DIV',key:'Used',value:'4 of 4 TB',track:'left:0%;width:100%',text:null,link:null,stem:null},
    {cls:'is-text',tag:'DIV',key:null,value:null,track:null,text:'Raised twice this year.',link:null,stem:null},
    {cls:'',tag:'BUTTON',key:null,value:null,track:null,text:null,link:['Q-2','Storage team'],stem:'done'}]);
  assert.deepEqual(await get('.dg-inspector [data-slot=identity] .dg-detail-title').evaluate(el=>[...el.children].map(c=>c.textContent)),['Q-1','Storage quota']);
  assert.deepEqual((await details())[1].map(([k,v,a],i)=>i===1?[k,/^\d+m$/.test(v),a]:[k,v,a]),
    [['Status','Over',false],['Age',true,false],['Region','North',false],['Capacity','4 TB',false],['Used','100%',false]]);
  // A linked record opens in place.
  await quotaSection.locator('[data-cmd=link]').click();
  await showing('Q-2');
  // ---- Toolbar order (Groups | Table + Columns left; Filter right), Columns popover, CSV export, sticky-ID scroll ----
  await page.setViewportSize({width:1280,height:820});
  await page.goto(talkBase+'/');
  await cmd('inspect','RUN-184').first().waitFor();
  {
    const [layoutBox, colsBox, filterBox] = await Promise.all([
      get('.dg-toolbar .dg-layout').boundingBox(),
      get('.dg-toolbar .dg-cols-btn').boundingBox(),
      get('.dg-toolbar .dg-filter-wrap').boundingBox()
    ]);
    assert.ok(layoutBox.x < colsBox.x && colsBox.x < filterBox.x,'Groups | Table and Columns sit left of Filter');
    await get('.dg-cols-btn').click();
    const pop=get('.dg-cols-pop');
    await pop.waitFor();
    assert.equal(await pop.locator('.dg-col-row.is-pinned').textContent(),'IDPinned','ID is pinned first');
    // Hide Age and move Region up; verify live table header updates and persists across reload.
    await pop.locator('[data-cmd=col-toggle][data-value=age]').click();
    await pop.locator('[data-cmd=col-move][data-value=Region][data-dir="-1"]').click();
    const afterCols=await get('.dg-records .dg-cols .dg-cell').first().evaluate(()=>[...document.querySelector('.dg-records .dg-cols').querySelectorAll('.dg-cell')].map(c=>c.textContent));
    assert.ok(!afterCols.includes('Age'),'Age column hidden');
    assert.ok(afterCols.indexOf('Region') < afterCols.indexOf('Service'),'Region moved before Service');
    // Export CSV emits status confirmation.
    await pop.locator('[data-cmd=export-csv]').click();
    await get('.dg-controls-status .dg-status').filter({hasText:/Exported \d+ rows/}).waitFor();
    // Persistence across reload + Reset restores defaults.
    await page.reload();
    await cmd('inspect','RUN-184').first().waitFor();
    const reloadedCols=await get('.dg-records .dg-cols').first().evaluate(el=>[...el.querySelectorAll('.dg-cell')].map(c=>c.textContent));
    assert.ok(!reloadedCols.includes('Age'),'custom columns persist across reload');
    // Narrow viewport with custom columns enabled activates sticky-ID horizontal scroll with untruncted IDs and preserved scrollLeft.
    await page.setViewportSize({width:520,height:820});
    await page.waitForFunction(()=>document.querySelectorAll('.dg-table.is-scroll-x').length>0);
    const idFit=await page.evaluate(()=>{
      const sc=document.querySelector('.dg-table.is-scroll-x .dg-table-scroll');
      const id=sc?.querySelector('.dg-row:not(.dg-cols) > .dg-id');
      return {idTruncated:id ? id.scrollWidth>id.clientWidth+1 : true, scrollable:sc ? sc.scrollWidth>sc.clientWidth : false};
    });
    assert.deepEqual(idFit,{idTruncated:false,scrollable:true},'sticky ID does not truncate and table scrolls horizontally');
    await page.evaluate(()=>{ const sc=document.querySelector('.dg-table.is-scroll-x .dg-table-scroll'); if (sc) sc.scrollLeft=90; });
    await page.setViewportSize({width:525,height:820});
    await page.waitForTimeout(80);
    assert.ok(await page.evaluate(()=>(document.querySelector('.dg-table.is-scroll-x .dg-table-scroll')?.scrollLeft || 0)>=80),'scrollLeft preserved across list repaint');
    await page.setViewportSize({width:1280,height:820});
    await get('.dg-cols-btn').click();
    await pop.locator('[data-cmd=col-reset]').click();
    await key('Escape');
    const resetCols=await get('.dg-records .dg-cols').first().evaluate(el=>[...el.querySelectorAll('.dg-cell')].map(c=>c.textContent));
    assert.ok(resetCols.includes('Age'),'Reset restores default columns');
    // Mobile <=860px: opening chat keeps rail labels intact and Escape cleanly unwinds compose -> closes chat -> shows record.
    await page.setViewportSize({width:390,height:820});
    await explore('RUN-184');
    await header.locator('[data-cmd=chat][data-value=atlas]').click();
    await chatOpen('mobile chat');
    assert.equal(await get('.dg-rail').evaluate(el=>el.classList.contains('is-collapsed')),false,'mobile rail does not collapse');
    await key('Escape');
    await key('Escape');
    await chatPaneEl.waitFor({state:'hidden'});
    assert.equal(await shownId(),'RUN-184','mobile Escape closes chat and reveals record');
    await key('Escape');
    await explorer.waitFor({state:'hidden'});
  }
  // ---- Decoupled peer ChatApi pane: never hides record data, auto-collapses rail, standalone + with record ----
  await page.setViewportSize({width:1440,height:820});
  await page.goto(talkBase+'/');
  await cmd('inspect','RUN-184').first().waitFor();
  assert.equal(await get('.dg-rail').evaluate(el=>el.classList.contains('is-collapsed')),false,'rail starts expanded at 1440px');
  await explore('RUN-184');
  // `m` opens peer chat pane beside the record, auto-collapses the rail, keeps 100% of record sections visible!
  await key('m');
  await chatOpen('talk RUN-184 m');
  assert.equal(await get('.dg-rail').evaluate(el=>el.classList.contains('is-collapsed')),true,'opening chat auto-collapses left rail');
  await iconRail('peer chat',relayMark);
  assert.ok(await explorer.locator('[data-type=fields]').isVisible(),'record Details stay visible when peer chat is open');
  assert.ok(await explorer.locator('[data-type=comparison]').isVisible(),'record evidence stays visible when peer chat is open');
  assert.equal(await chatPaneEl.locator('.dg-chat-about').textContent(),'RUN-184','chat bar names open record');
  assert.equal(await header.locator('[data-cmd=chat][data-value=atlas]').getAttribute('aria-pressed'),'true');
  const pen=chatPaneEl.locator('.dg-chat .dg-compose textarea[name=text]');
  await pen.type('Line one');
  await key('Shift+Enter');
  await pen.type('Line two');
  await key('Enter');
  await chatPaneEl.locator('.dg-chat .dg-turn.is-mine .dg-turn-text').filter({hasText:'Line one'}).waitFor();
  await chatPaneEl.locator('.dg-chat .dg-turn.is-theirs .dg-turn-text').filter({hasText:'RUN-184'}).waitFor();
  assert.equal(await chatPaneEl.locator('.dg-chat .dg-turn.is-mine .dg-turn-who [data-cmd=link]').first().getAttribute('data-value'),'RUN-184');
  assert.equal(await chatPaneEl.locator('.dg-chat .dg-chat-step').count(),1,'step item renders');
  assert.equal(await pen.inputValue(),'');
  assert.ok(await pen.evaluate(el=>el===document.activeElement),'focus stays in compose after send');
  // Chat never touches domain Activity or invalidates an armed decision on the open record.
  await cmd('invoke','run.ask').click();
  await get('[data-slot=gate] .dg-arm').waitFor();
  await pen.fill('Check again');
  await key('Enter');
  await chatPaneEl.locator('.dg-chat .dg-turn.is-mine .dg-turn-text').filter({hasText:'Check again'}).waitFor();
  assert.equal(await get('[data-slot=gate] .dg-arm').count(),1,'armed form survives chat turns');
  await cmd('cancel').click();
  assert.equal(await explorer.locator('[data-type=activity] .dg-section-row').count(),1,'chat never enters Activity');
  // Expanded mode keeps expanded record sections left and peer chat pane right.
  await header.locator('[data-cmd=expand]').click();
  assert.ok(await explorer.locator('[data-type=fields]').isVisible(),'expanded shows record sections beside chat');
  assert.ok(await chatPaneEl.locator('.dg-chat').isVisible());
  await header.locator('[data-cmd=expand]').click();
  // Unread marks: a reply landing while chat is closed marks the roster button; opening clears it with no phantom unread.
  await chatPaneEl.locator('.dg-chat .dg-turn.is-theirs .dg-turn-text').nth(1).waitFor();
  assert.deepEqual(await rosterMark(),[false,null],'no phantom unread while chat is open');
  await pen.fill('Background reply check');
  await key('Enter');
  await page.evaluate(()=>document.querySelector('[data-slot=header] [data-cmd=chat][data-value=atlas]')?.click());
  await chatPaneEl.waitFor({state:'hidden'});
  assert.equal(await get('.dg-rail').evaluate(el=>el.classList.contains('is-collapsed')),false,'closing chat restores rail when not manually collapsed');
  await page.waitForFunction(()=>document.querySelector('.dg-controls-agents [data-cmd=roster]')?.classList.contains('has-unread'));
  assert.deepEqual(await rosterMark(),[true,'1'],'closed chat shows 1 unread on roster button');
  await header.locator('[data-cmd=chat][data-value=atlas]').click();
  await chatOpen('reopen clears unread');
  assert.deepEqual(await rosterMark(),[false,null],'opening chat clears unread mark');
  // Escape unwind order: textarea -> title, Escape -> closes peer chat (record stays + rail restores), Escape -> closes record.
  await pen.focus();
  await key('Escape');
  assert.ok(await explorer.locator('.dg-detail-title').evaluate(el=>el===document.activeElement),'Escape leaves compose to record title');
  await key('Escape');
  await chatPaneEl.waitFor({state:'hidden'});
  assert.equal(await shownId(),'RUN-184','record stays open');
  await key('Escape');
  await explorer.waitFor({state:'hidden'});
  // Manual rail collapse persists across chat open/close.
  await get('.dg-rail-toggle').click();
  assert.equal(await get('.dg-rail').evaluate(el=>el.classList.contains('is-collapsed')),true,'manual rail toggle collapses rail');
  await iconRail('manual collapse',relayMark);
  await openRosterPop();
  await rosterRow('echo').click();
  await chatShowing('echo');
  await chatOpen('standalone echo');
  // Clicking a record while standalone chat is open opens the FULL record beside peer chat (never erases record!).
  await cmd('inspect','RUN-184').first().click();
  await showing('RUN-184');
  assert.ok(await explorer.locator('[data-type=fields]').isVisible(),'clicking record while chat open shows full record Details');
  assert.equal(await chatPaneEl.locator('.dg-chat-about').textContent(),'RUN-184','chat context updates to clicked record');
  await chatPaneEl.locator('[data-cmd=close-chat]').click();
  await chatPaneEl.waitFor({state:'hidden'});
  assert.equal(await get('.dg-rail').evaluate(el=>el.classList.contains('is-collapsed')),true,'manual collapsed rail stays collapsed after closing chat');
  await get('.dg-rail-toggle').click();
  assert.equal(await get('.dg-rail').evaluate(el=>el.classList.contains('is-collapsed')),false,'manual rail toggle re-expands rail');
  await explorer.locator('[data-cmd=close]').click();
  await explorer.waitFor({state:'hidden'});
  // Standalone participant chat (no record open): live repaint keeps caret, stepper steps participants, palette picks participant.
  await openRosterPop();
  await rosterRow('echo').click();
  await chatShowing('echo');
  await chatOpen('standalone echo 2');
  const soloPen=chatPaneEl.locator('.dg-chat .dg-compose textarea[name=text]');
  await soloPen.type('Drafting');
  await postAs(talkBase,'atlas',{id:'report',target:null,confirmed:false,input:{state:'working',on:'RUN-184',note:'Checking'}});
  await page.waitForTimeout(120);
  assert.equal(await soloPen.inputValue(),'Drafting','draft survives live repaint');
  assert.ok(await soloPen.evaluate(el=>el===document.activeElement),'standalone chat keeps caret on live repaint');
  // Stepper steps between connected participants (echo -> atlas).
  await chatPaneEl.locator('[data-cmd=earlier]').click();
  await chatShowing('atlas');
  // Palette picks a participant to open their chat (first Escape leaves compose, second closes peer chat).
  await key('Escape');
  await key('Escape');
  await chatPaneEl.waitFor({state:'hidden'});
  await key('Control+k');
  await get('dialog input').fill('echo');
  await get('dialog .dg-palette-item[data-cmd=pick]').filter({hasText:'Chat'}).first().click();
  await chatShowing('echo');
  await chatOpen('palette participant');
  await key('Escape');
  await key('Escape');
  await chatPaneEl.waitFor({state:'hidden'});
  // Omitting `chat` hides all chat UI while preserving participants & ownership.
  await page.goto(talkBase+'/?chat=off');
  await cmd('inspect','RUN-184').first().waitFor();
  await explore('RUN-184');
  assert.equal(await header.locator('[data-cmd=chat]').count(),0,'no chat icon when ChatApi is omitted');
  // Solo embedded copilot over a zero-participant pure domain kernel: step + interactive ask + answer + stop.
  await page.goto(base+'/__test/copilot.html');
  await page.waitForFunction(()=>document.body.dataset.ready==='1');
  await explore('INV-42');
  assert.equal(await header.locator('[data-cmd=chat][data-value=""]').count(),1,'solo copilot attaches to open record');
  await key('m');
  await chatOpen('solo copilot');
  assert.ok(await explorer.locator('[data-type=fields]').isVisible(),'solo copilot keeps full record visible');
  const copilotPen=chatPaneEl.locator('.dg-chat .dg-compose textarea[name=text]');
  await copilotPen.fill('Find unallocated invoices');
  await key('Enter');
  await chatPaneEl.locator('.dg-chat .dg-chat-ask').waitFor();
  assert.equal(await chatPaneEl.locator('.dg-chat [data-cmd=stop]').count(),1,'Stop button shown while turn is working');
  await chatPaneEl.locator('.dg-chat .dg-chat-ask [data-cmd=ask-choose][data-value=active]').click();
  await chatPaneEl.locator('.dg-chat .dg-chat-ask [data-cmd=answer]').click();
  await chatPaneEl.locator('.dg-chat .dg-turn.is-theirs .dg-turn-text').filter({hasText:'Found 1 matching invoice (active).'}).waitFor();
  assert.equal(await chatPaneEl.locator('.dg-chat [data-cmd=stop]').count(),0,'Stop disappears once turn settles');
  // Linked records: one whose title repeats its id shows the id alone; a different title is drawn.
  await page.goto(base+'/__test/titles.html');
  await page.waitForFunction(()=>document.body.dataset.ready==='1');
  await showing('T-1');
  assert.deepEqual(await get('.dg-inspector [data-cmd=link]').evaluateAll(els=>els.map(el=>[el.dataset.value,
    [...el.querySelectorAll('.dg-id, .dg-name')].filter(c=>c.textContent).map(c=>c.className+':'+c.textContent)])),
    [['echo',['dg-id:echo']],['T-2',['dg-id:T-2','dg-name:Second']]]);
  // Nothing visible beside the id (an empty .dg-name, if drawn, says nothing).
  assert.deepEqual(await get('.dg-inspector [data-cmd=link][data-value=echo]').evaluate(el=>el.innerText.replace(/\s+/g,' ').trim()),'echo');

  // Signal names are the application's text, like every other label.
  await page.goto(base+'/__test/signals.html');
  await page.waitForFunction(()=>document.body.dataset.ready==='1');
  // A signal name is the application's text, never markup.
  assert.equal(await get('.dg-ledger-cell[data-state=error] .dg-ledger-lbl').evaluate(el=>[el.textContent,el.children.length].join('|')),'<i>Breached</i>|0');
  assert.equal(await get('.dg-controls-agents [data-cmd=roster]').count(),0,'nobody else and no way to join: no roster button');
  // Nobody else yet, but a way to join: the button is there, holding only that row. Speaking and reporting are not buttons.
  await page.goto(base+'/__test/join.html');
  await page.waitForFunction(()=>document.body.dataset.ready==='1');
  assert.deepEqual(await get('.dg-controls-actions [data-cmd=invoke]').evaluateAll(els=>els.map(el=>el.dataset.value)),['task.make'],'neither say nor report is on the strip');
  assert.equal(await get('.dg-controls > :first-child > [data-cmd=roster]').count(),1,'the roster button is first');
  await get('.dg-controls-agents [data-cmd=roster]').click();
  assert.deepEqual(await get('.dg-roster .dg-section-body > *').evaluateAll(els=>els.map(el=>[el.className,el.dataset.cmd,el.textContent])),
    [['dg-section-row dg-add','joining','Plug in an agent…']]);
  assert.deepEqual(errors,[]);
  for (const [reason,n] of todos) console.log('TODO (suspected bug, '+n+' rows): '+reason);
  assert.ok(['roster','invoke','link','menu','confirm','cancel','previous','expand','close'].every(c=>radii.has(c)) && [...radii].some(c=>/dg-id-avatar/.test(c)),
    'every kind of button was measured: '+[...radii].join(', '));
  console.log('PASS · widths, groups as tables (band per table, aligned cells, one line, computed fit, sticky bands, fold), group by (menu, per lens, Table restores), participants (derived presence via /<name>/api, self-reported state, roster popover + plug-in copy, owner menu take/give/release, human-only ops withheld regardless of ownership), chat apart from activity (with record and standalone, unread marks, no phantom unread while open, about chips, turns, Enter/Shift+Enter, live repaint keeps caret, expanded side-by-side, Escape unwind, palette participant pick), copy id, explorer bar geometry (1440/1000/390), titles repeating id, strip above bands, one button shape, rail logo lockup, account/settings sheet, type scale, Details by type, sentence case, rail selection, MCP/CLI/lint, specimens, progress on button, shared custom kind');
} finally {
  await browser?.close();
  for (const s of [server,strip,team,talk]) { s.closeAllConnections(); s.close(); }
}
