# Design Grammar — Agent Instructions

Reusable UI infrastructure for **Web GUIs** and **Terminal UIs (TUIs)**. Pull the calibrated tokens, structural stylesheet, and behavior runtime off the shelf; read `spec/composition.md` to see which invariants stay fixed and which blocks are yours to compose around the application's POV.

## Commands
- `npm run build` — emit `dist/` token artifacts (`tokens.css`, `tokens.ts`, `tokens.rs`, `tokens.go`, `tokens.lua`, `tokens.swift`, `states.json`, `theme.rex.json`, `theme.ghostty`) from `tokens/base.tokens.json`.
- `npm run check` — hard gate on this repo: DTCG schema, WCAG 2.2 AA contrast (4.5:1 text / 3:1 UI), stale `dist/` check, grammar runtime tests, and specimen hygiene.
- `npm run rebrand tokens/brands/<name>.tokens.json` — emit `dist/` using a brand/style-guide override (supports `--out <dir>`).
- `npm run check:brand tokens/brands/<name>.tokens.json` — verify a brand override + its emitted outputs (supports `--out <dir>`).
- `npm run audit -- <app-dir>` — downstream conformance linter for any app built with this grammar. An implementation is not done until `audit.mjs` exits `0`.

## File Map
- `tokens/base.tokens.json` — canonical W3C DTCG `2025.10` semantic tokens (colors, typography, radii, layout).
- `tokens/states.json` — canonical 5-state contract (`error` -> `blocked` -> `working` -> `done` -> `idle`) backed by Rex `OSC 7501/7577` + OSTEP.
- `tokens/brands/` — 1-file brand overrides (see `skills/rebrand/SKILL.md` when asked to apply an internal/corporate style guide).
- `dist/tokens.*` — zero-dep multi-language token outputs (`tokens.css` includes derived ceramic elevation/well variables for any dark or light brand).
- `dist/grammar.css` + `dist/grammar.js` (`grammar.d.ts`) — importable, framework-agnostic structural primitives (`.dg-*`, `[data-state]`, `[data-slot]`) and headless behavior runtime (`projectState`, `computeLedgerSegments`, `bindGrammarKeys`, `initPreferences`, `formatStepper`).
- `templates/web-starter.html` — clean ~200-line off-the-shelf starter shell showing how to wire `tokens.css` + `grammar.css` + `grammar.js` + custom `.dg-stage` domain views.
- `spec/composition.md` — concise guide separating non-negotiable polish invariants from composable blocks and custom domain POVs.
- `spec/tui-grammar.md` — TUI visual grammar specification (host-theme boundary, hairline geometry, row anatomy, tight selection, proportional ledger, overlays, 3-tier ladder).
- `specimens/` — full interactive reference proofs (`workbench.html` Web GUI, `terminal.html` TUI).

## Hard Invariants (Enforced by `npm run check` & `scripts/audit.mjs`)
1. **No raw hex or banned values in UI code:** Never hardcode hex colors, `#000000`/`#ffffff`, ad-hoc `font-family` stacks, or `backdrop-filter`. Consume `var(--*)` from `dist/tokens.css` + `.dg-*` primitives from `dist/grammar.css`.
2. **Closed 5-state ontology:** Order states strictly `error -> blocked -> working -> done -> idle`. Project domain enums via `projectState()` / `DomainProjection`. Ban vague synonyms (`Pending`, `Open`, `Waiting`, `In review`, `In progress`, `Approved`, `Resolved`).
3. **Physical status grammar:** Render state via `[data-state]` stems (`error` dotted red `┆`/`╍`, `blocked` solid amber wall `┃`/`━`, `working` open blue stroke `╵`/`─`, `done` green dot `•`/`·`, `idle` muted dot `◦`/`·`).
4. **Compose for the app's POV:** Use the blocks that fit the kernel (Shell, Header + Stats, Ledger Rail, Agent Departures Board, Slabs/Table, non-locking 5-slot Inspector), and build bespoke domain views (graphs, traces, diffs, canvases) inside `.dg-stage` using the same tokens and stems.
5. **TUI discipline:** Follow `spec/tui-grammar.md` — pure host-respecting ANSI-16 (phase lives in host theme `theme.rex.json` / `theme.ghostty`), zero hardcoded cell backgrounds or 24-bit RGB escapes, hairline restraint (no box-drawing frames or full-width inverted bars), lowercase chrome, 3-tier `top` / `up` / `ls` ladder.
