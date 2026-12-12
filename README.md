# design

Reusable, brand-agnostic UI infrastructure for **Web GUIs**, **Terminal UIs (TUIs)**, and **native macOS (Swift)** — built in two parts:

1. **A calibrated design language:** three solar phases (**Dusk**, **Day**, **Blue Hour**), ceramic tonal stepping, and a closed 5-state ontology (`error → blocked → working → done → idle`) with physical stems, gated by WCAG 2.2 AA, APCA Lc, and OKLCH monotonicity checks.
2. **Composable, fast client infrastructure for coding agents:** inherited primitives (`.dg-*`, headless `ClientApi`, optional decoupled `ChatApi`, `workbench`, `terminal`, `cli`, `mcp`, and optional `http`/`ws` transports) so an agent can compose a polished GUI and TUI over any callable API or syscall table without bending the backend to a UI framework.

[Client contract](spec/client.md) · [Compose custom views](spec/composition.md) · [TUI grammar](spec/tui-grammar.md) · [Vendor targets](spec/vendor.md) · [Export DTCG](spec/interchange.md)

## Try Relay

One callable API, four clients: a browser workbench (HTTP+SSE or single-socket WebSocket via `?transport=ws`), an interactive TUI, a scriptable CLI, and an MCP stdio bridge. The domain kernel owns records, versions, validation, and allowed actions; optional agent chat (`ChatApi`) runs on its own decoupled peer pane so clicking a record never loses record data.

```sh
npm run demo                 # http://127.0.0.1:4173/ · ephemeral, loopback only
npm run relay -- top         # second terminal; ? for keys
npm run relay -- lint        # composition check (prints "composition ok")
node examples/relay/cli.mjs ls --lens replay --filter ledger --json
node examples/relay/cli.mjs do run.retry RUN-184   # the same operation as the button
```

