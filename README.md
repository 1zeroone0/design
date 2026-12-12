# design

Reusable, brand-agnostic UI infrastructure for **Web GUIs**, **native macOS**, and **Terminal UIs (TUIs)** — built for systems engineers shipping polished front ends over real kernels across TypeScript, Rust, Go, Lua, and Swift, and structured for deterministic consumption by coding agents without forcing rigid sameness.

## Try Relay

One API, four clients: a browser workbench (HTTP+SSE or single-socket WebSocket via `?transport=ws`), a terminal, a scriptable CLI and an MCP bridge. The server supplies the records, participants and allowed operations. The same record can appear in Inbox, a domain lens and search results without duplicating state.

```sh
npm run demo                 # http://127.0.0.1:4173/ · ephemeral, loopback only
npm run relay -- top         # second terminal; ? for keys
node examples/relay/cli.mjs ls --lens replay --filter ledger --json
node examples/relay/cli.mjs do run.retry RUN-184   # the same operation as the button
```

Use **⌘/Ctrl-K** to search everything, **/** to narrow the current view, **j/k** to inspect adjacent records and **a** to act. Every operation is described once and reaches all four clients with the same typed input; whoever acts, the others see who and what. Try [the mismatch explorer](http://127.0.0.1:4173/?phase=bluehour&record=RUN-184) and compare the source with the replay.

[Wire your own API](spec/client.md) · [Vendor selected targets](spec/vendor.md) · [Export DTCG](spec/interchange.md) · [Compose custom screens](spec/composition.md)

<img src="assets/relay-bluehour.png" width="880" alt="Relay Inbox in Blue Hour: brand mark and wordmark in the rail, left-aligned Groups/Table and Columns controls, and the full RUN-184 composable record explorer (comparison, Details, and elapsed trace).">

<img src="assets/relay-dusk.png" width="880" alt="Relay in Dusk with the decoupled peer ChatApi pane open beside RUN-184: the left rail auto-collapses to the logo mark and icon strip while the list, full record, and live agent chat stay visible side by side.">

## Architecture and original visual studies

<img src="assets/grammar.svg" width="880" alt="Architecture of design: source tokens with DTCG export, optional 1-file brand overrides, and the closed 5-state contract compile through build-tokens.mjs and check.mjs (WCAG 2.2 AA and schema checks) into zero-dependency dist outputs (tokens.css, grammar.css, grammar.js, multi-language tokens including Swift, terminal themes) consumed by Web GUIs, native macOS tools, and Developer TUIs and gated downstream by audit.mjs.">

The operational **Web GUI** ([`specimens/workbench.html`](specimens/workbench.html)) separates surfaces with calibrated ceramic tonal stepping, a proportional Ledger Rail where the status bar *is* the filter strip, and a live `Agents` departures board — shown across **Dusk**, **Day**, and **Blue Hour** (with the non-locking 5-slot Inspector open):

<img src="assets/workbench-dusk.png" width="880" alt="Operational Web GUI in Dusk: ceramic tonal stepping, proportional Ledger Rail, live Agents departures board, and continuous physical status walls.">

<img src="assets/workbench-day.png" width="880" alt="Operational Web GUI in Day (light ground): warm parchment ceramic surfaces with deep Southwest mineral status walls and WCAG 2.2 AA contrast.">

<img src="assets/workbench-bluehour.png" width="880" alt="Operational Web GUI in Blue Hour with a record open in the non-locking side-by-side 5-slot Universal Inspector (Header + Stepper, Identity & State, 2x2 Facts, Action Gate, and Activity).">

The **Developer TUI** ([`specimens/terminal.html`](specimens/terminal.html)) carries the exact same 5-state contract (`error` → `blocked` → `working` → `done` → `idle`) in pure host-respecting ANSI-16 and `Commit Mono` with `OSC 7501/7577` wire signals — shown across **Dusk**, **Day**, and **Blue Hour**:

<img src="assets/terminal-dusk.png" width="880" alt="Developer TUI in Dusk: pure ANSI-16 on warm ceramic dark ground with Commit Mono, live agent departures strip, physical Unicode status stems, Braille sparklines, and 5-slot inspector.">

<img src="assets/terminal-day.png" width="880" alt="Developer TUI in Day (light ground): pure ANSI-16 host-respecting light theme with Commit Mono and physical Unicode status stems.">

<img src="assets/terminal-bluehour.png" width="880" alt="Developer TUI in Blue Hour: pure ANSI-16 with Commit Mono, live agent departures strip, physical Unicode status stems, Braille sparklines, and 5-slot inspector.">

On **Native macOS (Swift / AppKit)**, [`thunk`](https://github.com/1zeroone0/thunk) — a zero-dependency spatial outline scratchpad and POSIX `termios` TUI — consumes vendored [`dist/tokens.swift`](dist/tokens.swift) directly (`PhasePalette.*.nsColor` and `StatusSignal`), proving the ceramic tonal stepping, recessed wells, and drawn physical 5-state stems transfer cleanly to a completely different UI topology across **Dusk**, **Day**, and **Blue Hour**:

<img src="assets/thunk-dusk.png" width="880" alt="Native macOS AppKit app (thunk) in Dusk driven by dist/tokens.swift: warm obsidian ceramic columns, drawn physical 5-state stems, recessed wells, and focused thread elevation.">

<img src="assets/thunk-day.png" width="880" alt="Native macOS AppKit app (thunk) in Day (light ground) driven by dist/tokens.swift: warm parchment ceramic surfaces with deep mineral status stems and recessed wells.">

<img src="assets/thunk-bluehour.png" width="880" alt="Native macOS AppKit app (thunk) in Blue Hour driven by dist/tokens.swift: deep mineral slate-blue ceramic surfaces with drawn physical 5-state stems.">

A personal editorial expression built on the same tokens — five solar phases and an atmospheric monument, kept strictly separate from the operational grammar — is live at [roone.dev](https://roone.dev).

---

## What's Inside

- **`tokens/`** — Canonical semantic source tokens with a **DTCG `2025.10`** exporter (`base.tokens.json`), closed 5-state contract (`states.json` backed by Rex `OSC 7501/7577` + OSTEP), JSON schema, and a 1-file `brands/enterprise.example.tokens.json` override.
- **`dist/`** — Zero-dependency, pull-off-the-shelf outputs:
  - **Tokens & Language Outputs:** `tokens.css` (semantic colors + auto-derived ceramic elevation/well variables for any dark or light brand), `tokens.ts`, `tokens.rs` (tokens + host-respecting Rust ANSI-16 TUI helpers), `tokens.go`, `tokens.lua`, `tokens.swift` (AppKit/SwiftUI + Swift `TUIGrammar`), `states.json`, `theme.rex.json`, `theme.ghostty`.
  - **Structural Primitives & Runtime:** `grammar.css` (framework-agnostic `.dg-*` layout, ceramic slabs, physical `[data-state]` stems, Ledger Rail, 5-slot Inspector, `.dg-stage` custom domain canvas) + `grammar.js` / `grammar.d.ts` (`projectState`, `computeLedgerSegments`, `bindGrammarKeys`, `initPreferences`, `formatStepper`).
  - **Client & Optional Transports:** `client.js` (headless projection, FIFO write lane, epoch-safe coalescing, lint), `chat.js` (optional decoupled `ChatApi` reducer for embedded GUI agent/copilot runtimes), `workbench.js` + `workbench.css` (Web GUI with stateful `.dg-stage`, live `tokens()`, and optional side-by-side chat primitive), `terminal.js` + `terminal-host.js` (TUI state machine + TTY host), `cli.js`, `mcp.js`, and optional `http.js` (`remote()` HTTP+SSE + `realtime()` WebSocket) — all with strict TypeScript declarations.
- **`templates/`** — `web-starter.html` (app-agnostic `ClientApi` starter). Relay's demo server, fixture, and page live in `examples/relay/`, not in the renderer.
- **`spec/composition.md` & `spec/client.md`** — Concise guides covering non-negotiable polish invariants, the `ClientApi` boundary, composable blocks, and custom domain views.
- **`scripts/`** — Zero-dependency `build-tokens.mjs` emitter, `check.mjs` repo gate (schema + WCAG 2.2 AA + APCA Lc + OKLCH surface-ladder monotonicity + freshness + runtime tests), `vendor.mjs` hash-locked selective distribution, and `audit.mjs` downstream conformance linter.
- **`specimens/`** — Original interactive visual studies:
  - [`specimens/workbench.html`](specimens/workbench.html) — Operational Web GUI visual study.
  - [`specimens/terminal.html`](specimens/terminal.html) — Developer TUI visual study (host-respecting ANSI-16, `top`/`up`/`ls`, `118`/`54`-col collapse).
- **`AGENTS.md`** *(symlinked to `CLAUDE.md`)*, **`skills/compose-client/SKILL.md`**, & **`skills/rebrand/SKILL.md`** — Agent playbooks for composing clients over any callable API or swapping in an internal style guide.

## Quickstart

```bash
# Re-emit token artifacts from tokens/base.tokens.json
npm run build

# Run all repo gates (schema + WCAG 2.2 AA + dist freshness + grammar runtime + hygiene)
npm run check

# Additional integration gates (Rust/Swift toolchains; Playwright with Chromium installed)
npm run check:rust
npm run check:swift
npm run check:browser

# Selectively vendor and verify a downstream bundle (includes design.lock)
npm run vendor -- install --out ../app/vendor/design --targets web,terminal
npm run vendor -- verify --out ../app/vendor/design

# Swap in an internal/corporate style guide and verify WCAG 2.2 AA + emitted outputs
npm run rebrand -- tokens/brands/enterprise.example.tokens.json --out /tmp/design-brand --with-grammar
npm run check:brand -- tokens/brands/enterprise.example.tokens.json --out /tmp/design-brand --with-grammar

# Or emit tokens + grammar primitives directly into an external app directory
node scripts/build-tokens.mjs --brand /path/to/corp.tokens.json --out /path/to/app/vendor/design --with-grammar

# Audit any downstream app built with this grammar
npm run audit -- /path/to/your-app/src
```

## Core Grammar Principles

1. **Closed 5-State Signal (`error` → `blocked` → `working` → `done` → `idle`):** Project domain enums onto 5 physical states across Web and Terminal (`┆`/`╍` dotted red error, `┃`/`━` solid amber blocked wall, `╵`/`─` open blue working stroke, `•`/`·` settled green dot, `◦`/`·` muted idle dot).
2. **Ceramic Tonal Stepping over Box Soup:** Separate surfaces with calibrated matte luminance steps (`canvas → surface → surface-subtle → surface-raised`), never pure `#000000`/`#ffffff`, stacked 1px card borders, or `backdrop-filter`.
3. **Composable Blocks, Not Rigid Sameness:** Pull the pieces that match your kernel (`Shell`, `Control strip`, `Ledger Rail`, `Slabs / Table`, `Record explorer`) and mount custom domain views (graphs, traces, diffs, canvases) inside `.dg-stage` using the same tokens and stems.
4. **Non-Locking Inspection & Two-Ring Keys:** Selecting a record opens beside the workspace (`Side by side` ↔ `Expand`); outer ring (`⌘K` / `:`) searches and dispatches, inner ring (`/`) filters inline.
5. **Typography (100% Open Source Defaults, 1-File Swappable):** `Instrument Sans` (display) + `Inter` (UI, `tabular-nums`) + `Commit Mono` (terminal & machine literals).

## License

[MIT](LICENSE)
