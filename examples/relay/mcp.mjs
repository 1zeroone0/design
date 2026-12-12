// Relay for an agent, under any name: `node examples/relay/mcp.mjs echo`
// (Atlas when none is given). Launch with the server running.
import { remote } from '../../dist/http.js';
import { serveMcp } from '../../dist/mcp.js';
serveMcp(remote('http://127.0.0.1:'+(process.env.PORT || 4173)+'/'+(process.argv[2] || 'atlas'),false),{name:'relay'});
