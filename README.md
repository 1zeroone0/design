# design

Reusable, brand-agnostic UI infrastructure for **Web GUIs** and **Terminal UIs (TUIs)** — built for systems engineers shipping polished front ends over real kernels across TypeScript, Rust, Go, and Lua, and structured for deterministic consumption by coding agents without forcing rigid sameness.

## What's Inside

- **`tokens/`** — Canonical **W3C DTCG `2025.10`** semantic tokens (`base.tokens.json`), closed 5-state contract (`states.json` backed by Rex `OSC 7501/7577` + OSTEP), JSON schema, and a 1-file `brands/enterprise.example.tokens.json` override.
- **`dist/`** — Zero-dependency, pull-off-the-shelf outputs:
  - **Tokens:** `tokens.css` (semantic colors + auto-derived ceramic elevation/well variables for any dark or light brand), `tokens.ts`, `tokens.rs`, `tokens.go`, `tokens.lua`, `states.json`, `theme.rex.json`, `theme.ghostty`.
  - **Structural Primitives & Runtime:** `grammar.css` (framework-agnostic `.dg-*` layout, ceramic slabs, physical `[data-state]` stems, Ledger Rail, Live Agent Departures Board, 5-slot Inspector, `.dg-stage` custom domain canvas) + `grammar.js` / `grammar.d.ts` (`projectState`, `computeLedgerSegments`, `bindGrammarKeys`, `initPreferences`, `formatStepper`).
- **`templates/web-starter.html`** — Clean ~200-line working starter shell importing `tokens.css` + `grammar.css` + `grammar.js` (zero mock bloat).
- **`spec/composition.md`** — Concise guide separating non-negotiable polish invariants from composable building blocks and custom domain views.
- **`scripts/`** — Zero-dependency `build-tokens.mjs` emitter, `check.mjs` repo gate (schema + WCAG 2.2 AA + freshness + runtime tests), and `audit.mjs` downstream conformance linter for any app you build.
- **`specimens/`** — Full interactive reference proofs:
  - [`specimens/workbench.html`](specimens/workbench.html) — Full operational Web GUI reference.
  - [`specimens/terminal.html`](specimens/terminal.html) — Full developer TUI reference (host-respecting ANSI-16, `top`/`up`/`ls`, `118`/`54`-col collapse).
- **`AGENTS.md`** *(symlinked to `CLAUDE.md`)* & **`skills/rebrand/SKILL.md`** — Agent entry point + playbook for cloning this repo and swapping in an internal or corporate style guide.

## Quickstart

```bash
# Re-emit token artifacts from tokens/base.tokens.json
npm run build

# Run all repo gates (schema + WCAG 2.2 AA + dist freshness + grammar runtime + hygiene)
npm run check

# Swap in an internal/corporate style guide and verify WCAG 2.2 AA + emitted outputs
npm run rebrand tokens/brands/enterprise.example.tokens.json
npm run check:brand tokens/brands/enterprise.example.tokens.json

# Audit any downstream app built with this grammar
npm run audit -- /path/to/your-app/src
```

## Core Grammar Principles

1. **Closed 5-State Signal (`error` → `blocked` → `working` → `done` → `idle`):** Project domain enums 1-to-1 onto 5 physical states across Web and Terminal (`┆`/`╍` dotted red error, `┃`/`━` solid amber blocked wall, `╵`/`─` open blue working stroke, `•`/`·` settled green dot, `◦`/`·` muted idle dot).
2. **Ceramic Tonal Stepping over Box Soup:** Separate surfaces with calibrated matte luminance steps (`canvas → surface → surface-subtle → surface-raised`), never pure `#000000`/`#ffffff`, stacked 1px card borders, or `backdrop-filter`.
3. **Composable Blocks, Not Rigid Sameness:** Pull the pieces that match your kernel (`Shell`, `Editorial Header`, `Ledger Rail`, `Agent Board`, `Slabs / Table`, `5-Slot Inspector`) and mount custom domain views (graphs, traces, diffs, canvases) inside `.dg-stage` using the same tokens and stems.
4. **Non-Locking Inspection & Two-Ring Keys:** Selecting a record opens beside the workspace (`Side by side` ↔ `Expand`); outer ring (`⌘K` / `:`) searches and dispatches, inner ring (`/`) filters inline.
5. **Typography (100% Open Source Defaults, 1-File Swappable):** `Instrument Sans` (display) + `Inter` (UI, `tabular-nums`) + `Commit Mono` (terminal & machine literals).

## License

[MIT](LICENSE)