Keys: **⌘/Ctrl-K** or **:** searches everything, **/** filters the current view, **j/k** steps through records, **a** acts, **m** opens peer chat (when `{ chat }` is mounted), and **?** / **⌘,** opens settings and keys. Open [`?record=RUN-184`](http://127.0.0.1:4173/?record=RUN-184) to inspect the mismatch or [`?chat=off`](http://127.0.0.1:4173/?chat=off) for a pure domain workbench with zero chat UI.

### Web GUI

Shown across **Dusk** (3-pane `List | Record | Peer Chat` with auto-collapsed logo rail), **Day** (warm parchment light ground with `Groups ⌄ | Table` and `Columns` left-aligned), and **Blue Hour** (slate-blue ceramic surfaces with warm mineral accents and composable record evidence):

<img src="assets/relay-dusk.png" width="880" alt="Relay in Dusk with the decoupled peer ChatApi pane open beside RUN-184: the left rail auto-collapses to the logo mark and icon strip while the list, full composable record, and live agent chat stay visible side by side.">

<img src="assets/relay-day.png" width="880" alt="Relay in Day (light ground): warm parchment ceramic surfaces, full logo mark and wordmark in the rail, left-aligned Groups/Table and Columns controls, and RUN-184 open in the record explorer.">

<img src="assets/relay-bluehour.png" width="880" alt="Relay in Blue Hour: deep slate-blue ceramic surfaces with warm mineral accents, proportional Ledger Rail, and the RUN-184 composable record explorer (comparison, Details, and elapsed trace).">

### Developer TUI

Pure host-respecting ANSI-16 (`dist/theme.rex.json`, `dist/theme.ghostty`), `Commit Mono`, and the 3-tier `top` / `up` / `ls` ladder carrying the exact same 5-state contract (`error` → `blocked` → `working` → `done` → `idle`) with zero cell backgrounds or 24-bit RGB escapes — shown across **Dusk**, **Day**, and **Blue Hour** ([`specimens/terminal.html`](specimens/terminal.html)):

<img src="assets/terminal-dusk.png" width="880" alt="Developer TUI in Dusk: pure ANSI-16 on warm ceramic dark ground with Commit Mono, physical Unicode status stems, Braille sparklines, and non-locking record inspector.">

<img src="assets/terminal-day.png" width="880" alt="Developer TUI in Day (light ground): pure ANSI-16 host-respecting light theme with Commit Mono and physical Unicode status stems.">

<img src="assets/terminal-bluehour.png" width="880" alt="Developer TUI in Blue Hour: pure ANSI-16 with Commit Mono, physical Unicode status stems, Braille sparklines, and non-locking record inspector.">

### Native macOS (Swift / AppKit)

[`thunk`](https://github.com/1zeroone0/thunk) — a zero-dependency spatial outline scratchpad and POSIX `termios` TUI — consumes vendored [`dist/tokens.swift`](dist/tokens.swift) directly (`PhasePalette.*.nsColor` and `StatusSignal`), transferring the ceramic tonal stepping, recessed wells, and drawn 5-state stems to native AppKit across **Dusk**, **Day**, and **Blue Hour**:

<img src="assets/thunk-dusk.png" width="880" alt="Native macOS AppKit app (thunk) in Dusk driven by dist/tokens.swift: warm obsidian ceramic columns, drawn physical 5-state stems, recessed wells, and focused thread elevation.">

<img src="assets/thunk-day.png" width="880" alt="Native macOS AppKit app (thunk) in Day (light ground) driven by dist/tokens.swift: warm parchment ceramic surfaces with deep mineral status stems and recessed wells.">

<img src="assets/thunk-bluehour.png" width="880" alt="Native macOS AppKit app (thunk) in Blue Hour driven by dist/tokens.swift: deep mineral slate-blue ceramic surfaces with drawn physical 5-state stems.">

---

## Architecture

<img src="assets/grammar.svg" width="880" alt="Architecture of design: source tokens with DTCG export, optional 1-file brand overrides, and the closed 5-state contract compile through build-tokens.mjs and check.mjs (WCAG 2.2 AA and schema checks) into zero-dependency dist outputs (tokens.css, grammar.css, grammar.js, multi-language tokens including Swift, terminal themes) consumed by Web GUIs, native macOS tools, and Developer TUIs and gated downstream by audit.mjs.">

## What's Inside

- **`tokens/`** — Canonical semantic source tokens (`base.tokens.json`, DTCG `2025.10` export via `scripts/schema.mjs`), closed 5-state contract (`states.json`), JSON schema, and a 1-file `brands/enterprise.example.tokens.json` override.
- **`dist/`** — Zero-dependency committed outputs with strict TypeScript declarations:
  - **Tokens & Themes:** `tokens.css` (auto-derived ceramic elevation/well variables + `mineral` / `accentInk` accents), `tokens.ts`, `tokens.rs` (tokens + host-respecting Rust ANSI-16 TUI helpers), `tokens.go`, `tokens.lua`, `tokens.swift` (AppKit/SwiftUI + Swift `TUIGrammar`), `states.json`, `theme.rex.json`, `theme.ghostty`.
  - **Structural Primitives & Runtime:** `grammar.css` + `grammar.js` (`projectState`, `computeLedgerSegments`, `bindGrammarKeys`, `initPreferences`, `formatStepper`).
  - **Client Infrastructure & Optional Transports:** `client.js` (headless projection, FIFO mutation lane, epoch-safe coalescing, `lintSnapshot`), `chat.js` (optional decoupled `ChatApi` reducer for embedded GUI agent/copilot runtimes), `workbench.js` + `workbench.css` (record-first Web GUI, peer chat pane, auto-collapsing rail, `Columns` customization + CSV export + sticky-ID horizontal scroll, stateful `.dg-stage` with live `tokens()`), `terminal.js` + `terminal-host.js`, `cli.js`, `mcp.js`, and optional `http.js` (`remote()` HTTP+SSE + `realtime()` WebSocket).
- **`templates/web-starter.html`** — App-agnostic entry point for `mountWorkbench` (`examples/relay/` holds the example kernel and demo page).
- **`scripts/`** — `build-tokens.mjs` emitter, `check.mjs` deterministic repo gate, `vendor.mjs` hash-locked selective distribution, and `audit.mjs` downstream conformance linter.
- **`spec/` & `skills/`** — Concise specifications (`client.md`, `composition.md`, `tui-grammar.md`, `vendor.md`, `interchange.md`) and agent playbooks (`AGENTS.md` symlinked to `CLAUDE.md`, `skills/compose-client/SKILL.md`, `skills/rebrand/SKILL.md`).
- **`specimens/`** — Interactive reference studies (`workbench.html`, `terminal.html`).

## Quickstart

```bash
# Re-emit token artifacts from tokens/base.tokens.json
npm run build

# Run repo gates (schema, WCAG 2.2 AA, APCA Lc, OKLCH ladder, dist freshness, unit tests, audit)
npm run check

# Additional integration gates (Rust/Swift toolchains; Playwright with Chromium)
npm run check:rust
npm run check:swift
npm run check:browser

# Selectively vendor and verify a downstream bundle (writes design.lock)
npm run vendor -- install --out ../app/vendor/design --targets web,terminal
npm run vendor -- verify --out ../app/vendor/design

# Swap in a 1-file brand override and verify WCAG 2.2 AA + emitted outputs
npm run rebrand -- tokens/brands/enterprise.example.tokens.json --out /tmp/design-brand --with-grammar
npm run check:brand -- tokens/brands/enterprise.example.tokens.json --out /tmp/design-brand --with-grammar

# Audit any downstream app built with this grammar
npm run audit -- /path/to/your-app/src
```

## Core Principles

1. **Two-Server Client Boundary:** `ClientApi` speaks pure domain state and transitions; optional `ChatApi` connects to an agent runtime as a peer pane without ever writing chat into the domain kernel or hiding record data.
2. **Closed 5-State Ontology (`error` → `blocked` → `working` → `done` → `idle`):** Project domain enums onto 5 physical stems across Web and Terminal (`┆`/`╍`, `┃`/`━`, `╵`/`─`, `•`/`·`, `◦`/`·`).
3. **Ceramic Tonal Stepping over Box Soup:** Calibrated luminance steps (`canvas → surface → surface-subtle → surface-raised`), `mineral` navigation/focus accents, `accentInk` primary action fills, zero `#000000`/`#ffffff`, zero `backdrop-filter`.
4. **Composable Primitives, Never Rigid Sameness:** Pull the blocks that fit your API (`Control strip`, `Ledger Rail`, `Groups / Table` with `Columns` customization, record explorer with row-based evidence and custom `blocks`) and mount bespoke domain views inside `.dg-stage` using live `tokens()`.
5. **Typography (Open Source Defaults, 1-File Swappable):** `Instrument Sans` (display) + `Inter` (UI, `tabular-nums`) + `Commit Mono` (terminal & machine literals).

## License

[MIT](LICENSE)
