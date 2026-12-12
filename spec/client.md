# Build a client, not a second application

Start from the kernel's operations. A web button, a terminal key and an agent tool should exercise the same command, with the same target, preconditions and attribution. **The application owns truth.** The client owns navigation, focus, selection, presentation and unsubmitted input.

## Try that boundary

Run `npm run demo`, then open [Relay](http://127.0.0.1:4173/?phase=bluehour&record=RUN-184) and run `npm run relay -- top` in another terminal. Both talk to one process. Open **Delegate to Echo** in the browser but don't confirm. On the initial fixture, run:

```sh
node examples/relay/cli.mjs search 'retry replay'
node examples/relay/cli.mjs invoke '{"id":"run.retry","target":"RUN-184","version":1,"confirmed":false}'
node examples/relay/cli.mjs ls --lens replay --filter ledger --json
```

The record leaves Inbox. Confirming the old request cannot assign the new version. Restart the demo to reset it. A static HTTP preview of [the starter](../templates/web-starter.html) uses a separate in-page fixture instead.

## Wire a different application

1. [Vendor](vendor.md) the targets you need. Use ES modules (in Node, set `"type":"module"`). Keep your adapter outside the locked files. For web, load `tokens.css`, `grammar.css`, then `workbench.css`, and use `<body class="dg-body"><div id="app"></div></body>`.
2. Adapt your API to [ClientApi](../dist/client.d.ts). This is a read model, **not** a prescribed storage schema. A verified core can emit domain structs and a syscall table; a thin adapter can project them into records, lenses and offered actions. Supply labels and evidence from the domain, never HTML.
3. Mount the workbench, or use [the headless client](../dist/client.js) for a custom stage. No framework, network protocol or extra keyboard binding required.

```js
import {mountWorkbench} from './vendor/design/workbench.js';

const ui = await mountWorkbench(document.querySelector('#app'), {
  snapshot: () => api.readWorkspace(),
  invoke: request => api.execute(request), // returns the new snapshot
  subscribe: notify => api.onRevision(notify) // optional; returns cleanup
}, {name: 'Builds', storagePrefix: 'builds'});

// On teardown: ui.destroy(). Without a stream, call ui.refresh() as needed.
```

A minimal snapshot for a release decision:

```js
({
  revision: 42, ontology: { signature_required: 'blocked' },
  lenses: [{id:'builds', label:'Builds', ids:['B-7']}],
  records: [{
    id:'B-7', version:3, kind:'build', title:'Publish arm64 package',
    status:'signature_required', attention:true, value:'18 MB',
    facts:[['Channel','Stable'],['Commit','b13c9a']],
    blocks:[{type:'decision', title:'Sign and publish?',
      text:'This makes the package available to all stable clients.'}],
    actions:[{id:'build.sign', label:'Sign package', confirm:'Publish to Stable?'}]
  }]
})
```

## What belongs where

| Question | Contract |
| --- | --- |
| What needs me? Who can act? | Inbox is `attention:true`, **not** a guess from severity. Agents are `kind:'agent'` records with capabilities, assignments and actions. Link work by `agentId`. |
| What else can I see? | Supply named `lenses` over stable record IDs. One record can belong to many lenses. A metric has a label, value and the IDs behind it. Put metrics on that lens, or under `metrics.inbox` / `metrics.agents`. |
| Where am I searching? | ⌘/Ctrl-K or `:` searches the whole authorized snapshot: lenses, records, evidence and offered actions. Enter creates Results. `/` narrows the current lens or Results. The ledger counts the narrowed set *before* signal selection. Groups and Table present the same rows. |
| What's happening? | Map multiple domain statuses to each of the five signals. Keep the precise qualifier alongside it. Unknown signals fail projection rather than appearing idle. |
| What warrants a decision? | `composeRecord` orders identity and version, signal and title, up to four facts, **one lead block with allowed actions**, then supporting sections, overflow facts and activity. Omit irrelevant sections. |

Lead with a comparison for a mismatch (expected, observed, delta), consequence for a decision, or capabilities for an agent. Put traces and related records below. Blocks use text and labelled pairs. Web adds duration bars for numeric `trace` rows and navigation for `links` rows of `[recordId,title]`; terminal can show both as text. For a custom graph or diff, keep the same projection and render a domain stage rather than stuffing it into a fact.

## Authority, latency and tests

- Return a complete authorized snapshot at a monotonically increasing **revision**. Treat it as immutable. An actionable record also needs a **version**. Change that version when its decision context changes. The client indexes each revision, caches the current slice, preserves selection by ID, coalesces invalidations and discards late replies.
- Use `client.dispatch` for local navigation. Use `client.prepare` then `connection.invoke` for writes. Recheck `{id,target,version,confirmed}`, permissions and all preconditions atomically on the server. Never accept the principal from that payload. Confirmation is intent, not permission. Failed writes refresh but are never automatically replayed.
- This adapter assumes the authorized working set fits locally. It does **not** implement remote pagination, full-text indexing at server scale or list virtualization. For larger kernels, measure query and projection cost separately, move search and aggregates behind revision-bound reads, and fetch heavy evidence on selection. Never present a page-local search as global.
- [Relay](../examples/relay/core.js) is an ephemeral loopback example, not an authenticated or formally verified server. [HTTP + events](../examples/relay/serve.mjs), [CLI/TUI](../examples/relay/cli.mjs) and [MCP stdio](../examples/relay/mcp.mjs) are transports, not authorities. For MCP, launch `node /absolute/path/to/examples/relay/mcp.mjs` with the server running. The demo Atlas identity can search and inspect the workspace but can only invoke unguarded operations on its assignments. Real deployments must bind authenticated identities and scope reads as well as writes.
- Test a replay against the same snapshot and command sequence without rendering. Include stale responses, lost access, a selected row leaving a lens, and two clients racing to act. See [client tests](../tests/client.test.mjs), [terminal and authority tests](../tests/relay.test.mjs) and [live cross-client tests](../tests/browser.mjs).
