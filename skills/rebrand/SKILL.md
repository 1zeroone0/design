---
name: rebrand
description: Swap this design grammar to a new brand or enterprise style guide (colors, fonts, logo slot) while preserving all layout, state, and WCAG 2.2 AA accessibility invariants.
---

# Rebrand Procedure (Enterprise Style-Guide Swap)

Use this procedure when adapting this design grammar to an enterprise or subsidiary brand guide. Do **not** alter `tokens/states.json`, the 5-slot inspector anatomy, the physical status stems, or the spatial layout grammar.

## Steps

1. **Create one brand override file** (either in your app repo as `<corp>.tokens.json` or inside `tokens/brands/<corp>.tokens.json`) using `tokens/brands/enterprise.example.tokens.json` as the template:
   - Set `brand.name`, `brand.defaultPhase` (any phase key declared under `phases`, e.g. `light`/`dark` or `day`/`dusk` — `build-tokens.mjs` keys off each phase's `polarity: "light" | "dark"`), and `brand.logoSlot`. When using custom phase keys in `dist/grammar.js`, pass `{ defaultPhase, validPhases }` to `initPreferences()`.
   - Swap `typography.display`, `typography.ui`, and `typography.mono` to the enterprise's approved font stack (keep tabular numerals and an un-squished natural-width monospace). Note: `tokens.css` emits `font-family` stacks only — load corporate `.woff2` files via local `@font-face` (recommended on locked-down work devices) or a CDN, with system fallbacks intact.
   - Map the enterprise color guide into the 19 required semantic color slots per phase (`canvas`, `surface`, `surfaceSubtle`, `surfaceRaised`, `content`, `contentSec`, `meta`, `receded`, `recededSec`, `strokeSubtle`, `stroke`, `strokeControl`, `accent`, `danger`, `dangerSolid`, `dangerOnSolid`, `warning`, `success`, `info`). Never use pure `#000000` or `#ffffff`.
   - Keep `radius` and `layout` overrides minimal (or omit them to inherit the base spatial grammar).
2. **Compile the multi-language outputs** (pass `--out <dir> --with-grammar` from an external app directory to emit tokens AND copy `grammar.css`/`grammar.js`/`grammar.d.ts` in one step):
   ```bash
   # Inside the design repo:
   npm run rebrand tokens/brands/<corp>.tokens.json

   # Or from an external app repo:
   node /path/to/design/scripts/build-tokens.mjs --brand <corp>.tokens.json --out ./vendor/design --with-grammar
   ```
3. **Run the deterministic validation gate against the brand:**
   ```bash
   npm run check:brand tokens/brands/<corp>.tokens.json
   ```
   - If you emitted with `--out <dir>`, pass the same `--out <dir>` to `node scripts/check.mjs --brand tokens/brands/<corp>.tokens.json --out <dir>`.
   - If any foreground/background contrast pair fails WCAG 2.2 AA (`< 4.5:1` for text or `< 3.0:1` for UI/stems), adjust that specific shade in `tokens/brands/<corp>.tokens.json` to an on-brand accessible value and re-run until `PASS`. Do not add waivers or weaken thresholds.
4. **Vendor only what the target app needs:**
   - Web app -> copy `dist/tokens.css`, `dist/grammar.css`, and `dist/grammar.js` (plus `dist/grammar.d.ts` / `dist/tokens.ts` / `dist/states.json` if using TypeScript). Start from `templates/web-starter.html` or compose `.dg-*` blocks per `spec/composition.md`, mounting custom domain visuals inside `.dg-stage`.
   - Rust / Go / Lua app or TUI -> copy `dist/tokens.rs`, `dist/tokens.go`, or `dist/tokens.lua` + follow `specimens/terminal.html` and `spec/composition.md`.
   - Terminal host -> import `dist/theme.rex.json` or `dist/theme.ghostty`.
5. **Run the downstream conformance linter against the target app:**
   ```bash
   node scripts/audit.mjs /path/to/target-app/src
   ```
   Fix any raw hexes, pure black/white, `backdrop-filter`, hardcoded `font-family`, or banned vague status labels until `AUDIT PASS`.
