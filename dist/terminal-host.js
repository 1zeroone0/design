// The Node shell around the terminal state machine: raw input, the alternate
// screen and cleanup. All interaction lives in createTerminal, so every app
// built on the grammar behaves the same.
import { emitKeypressEvents } from 'node:readline';
import { connect } from './client.js';
import { createTerminal } from './terminal.js';

export async function runTerminal(api, {input=process.stdin, output=process.stdout, env=process.env, blocks={}}={}) {
  const mode=!output.isTTY?'plain':env.NO_COLOR?'mono':'ansi';
  let ui;
  const draw=()=>{
    if (!ui) return;
    const frame=ui.frame({width:output.columns,height:output.rows});
    output.write('\x1b[H'+frame.split('\n').map(line=>'\x1b[2K'+line).join('\r\n'));
  };
  const session=await connect(api,view=>{ui?.changed(view);draw();},e=>{ui?.fail(e);draw();},state=>{
    if (state==='reconnecting') { ui?.fail({message:'reconnecting…'}); draw(); }
    else if (state==='offline') { ui?.fail({message:'offline'}); draw(); }
  });
  ui=createTerminal(session,{mode,blocks});
  // Without a stream, ask. Either way ages advance while the screen is quiet.
  const poll=api.subscribe?null:setInterval(()=>session.refresh().catch(e=>{ui.fail(e);draw();}),1500);
  const tick=setInterval(draw,30000);
  return new Promise(done=>{
    function finish() {
      clearInterval(poll);clearInterval(tick);session.close();
      input.setRawMode(false);input.pause();input.off('keypress',key);output.off('resize',draw);
      output.write('\x1b[?25h\x1b[?1049l');
      done();
    }
    function key(text,k={}) {
      if (k.ctrl && k.name==='c') return finish();
      const name={return:'enter',escape:'escape',up:'up',down:'down',backspace:'backspace'}[k.name];
      const typed=!name && !k.ctrl && !k.meta && text && !text.includes('\x1b') ? text : '';
      if (!name && !typed) return;
      const result=ui.press(name?{name}:{text:typed});
      if (result==='quit') return finish();
      draw();
      result?.then?.(draw);
    }
    output.write('\x1b[?1049h\x1b[?25l');
    input.setRawMode(true);emitKeypressEvents(input);
    input.on('keypress',key);output.on('resize',draw);
    process.once('SIGTERM',finish);process.once('SIGINT',finish);
    draw();
  });
}
