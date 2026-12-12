# Design Grammar — Agent Instructions

Reusable UI infrastructure for **Web GUIs** and **Terminal UIs (TUIs)**. Pull the calibrated tokens, structural stylesheet, and behavior runtime off the shelf; read `spec/composition.md` to see which invariants stay fixed and which blocks are yours to compose around the application's POV.

Start with `spec/client.md`, `skills/compose-client/SKILL.md`, and `templates/web-starter.html`, not a copy of the specimens. Adapt your application's API or syscall table to `dist/client.d.ts`: the server owns records, version checks, validation and allowed actions; the client owns selection, navigation, coalescing and presentation. Give every record a `lead`: one headline sentence about its state and at most one figure that proves it (`spec/client.md`, *Compose a record*), not a generic metadata dump. A record is an id and labelled, typed fields: the id comes first, nothing is shown unlabelled, nothing is stacked under a title or joined with dots. Supply data, not styling: evidence is rows, every button is one shape and its emphasis follows its operation (`confirm`, `input`, `tone`), state is marked once on the record, and everything the interface says is sentence case. Describe each operation once, with typed input; never encode an argument in an action id or add a mutation that only one surface can reach.

## Commands
- `npm run demo` + `npm run relay -- top` — try the shared API in two clients. `npm run check:browser` (Playwright + Chromium), `npm run check:rust` (Rust TUI helpers), and `npm run check:swift` (Swift) exercise integrations.
- `npm run vendor -- install --targets web,terminal --out <dir>` — selective distribution; see `spec/vendor.md` for verify and update.
- `npm run build` — emit `dist/` token artifacts (`tokens.css`, `tokens.ts`, `tokens.rs`, `tokens.go`, `tokens.lua`, `tokens.swift`, `states.json`, `theme.rex.json`, `theme.ghostty`) from `tokens/base.tokens.json`.
- `npm run check` — hard gate on this repo: source schema and DTCG export, WCAG 2.2 AA contrast (4.5:1 text / 3:1 UI), APCA Lc floors, OKLCH surface-ladder monotonicity, stale `dist/` check, unit tests, and specimen hygiene.
- `npm run rebrand tokens/brands/<name>.tokens.json` — emit `dist/` using a brand/style-guide override (supports `--out <dir>`).
- `npm run check:brand tokens/brands/<name>.tokens.json` — verify a brand override + its emitted outputs (supports `--out <dir>`).
- `npm run audit -- <app-dir>` — downstream conformance linter for any app built with this grammar. An implementation is not done until `audit.mjs` exits `0`.
- `<app> lint` (`npm run relay -- lint`) — composition check of a live adapter: every record has one line to read, one figure, nothing repeated, sentence-case labels. Not done until it prints `composition ok`.

## File Map
- `tokens/base.tokens.json` — canonical source tokens (export DTCG via `node scripts/schema.mjs`) (colors, typography, radii, layout).
- `tokens/states.json` — canonical 5-state contract (`error` -> `blocked` -> `working` -> `done` -> `idle`) backed by Rex `OSC 7501/7577` + OSTEP.
- `tokens/brands/` — 1-file brand overrides (see `skills/rebrand/SKILL.md` when asked to apply an internal/corporate style guide).
- `dist/tokens.*` — zero-dep multi-language token outputs (`tokens.css` includes derived ceramic elevation/well variables for any dark or light brand).
- `dist/grammar.css` + `dist/grammar.js` (`grammar.d.ts`) — importable, framework-agnostic structural primitives (`.dg-*`, `[data-state]`, `[data-slot]`) and headless behavior runtime (`projectState`, `computeLedgerSegments`, `bindGrammarKeys`, `initPreferences`, `formatStepper`).
- `templates/web-starter.html` — app-agnostic web entry point for `dist/workbench.js` (`ClientApi` adapter skeleton + optional `remote()`/`realtime()`, `.dg-stage`, and decoupled `{ chat }` via `dist/chat.js` / `dist/chat.d.ts`). The GUI and `dist/terminal.js` both consume `dist/client.js`.
- `dist/http.js`, `dist/cli.js`, `dist/mcp.js`, `dist/terminal-host.js` — optional HTTP+SSE / WebSocket `ClientApi` transports, the terminal ladder and scriptable operations, MCP tools generated from the operation catalog, and the Node terminal shell. App-agnostic: `examples/relay` supplies only an example kernel and its demo page.
- `skills/compose-client/SKILL.md` & `skills/rebrand/SKILL.md` — concise playbooks for composing clients over any callable API or applying a brand override.
- `spec/composition.md` — concise guide separating non-negotiable polish invariants from composable blocks and custom domain POVs.
- `spec/tui-grammar.md` — TUI visual grammar specification (host-theme boundary, hairline geometry, row anatomy, tight selection, proportional ledger, overlays, 3-tier ladder).
- `specimens/` — full interactive reference proofs (`workbench.html` Web GUI, `terminal.html` TUI).

## Hard Invariants (Enforced by `npm run check` & `scripts/audit.mjs`)
1. **No raw hex or banned values in UI code:** Never hardcode hex colors, `#000000`/`#ffffff`, ad-hoc `font-family` stacks, or `backdrop-filter`. Consume `var(--*)` from `dist/tokens.css` + `.dg-*` primitives from `dist/grammar.css`. Never restyle a `.dg-*` primitive or `text-transform` a label; `audit` fails both.
2. **Closed 5-state ontology:** Order states strictly `error -> blocked -> working -> done -> idle`. Project domain enums via `projectState()` / `DomainProjection`. Ban vague synonyms (`Pending`, `Open`, `Waiting`, `In review`, `In progress`, `Approved`, `Resolved`).
3. **Physical status grammar:** Render state via `[data-state]` stems (`error` dotted red `┆`/`╍`, `blocked` solid amber wall `┃`/`━`, `working` open blue stroke `╵`/`─`, `done` green dot `•`/`·`, `idle` muted dot `◦`/`·`).
4. **Compose for the app's POV:** Use the blocks that fit the kernel (Shell, Control strip, Ledger Rail, Slabs/Table, non-locking record explorer with its row-based evidence types `comparison`, `meter`, `change`, `trace`, `links`), and build bespoke domain views (graphs, traces, diffs, canvases) inside `.dg-stage` using the same tokens and stems.
5. **TUI discipline:** Follow `spec/tui-grammar.md` — pure host-respecting ANSI-16 (phase lives in host theme `theme.rex.json` / `theme.ghostty`), zero hardcoded cell backgrounds or 24-bit RGB escapes, hairline restraint (no box-drawing frames or full-width inverted bars), lowercase chrome, 3-tier `top` / `up` / `ls` ladder.
