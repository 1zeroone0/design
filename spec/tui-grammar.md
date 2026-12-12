# TUI Visual Grammar — Terminal Specification

This specification is the terminal counterpart to `dist/grammar.css` and `spec/composition.md`. While the generated tokens supply the closed 5-state ontology, **tokens alone do not produce the visual identity of `specimens/terminal.html`**. Every TUI built with this design system must implement the structural grammar below regardless of language or framework (Swift termios, Rust `ratatui`, Go `bubbletea`, Lua, Node).

---

## 1. Host-Theme Boundary (Color & Phase)

1. **Strict ANSI-16 foregrounds only:** TUIs emit only host-respecting ANSI-16 SGR sequences (`31` error, `33` blocked, `34` working, `32` done, `90` idle, `35` accent/pupil) plus structural attributes (`1` bold, `2` dim, `4` underline, `7` reverse).
2. **Never paint hardcoded cell backgrounds or 24-bit RGB:** Do not emit `\x1b[38;2;...`, `\x1b[48;2;...`, or `\x1b[40m..\x1b[47m` cell backgrounds. Terminal canvas, typography, and phase (**Dusk**, **Day**, **Blue hour**) belong to the **host terminal theme** (`dist/theme.rex.json`, `dist/theme.ghostty`), not the TUI process.
3. **Why specimens show Dusk / Day / Blue hour:** `specimens/terminal.html` simulates a host terminal configured with `dist/theme.rex.json` (`palette 1..5, 8`). When a user runs a compliant TUI inside a terminal using a different host theme (e.g., Static Noir), the TUI intentionally inherits that host palette; switching the host terminal to a Studio Mineral theme brings every TUI into full Studio Mineral parity automatically.
4. **Honor `NO_COLOR`:** When `NO_COLOR` is set in the environment (or stdout is not a TTY in CLI modes), omit ANSI color escapes and rely strictly on Unicode stems, typography spacing, and structure.

---

## 2. Chrome Restraint & Hairline Geometry

Every screen uses **hairline rules and whitespace**, never heavy box-drawing frames (`┌─┐│└─┘`, `╔═╗`, or spreadsheet `┼` grids):

| Zone | Row(s) | Rules |
| --- | --- | --- |
| **Top bar** | Row `0` | Lowercase chrome. Navigation views/tabs separated by 2 spaces. Active view/tab uses **bold + underline (`\x1b[1;4m`)** — never an inverted full-width bar or bracketed `[box]`. Inactive items use `dim`. Right-aligned summary/mode indicator. |
| **Top hairline** | Row `1` | Full-width dim `─`. In wide multi-pane layouts (`>= 96` cols), pane dividers join with `┬`. |
| **Status ledger** | Rows `2..3` | Optional (use whenever items carry status): Row `2` is the full-width textured proportion bar (`╍` error → `━` blocked → `─` working → `·` done/idle, 1-space gap between active buckets). Row `3` shows clickable/scannable counts (`error 1 · blocked 2` on wide; `┆ 1 · ┃ 2` on narrow `<= 60` cols) + right-aligned view toggles. |
| **Body** | Rows `4..H-3` | Open terminal canvas separated by whitespace. Wide split panes use a single dim vertical hairline `│` with 1-cell horizontal breathing room on each side. |
| **Footer hairline** | Row `H-2` | Full-width dim `─`. Vertical pane dividers terminate cleanly with `┴`. |
| **Footer bar** | Row `H-1` | Calm 2-part bar: **1–2 live contextual actions on the left** (`[key] label`, primary key accented, secondary dim) and **quiet global escapes on the right** (`/ filter   : cmd   ? keys` on wide; `: cmd  ? keys` on narrow). Transient toasts render `<stem> <message>` on the left with `? keys` right. |

---

## 3. Row Anatomy & Selection Treatment

The signature quietness of `specimens/terminal.html` comes from three strict row rules:

1. **Column 0 is the physical stem:** Place the canonical Unicode stem (`┆` error, `┃` blocked, `╵` working, `•` done, `◦` idle) at the leading edge, followed by **1 cell of breathing space**, then content. Do not stack extra cursor arrows (`▸ ◦`) in front of unselected rows.
2. **Tight state-colored selection (no full-width inverted slabs):**
   - SGR 7 reverse video (`\x1b[7m` combined with the item's status ANSI-16 color: `7;31` error, `7;33` blocked, `7;34` working, `7;32` done, `7` idle) is applied **only to a tight focal tag or focused label** — never padded across the entire column or viewport width.
   - On narrow viewports (`<= 60` cols), the focused row may also place a single right-edge `›` drill/focus indicator in the item's status color.
3. **Quiet states recede:** `done` and `idle` rows render primary text in `dim` unless focused. `error` and `blocked` rows hold full foreground contrast and bold stems so problems surface immediately without adding noise.

---

## 4. Overlays (Command Palette, Filter, Confirm, Help)

- **Inline filter (`/`):** Takes over row `H-1` with accent `/` (`\x1b[35;1m`), live query text, reverse caret, and right-aligned `↵ apply   esc clear` (on wide).
- **Command palette (`:`):** Hairline-bounded bottom drawer (`─` top/bottom, no side box borders), bold lowercase title, `›` indicator + `bold + underline` on the active command, dim right-aligned `[key]` hints, and `:` prompt on row `H-1`.
- **Destructive Tier-2 confirm:** Renders on row `H-1` with `┆` (error/danger) or `┃` (blocked/caution) at col 0, bold prompt text, and explicit `[y/n]` or confirmation chord.
- **Help overlay (`?`):** Full-body hairline-bounded keybind reference (2 columns on wide, stacked on narrow) plus the canonical 5-state stem legend at the bottom; dismisses with `?` or `Esc`.

---

## 5. Responsive Breakpoints & 3-Tier Command Ladder

1. **Responsive collapse:**
   - **Wide (`>= 96` cols, reference `118`):** Multi-pane side-by-side layout (split list + inspector, or multi-column board) separated by single dim `│` hairlines.
   - **Narrow (`< 96` cols, reference `54` for mobile/Rex SSH):** Collapses automatically to a single focused pane with compact tab strip and shortened counts/hints. Never wrap chrome lines or rely on mouse capture (leave terminal touch scrolling and selection native).
2. **3-tier command ladder:**
   - `<app>` / `<app> top` — full-screen alt-screen interactive TUI (falls back to `ls --plain` when stdout is not a TTY).
   - `<app> up` — compact inline ANSI-16 overview printed straight to scrollback (no alt-screen).
   - `<app> ls [--plain | --json]` — deterministic script/agent output (zero ANSI escapes).

---

## 6. Cross-Language Tokens & Primitives

For Node, [`renderFrame(view, options)`](../dist/terminal.d.ts) consumes the [shared projection](client.md). Default output is plain; select `ansi` for an interactive terminal or `mono` for structural emphasis without color. The host owns terminal modes, keys, transport and cleanup. [Relay](../examples/relay/cli.mjs) demonstrates the three tiers. Use `1–9` for lenses, `j/k` to step, Enter for detail, `g` for layout, `m` for metrics, `f` for signals, `:` for search, `/` for filter and `x` for offered operations.

Swift exports `TUIGrammar` in [tokens.swift](../dist/tokens.swift); run `npm run check:swift` for executable examples. Rust, Go and Lua receive generated token and state data, not a complete renderer. Use the row and viewport rules above when building native adapters.
