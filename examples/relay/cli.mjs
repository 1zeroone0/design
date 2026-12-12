// Relay in a terminal. Everything here is the shared ladder; only the address is Relay's.
import { remote } from '../../dist/http.js';
import { main } from '../../dist/cli.js';
main(live=>remote('http://127.0.0.1:'+(process.env.PORT || 4173),live));
