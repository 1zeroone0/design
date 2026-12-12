# Composition Guide — Invariants, Building Blocks & App POV

This repository is reusable UI infrastructure: pull the calibrated tokens, structural stylesheet, and behavior runtime off the shelf so your front end matches the polish of your underlying kernel — while staying free to shape each screen around the application's own point of view.

---

For an API-backed shell, start with [the client contract](client.md). Use `mountWorkbench` for the full interaction model, or `createClient` when the domain calls for a different layout. Do not bind a second set of global keys over the mounted workbench.

## 1. The Polish Floor (Non-Negotiable Invariants)

Keep these fixed across every app and every brand swap:

1. **Ceramic tonal stepping over box soup:** Separate surfaces with matte luminance steps (`--canvas` -> `--surface` -> `--surface-subtle` -> `--surface-raised`), never stacked 1px card borders, pure `#000000`/`#ffffff`, or `backdrop-filter`.
2. **WCAG 2.2 AA contrast:** Every brand override must pass `4.5:1` text and `3.0:1` UI/stem contrast via `npm run check:brand`.
3. **Closed 5-state signal (`error` -> `blocked` -> `working` -> `done` -> `idle`):** Project any domain-specific status enum onto these 5 signals using `projectState()` (Web/TS) or `DomainProjection` (Rust). Render state through physical `[data-state]` stems — never generic colored pills or vague words (`Pending`, `In review`, `In progress`, `Waiting`, `Open`, `Approved`, `Resolved`).
4. **Typography discipline:** Use `--font-display` for titles/metrics, `--font-ui` with `tabular-nums` for body/tables, and `--font-mono` for IDs, code, and terminals. Never hardcode ad-hoc font stacks.
5. **Non-locking inspection:** Selecting an item opens its inspector beside the workspace (`Side by side` <-> `Expand`), never behind a blocking modal dialog. Reserve modals for outer search (`⌘K`) and destructive Tier-2 confirmation.
6. **Two-ring keyboard ergonomics:** Outer ring (`⌘K` / `:`) for global search & dispatch; inner ring (`/`) for inline filtering; `Esc` unwinds sheets -> inspector -> filter. Wire via `bindGrammarKeys()`.

---

## 2. Composable Building Blocks (Pick What Fits Your POV)

Import `dist/tokens.css`, `dist/grammar.css`, and `dist/grammar.js` (or start from `templates/web-starter.html`). **You do not have to include every block on every screen** — assemble only what serves the kernel you are exposing:

| Block | Classes / API | When to use |
| --- | --- | --- |
| **App Shell & Rail** | `.dg-shell`, `.dg-rail`, `.dg-workspace`, `.dg-pane` | Multi-view apps; omit `.dg-rail` for focused single-screen tools. |
| **Editorial Header** | `.dg-header`, `.dg-title`, `.dg-stats`, `.dg-stat` | Every top-level view (flush-left 42px title + right-aligned 26px tabular metrics). |
| **Proportional Ledger Rail** | `.dg-ledger` + `computeLedgerSegments()` | Any queue, fleet, run list, or backlog where state distribution matters. |
| **Live Agent Departures Board** | `.dg-agent-board`, `.dg-agent-cta`, `.dg-agent-tile` | Only when the app actually runs autonomous agents or background workers. |
| **View Controls Toolbar** | `.dg-toolbar`, `.dg-filter-input`, `.dg-segmented` | Filterable collections (`Groups / Table`, `Comfortable / Compact`). |
| **Slabs & Lists / Table** | `.dg-slab`, `.dg-row` or `.dg-table-shell`, `.dg-table-row` | Grouped queues or sortable tabular ledgers (adjacent `error`/`blocked` rows fuse into continuous walls). |
| **5-Slot Universal Inspector** | `.dg-inspector` (`[data-slot="header\|identity\|facts\|gate\|sections"]`) | Any inspectable record, job, run, or approval gate (`formatStepper()` for `01 / 05`). |
| **Custom Domain Stage** | `.dg-stage`, `.dg-stage-head`, `.dg-code` | **Your app's bespoke POV:** graphs, DAGs, proof trees, traces, diffs, query consoles, canvases, or live telemetry. |
| **Floating Sheets** | `.dg-scrim`, `.dg-palette`, `.dg-popover`, `.dg-confirm`, `.dg-toast` | `⌘K` search/dispatch, bottom-left settings, destructive Tier-2 confirmation, transient status. |

---

## 3. Building Custom Domain Views Inside the Grammar

When your application's POV is not a queue (e.g., a state-machine visualizer, trace flamegraph, query REPL, or simulation workbench):

- Mount your custom view inside `.dg-stage` inside `.dg-pane-scroll` (or full-height inside `.dg-pane`).
- Style custom SVG/Canvas/DOM visuals using `var(--surface-raised)`, `var(--stroke-subtle)`, `var(--content)`, `var(--meta)`, and the 5 semantic state tokens (`--danger`, `--warning`, `--info`, `--success`, `--meta`).
- Reuse `[data-state]` + `.dg-stem-mini` for status legends and node markers, and `.dg-inspector` when clicking a node/span/cell opens details.
- If a custom widget handles arrow keys (`↑`/`↓`), call `e.stopPropagation()` so `bindGrammarKeys()` does not intercept them.
- Serve ES-module starter pages over local HTTP (e.g., `python3 -m http.server`) rather than `file://`.
- If a visualization legitimately needs a non-token data-viz literal (e.g. a heatmap gradient), mark that line with `/* dg-audit-ignore-line */` or `// dg-audit-ignore-line`.

---

## 4. Terminal UIs (TUIs & CLIs)

For Swift, Rust, Go, Lua, or Node terminal interfaces, read **`spec/tui-grammar.md`** (the TUI counterpart to `grammar.css`):

- Vendor `dist/tokens.swift`, `dist/tokens.rs`, `dist/tokens.go`, `dist/tokens.lua`, or `dist/states.json` (plus `dist/theme.rex.json` / `dist/theme.ghostty` for host terminal themes).
- **Host-theme boundary:** Respect the host terminal's ANSI-16 palette (never paint hardcoded 24-bit RGB or cell backgrounds). Dusk / Day / Blue hour phase lives in the host terminal theme, not the TUI process.
- **Visual restraint:** Use hairline rules (`─`, `│`, `┬`, `┴`), column-0 physical Unicode stems (`┆┃╵•◦`), tight state-colored SGR 7 reverse selection (never full-width inverted bars or boxed frames), proportional `╍━─·` status ledgers, lowercase chrome, and the 3-tier `top` / `up` / `ls` ladder (`118`/`54`-column responsive collapse) demonstrated in `specimens/terminal.html`.
