---
name: compose-client
description: Compose a Web GUI, TUI, CLI, or MCP client over any callable API or syscall table using Design Grammar primitives without duplicating state or inventing ad-hoc CSS.
---

# Compose a Client Over Any Application API

Use this playbook when building a Web GUI, TUI, CLI, or MCP surface over an existing core/API server. **The API server owns truth, validation, and authority; Design Grammar provides the visual language, inherited primitives, and responsive client plumbing.**

## 1. Vendor Only the Targets You Need

```bash
node /path/to/design/scripts/vendor.mjs install \
  --out ./vendor/design \
  --targets web,terminal,theme
```

- `web`: `tokens.css`, `tokens.ts`, `states.json`, `grammar.css`, `grammar.js`, `client.js`, `chat.js`, `workbench.js`, `workbench.css`, `http.js` (+ `.d.ts`).
- `terminal`: `states.json`, `tokens.ts`, `terminal.js`, `terminal-host.js`, `cli.js`, `mcp.js`, `http.js`, `client.js`, `grammar.js` (+ `.d.ts`).
- `rust` / `swift` / `go` / `lua`: native language tokens (`tokens.rs` and `tokens.swift` include host-respecting ANSI-16 TUI helpers).
- `theme`: `theme.rex.json`, `theme.ghostty`.
- Never hand-edit vendored files. Run `vendor.mjs verify --out ./vendor/design` in CI.

## 2. Adapt Your API to `ClientApi`

Your core exposes whatever callable API or syscall table fits its domain. Adapt it to `ClientApi` in `vendor/design/client.d.ts`:

- **`snapshot()`** → immutable authorized `Snapshot` at a monotonic `revision` (include `epoch` if the server can restart and reset revisions to `1`).
- **`invoke({id, target, version, confirmed, input})`** → executes one server-validated operation and returns the updated `Snapshot` (or throws with a stable `code`: `stale`, `forbidden`, `unconfirmed`, `invalid_input`, `unavailable`, `not_found`).
- **`subscribe(notify, onStatus)`** *(optional)* → pushes revision hints or snapshots; `connect()` coalesces bursts, discards late replies, and heals across reconnects/epoch resets.
- **`help()` and `after(revision)`** *(optional; required by `cli.js` `ops`/`wait` and `mcp.js`)* → returns `{operations}` and holds a read until a revision newer than `revision`.

**Optional reference transport (`vendor/design/http.js`):** You do not have to adopt a prescribed backend protocol. If you want zero-adapter wiring over HTTP+SSE or a single WebSocket, `remote(base)` (`GET/POST {base}/api`, `GET {base}/api/help`, `GET /events`) and `realtime(url)` (correlated `{id, method, params}` / `{id, result|error}` / `{type:'changed', revision, epoch?}`) return a ready-made `ClientApi`.

## 3. Project Domain State Cleanly

1. **Closed 5-state ontology:** Map every domain status onto `error → blocked → working → done → idle` via `snapshot.ontology`. Never emit vague labels (`Pending`, `Open`, `Waiting`, `In review`, `In progress`, `Approved`, `Resolved`).
2. **Record composition (`spec/client.md`):**
   - `id` first, then `title`. Never emit unlabelled `subtitle` or `value`.
   - One `lead`: `{headline, detail?, figure?}` — one sentence explaining where the record stands and at most one proving figure (`comparison`, `meter`, `change`, `trace`, `links`).
   - All other fields belong in `facts` (`[label, value]` or `{label, value, type?, unit?}`).
   - Sentence case everywhere; only names, IDs, and units keep their own casing.
   - Describe every mutation once with typed `input`, `confirm` consequence when needed, and `tone: 'danger'` for destructive operations; never encode arguments in action IDs.

## 4. Compose Inherited Primitives for the App's POV

- **Web GUI:** Start from `templates/web-starter.html` and mount `mountWorkbench(root, api, {name, storagePrefix, blocks, stages, chat})`, or compose `.dg-*` primitives directly over `createClient()` / `connect()` (`spec/composition.md`).
- **Embedded Agent / Copilot Chat (`vendor/design/chat.d.ts`):** When a Web GUI needs a side-by-side agent/copilot surface, pass an optional `chat` (`ChatApi`) adapter to `mountWorkbench` pointing at your agent runtime/sidecar (`snapshot`, `subscribe`, `send`, optional `stop`, optional `answer`). Never store chat in your domain kernel's `Snapshot` — the agent runtime owns the transcript and calls your domain API through MCP/API. Omit `chat` for zero chat UI.
- **TUI / CLI & MCP (Node 18+, `"type": "module"`):**
  - Pass `open => api` to `main(open, {blocks})` from `vendor/design/cli.js` for the 3-tier `top` / `up` / `ls` ladder and scriptable `do` / `ops` / `lint`.
  - Pass your `ClientApi` (with `help()` and `after()`) to `serveMcp(api, {name})` from `vendor/design/mcp.js`.
- **Shared custom evidence rows (Web GUI + TUI):** Register pure mappers `{blocks: {myType: block => [{label, value, strong?, track?: {from, to, next?}}, {text}, {record, label}]}}` on both `mountWorkbench` and `main` / `createTerminal` (`track` values are `0..=100` percentages).
- **Custom domain views (graphs, traces, diffs, canvases):**
  - Register a lens stage in `mountWorkbench(..., {stages: {graph: {mount(el, view, h), update(el, view, h), destroy(el)}}})`.
  - Read live phase tokens via `h.tokens()` inside `mount` and `update` so SVG/Canvas visuals adapt across `dusk`, `day`, and `bluehour` without raw hex colors.
  - Style only your own classes inside `.dg-stage` using `var(--*)`; never restyle `.dg-*` primitives or use `text-transform`.

## 5. Completion Gates (Not Done Until All Pass)

```bash
# 1. Live composition check -> must print "composition ok"
node ./cli.mjs lint

# 2. Downstream token, CSS, and TUI hygiene audit -> must exit 0
node /path/to/design/scripts/audit.mjs ./web ./cli.mjs ./mcp.mjs

# 3. Vendored integrity check -> must exit 0
node /path/to/design/scripts/vendor.mjs verify --out ./vendor/design
```
