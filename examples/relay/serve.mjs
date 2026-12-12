// Relay on the shared example host.
import {pathToFileURL} from 'node:url';
import {createCore} from './core.js';
import {serveCore,listen} from '../host.mjs';

export const relayServer=(core=createCore())=>serveCore(core,{page:'/examples/relay/index.html'});
if (process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) listen(relayServer(),'Relay',4173);
