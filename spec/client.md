# Build a client, not a second application

Start from the kernel's operations. A web button, a terminal key and an agent tool should exercise the same command, with the same target, input, preconditions and attribution. **The application owns truth.** The client owns navigation, focus, selection, presentation and unsubmitted input.

## Try that boundary

Run `npm run demo`, then open [Relay](http://127.0.0.1:4173/?phase=bluehour&record=RUN-184) and run `npm run relay -- top` in another terminal. Both talk to one process. In the browser, open **Reassign…** on RUN-184 but don't confirm. On the initial fixture, run:

```sh
node examples/relay/cli.mjs search 'retry replay'
node examples/relay/cli.mjs do run.retry RUN-184
node examples/relay/cli.mjs ls --lens replay --filter ledger --json
```

Both screens say who retried it. The browser withdraws the pending reassignment instead of sending it to a version you never read, and keeps RUN-184 open although it left Inbox. Restart the demo to reset it.


## Wire a different application

1. [Vendor](vendor.md) the targets you need. Use ES modules (in Node, set `"type":"module"`). Keep your adapter outside the locked files. For web, load `tokens.css`, `grammar.css`, then `workbench.css`, and use `<body class="dg-body"><div id="app"></div></body>`.
2. Adapt your API to [ClientApi](../dist/client.d.ts). This is a read model, **not** a prescribed storage schema. A verified core can emit domain structs and a syscall table; a thin adapter can project them into records, lenses and offered actions. Supply labels and evidence from the domain, never HTML.
3. Mount the workbench, or use [the headless client](../dist/client.js) for a custom layout. No framework or extra keyboard binding required.

```js
import {mountWorkbench} from './vendor/design/workbench.js';

const ui = await mountWorkbench(document.querySelector('#app'), {
  snapshot: () => api.readWorkspace(),
  invoke: request => api.execute(request), // returns the new snapshot
  subscribe: notify => api.onRevision(notify) // optional; returns cleanup
}, {name: 'Builds', storagePrefix: 'builds'});

// On teardown: ui.destroy(). Without a stream, call ui.refresh() as needed.
```

The rail pairs `name` with a stacked-layers mark. Pass `logo: {path: '…'}` for a filled 24×24 SVG path (even-odd), or a string for a stroked path or built-in icon. Supply path data, not markup or a wordmark. The name uses the display font at a fixed size; long names ellipsize. On the icon rail the same mark stands alone and keeps the name as its accessible label. See [Relay](../examples/relay/index.html).

As an optional shortcut, a server that exposes the reference HTTP+SSE routes (`remote(base)`) or WebSocket RPC frames (`realtime(url)`) in [http.js](../dist/http.js) gets a ready-made `ClientApi` with reconnect and `snapshot.epoch` restart recovery without writing an adapter; [`main`](../dist/cli.js) and [`serveMcp`](../dist/mcp.js) consume any `ClientApi` that provides `help()` and `after()`. See [skills/compose-client/SKILL.md](../skills/compose-client/SKILL.md).

A minimal snapshot for a release decision:

```js
({
  revision: 42, now: 1765500000000, ontology: { signature_required: 'blocked' },
  principal: {id:'mira', label:'Mira', kind:'human'},
  columns: ['title', 'status', 'age', 'owner', 'Channel'],
  lenses: [{id:'builds', label:'Builds', ids:['B-7']}],
  actions: [{id:'build.start', label:'Start a build', key:'n', input:[{name:'commit', label:'Commit', type:'text'}]}],
  records: [{
    id:'B-7', version:3, kind:'build', title:'Publish arm64 package',
    status:'signature_required', attention:true, since:1765499100000,
    facts:[['Channel','Stable'],['Commit','b13c9a'],{label:'Size', value:18, unit:'MB'}],
    lead:{headline:'Sign and publish to Stable?', detail:'This makes the package available to all stable clients.'},
    actions:[
      {id:'build.sign', label:'Sign package', confirm:'Stable clients receive it on their next check.'},
      {id:'build.revoke', label:'Revoke', tone:'danger', unavailable:'Requires a release manager'}]
  }]
})
```

## Participants

The contract has no concept of an agent, in the way a multiplexer has no concept of a terminal. It has participants.

- **A participant is whoever is connected**: a person in the workbench or the terminal, an agent over MCP, a script over HTTP. All of them use the same operations through the same gate. `kind` (`human` or `agent`) only says how to draw them.
- **Presence is derived, not registered.** An agent is plugged in by connecting under a name; it then appears in `participants`. Nothing is created, scoped or approved first. `snapshot.connect` is the application's own words for how to join (a block of rows to copy).
- **State is self-reported.** A participant says what it is doing with the `report` operation: one of the five states, and optionally the record it concerns and a note. The grammar draws it with the same stems as a record.
- **Ownership arbitrates; it does not authorize.** A record may have an `owner`. Anyone may take it, give it to anyone connected, or release it (operations marked `owns`), so work moves freely. What an operation requires, such as a person for a destructive decision, is that operation's own rule and has nothing to do with who owns the record.
- **Chat belongs to an agent runtime, not the domain kernel.** Domain snapshots carry no chat mailbox. When a Web GUI wants an embedded copilot or agent chat surface, pass an optional [`ChatApi`](../dist/chat.d.ts) adapter to `mountWorkbench(root, api, { chat })` — the GUI connects to the domain API via `ClientApi` and to the agent runtime via `ChatApi`, passing only `about: recordId` while the agent calls domain operations through MCP/API.

```js
participants: [
  {id:'Operator', kind:'human', state:'idle', you:true},
  {id:'atlas', kind:'agent', state:'working', on:'B-7', note:'Signing the package'}
]
```

An agent reads the same thing: `participants` (who is here and what each reports), `wait` or `since` (transitions), and every operation as a tool.

## What belongs where

| Question | Contract |
| --- | --- |
| What needs me? Who is here? | Inbox is `attention:true`, **not** a guess from severity. Who is here is `participants`: everyone connected, a person in a client or an agent over MCP, with the state each reports. The contract has no agent type: see *Participants*. |
| What else can I see? | Supply named `lenses` over stable record IDs. One record can belong to many lenses. There is no page title and no headline figure: the rail's selection says where you are and each lens carries its count. A lens is a place: a kind of record (*Replays*), or another way to see one. A condition (*Unassigned*, *Overdue*, a status) is never a lens; the ledger and the filter find it, so give it a status or a tag. A lens may set `groupBy` (a record field) and `columns` for its table. Rows group by signal otherwise. |
| Where am I searching? | ⌘/Ctrl-K or `:` searches the whole authorized snapshot: lenses, records, evidence, offered actions and workspace operations. Enter creates Results. `/` narrows the current lens or Results. The ledger counts the narrowed set *before* signal selection. Groups and Table present the same rows. |
| What's happening? | Map multiple domain statuses to each of the five signals. The domain status is the record's Status field and `since` its Age. Unknown signals fail projection rather than appearing idle. The five keep their order, stems and colours; `signals` (on the snapshot or a lens) gives each your domain's word for the ledger and group headings (*Ready to invoice*), never a banned vague one. |
| What can I do? | A record offers `actions`; the snapshot offers workspace `actions` that need no record. These are the core actions: always visible on the control strip, each with an optional one-letter `key` that works in the workbench and the terminal alike. Each action may declare typed `input` (`text`, `number`, `choice`), a `confirm` consequence and a `tone`. An operation the principal may not use is still listed with `unavailable` and the reason. Never encode an argument in an action id. |
| What warrants a decision? | Every record states where it stands in `lead`: one `headline` sentence, an optional `detail`, and at most one `figure` that proves it. `composeRecord` returns the same parts for every record: id and title, its actions, and sections of rows. See *Compose a record*. |
| Who else is here? | Activity entries carry `by`, `kind`, `at` and the `rev` they happened at, so `client.since(revision)` answers "what changed after N" from one snapshot. After each revision `view.changes` says which records changed and who did it. `own` marks this client's operation, `mine` this identity on any client. A record another participant moved stays under inspection, marked `detached`. One your own operation cleared gives way to the next. |

## Compose a record

**A record is an id and fields.** The id is the one thing that is not arbitrary: it is how the API names the record, so it comes first everywhere, then the title. Everything else is a field: a label, a value and a type. Nothing is shown without its label, nothing is joined to its neighbour with a dot, and nothing is stacked under a title.

| Field type | Value | Drawn as |
| --- | --- | --- |
| text (default) | string or number, optional `unit` | the value, then its unit |
| `percent` | number | `25%` |
| `time` | epoch ms | how long ago |
| `participant` | participant id | the id, with the agent symbol when that participant is an agent |
| `status` | domain status | the status, sentence case |

Three fields come from the record itself: **Status** (`status`), **Age** (`since`) and **Owner** (`owner`, a participant id). The rest are its `facts`, each `[label, value]` or `{label, value, type?, unit?}`. There is no `subtitle` and no bare `value`.

- **In a list**, a record is one line in a table: its stem, its id, then the lens's `columns`, each under its label in a band that names every column. `columns` is everything after the id, in priority order: `title`, `status`, `age`, `owner`, or a fact label. The default is `title`, `status`, `age`, `owner`; a list may put anything after the id. The id keeps its width, the first column takes what is left (at least sixteen characters, and the only one ever cut short), and the others are as wide as what they hold; when they do not all fit, the last listed is left out first. **Table** is one table. **Groups** is one table per group, each band carrying the group's name above the same labels, so a heading is never read as a row. The operator chooses what to group by from the Groups control (the terminal's `g`): the five states, or any column but the title and a time; a lens may set the default (`groupBy:'Owner'`). The field a list is grouped by is the group's heading, so it is not also a column. Set `columns` on the snapshot, or on a lens to override; a lens with the id `inbox` configures that built-in view.
- **A record this client just created is opened.**
- **In the explorer**, the head is the id and the title, then what may be done. Below it are sections of rows: where it stands (`lead`: one sentence, one detail, one figure), **Details** (every field), supporting `blocks`, and Activity. Space left over is always at the bottom.

```js
lead: {
  headline: 'The replay is one posting short.',
  detail: 'The last write did not reach the rebuilt index. The current index stays live.',
  figure: {type:'comparison', title:'Posting count',
    rows:[['Source','12,480'],['Replay','12,479'],['Difference','−1 posting']]}
}
```

**Evidence is rows.** Every block, whatever its `type`, becomes the same row: a label, an optional track, a value. Pick the type by what the kernel knows:

| The kernel knows | Type | Block rows |
| --- | --- | --- |
| an expected and an observed value | `comparison` | expected, observed, difference |
| a value against a range or a target | `meter` | `[label, value, target?]`; block `max`, `unit` |
| what a decision would alter | `change` | `[what, from, to]` |
| ordered phases with a size | `trace` | `[phase, size]` |
| words, or labelled values | any other type | `text`, `[label, value]` |
| other records this one holds or depends on | `links` | `[recordId, title]` |

A kind of your own is a pure function from a block to rows, registered once and drawn by both surfaces: `mountWorkbench(…, {blocks:{quota}})`, `createTerminal(…, {blocks:{quota}})`, where `quota = block => [{label, value, strong?, track?: {from, to, next?}}, {text}, {record, label}]`. It returns data, never markup, so it cannot change how a record is built. A view that isn't a record or a list is a stage for a lens: `{stages:{matrix}}` — either a string renderer `(view, h) => html` or a stateful lifecycle `{mount(el, view, h), update(el, view, h), destroy(el)}` with `h.tokens()` resolving live phase colors and fonts for SVG/Canvas.

**Rules the infrastructure applies, so you don't have to remember them:**

- **State is marked once, on the record.** The stem belongs to a record's row. Group headings, sections, figures and buttons carry no state colour. The ledger is the one summary.
- **One button shape; emphasis is the operation's.** Every button is the same shape. The first offered action is filled; one with `input` ends in `…`; `tone:'danger'` is coloured in the row and solid once armed. There is no style to choose and no symbol inside. The phase supplies the colours.
- **One type scale.** Largest to smallest: the application's name beside its logo mark (the mark alone when the rail is collapsed), a record's title, a heading (a group in the list, a section in a record), a label (a column, a field). Nothing else sets a size.
- **The control strip starts with who is connected.** One button holding the agent symbol, always first and always in the same place (when participants, `connect` info, or `{ chat }` is mounted); then the workspace actions this application offers, each with its key; then what just happened. When `{ chat }` is mounted without a roster, pressing it toggles the assistant chat directly; with a roster, its list shows each participant as a state mark (what they report they are doing) and an id, nothing more — pressing one opens a chat when `{ chat }` is mounted, and unread replies are counted beside them and mark the button. The last row says how anything else joins.
- **A title that only repeats the id is not drawn** beside it. Leave such a title out of a lens's `columns` too.
- **The explorer's bar** runs edge to edge with no gap. On the left, nearest the list: close and expand. On the right, what is the same for anything open: who owns it (a menu to take it, give it to anyone connected, or release it), a chat toggle when `{ chat }` is mounted, and its id to copy. The stepper takes all the room between, its left half going back and its right half forward through the visible rows. Application and record actions do not go here; they are the record's own row.
- **Activity and chat are different servers and are never folded.** Activity (`history`) is what happened to a record through the domain API: a transition, whoever made it. Chat lives on an optional [`ChatApi`](../dist/chat.d.ts) adapter to an agent runtime: it never touches a record's `version`, `Activity`, or `Snapshot.revision`, and never invalidates a decision someone is about to confirm.
- **The workbench mounts chat as a peer pane (`{ chat }`).** `.dg-chat-pane` opens beside the list and record (never replacing or hiding the record's sections) and auto-collapses the left rail to its icon strip while open, restoring the rail on close unless manually collapsed. Turns show user prompts on the right (with `about` record chips) and agent items (`text`, collapsible `thought`, `step`, and inline typed `ask`) on the left, with `Stop` when `chat.stop` is offered. The field is pinned at the foot (Enter sends, Shift+Enter breaks the line), follows the newest turn unless scrolled back, and keeps drafts. Omit `{ chat }` for zero chat UI. The terminal stays a pure operational TUI (in Rex, agents already live in adjacent panes).
- **Sentence case, everywhere.** Everything the interface says starts with a capital and is otherwise lower case: labels, headings, buttons, and domain statuses (`mismatch` is shown as *Mismatch*). Only names, identifiers and units keep their own (`RUN-184`, `Atlas`, `84 ms`). Never transform case in CSS.
- **One agent symbol.** A participant that is an agent carries the agent symbol beside its id wherever it appears. That is the only place the two are told apart.
- **Ids first.** A record is named by its id, then its title, in a row, at the head of its explorer, in a link and in a search result. A reference to another record or an agent shows its id.
- **One font and two text colours in a record.** Values in the content colour, labels in the secondary colour, emphasis by weight.
- **What happened shows on the thing it happened to.** While the kernel answers, the pressed button carries the wait and its siblings lock. When it lands, the row takes its new state and place, the control strip names the transition with the record's new stem and opens it, and the record's Activity gains the entry. An operation that starts work elsewhere leaves the record in a working state; the stem and a meter carry it until the next transition.

Run `<app> lint` (or `lintSnapshot(snapshot)`) against your adapter and `npm run audit -- <app-dir>` against your code. Lint reports a participant state outside the five and, per record: a value with no label (`subtitle`, `value`), a label that names two things, a column that is not a field, a missing or restated headline, an over-long headline or detail, an oversized figure, facts that repeat the bar or the row, an argument encoded in an action id, a destructive action with no stated consequence, unauthored activity, a core-action key that is taken, a banned word for a signal, a lens that only narrows another view, and any label that isn't sentence case. Audit fails CSS that transforms case or restyles a `.dg-*` primitive. **An adapter isn't done until lint prints `composition ok` and audit passes.**

## Authority, latency and tests

- Return a complete authorized snapshot at a monotonically increasing **revision**. Treat it as immutable. An actionable record also needs a **version**. Change that version when its decision context changes. The client indexes each revision, caches the current slice, preserves selection by ID, coalesces invalidations, discards late replies and applies the reply to its own operation before any hinted refresh.
- Use `client.dispatch` for local navigation. Use `client.prepare` then `connection.invoke(action, {confirmed, input})` for writes. Recheck `{id,target,version,confirmed,input}`, permissions and all preconditions atomically on the server, and reject input the offered schema doesn't describe. Never accept the principal from that payload. Confirmation is intent, not permission. Failed writes refresh but are never automatically replayed. Errors carry a stable `code` (`stale`, `forbidden`, `unconfirmed`, `invalid_input`, `unavailable`, `not_found`).
- Describe every operation once. [Relay's table](../examples/relay/core.js) is the source for the offered actions, `GET /api/help`, the CLI's `ops` and `do`, and the MCP tool list. A held read (`GET /api?after=N`) lets a script or agent wait for the next change with one request.
- This adapter assumes the authorized working set fits locally. It does **not** implement remote pagination, full-text indexing at server scale or list virtualization. Projection stays under 20 ms to 10,000 records; the wire (about 760 bytes a record, resent whole per change) and the unvirtualized list (a frame at about 1,000 rows) give out first. For larger kernels, move search and aggregates behind revision-bound reads, send changed records rather than snapshots, and fetch heavy evidence on selection. Never present a page-local search as global.
- Relay is an ephemeral loopback example, not an authenticated or formally verified server. [The host](../examples/host.mjs), [CLI/TUI](../dist/cli.js) and [MCP stdio](../dist/mcp.js) are transports, not authorities. For MCP, launch `node /absolute/path/to/examples/relay/mcp.mjs` with the server running. The demo Atlas identity can search and inspect the workspace, act on its own assignments, hand them back and ask the operator a question. Real deployments must bind authenticated identities and scope reads as well as writes.
- Test a replay against the same snapshot and command sequence without rendering. Include stale responses, lost access, a selected row leaving a lens, and two clients racing to act. The terminal is a state machine too: feed `createTerminal` keys and compare frames. See [client tests](../tests/client.test.mjs), [kernel and authority tests](../tests/relay.test.mjs), [terminal replays](../tests/terminal.test.mjs) and [live cross-client tests](../tests/browser.mjs).
