# Design Grammar

Consumable design infrastructure for **Web GUIs** and **Terminal UIs** (plus native macOS tokens).<br>
Shape and color separate five states; one version-checked API operation becomes a button, a keystroke, and an agent tool.

![Web GUI in Blue Hour: queue, composable record explorer, and version-checked actions](assets/web-gui-bluehour.png)

<details>
<summary><strong>Compare Web GUI, Terminal UI, and native macOS</strong> · Dusk, Day, Blue Hour</summary>

| Interface | Dusk | Day | Blue Hour |
| :--- | :---: | :---: | :---: |
| [Web GUI](examples/relay/) | ![Web GUI with peer chat in Dusk](assets/web-gui-dusk.png) | ![Web GUI in Day](assets/web-gui-day.png) | ![Web GUI in Blue Hour](assets/web-gui-bluehour.png) |
| [Terminal UI](specimens/terminal.html) | ![Terminal UI in Dusk](assets/tui-dusk.png) | ![Terminal UI in Day](assets/tui-day.png) | ![Terminal UI in Blue Hour](assets/tui-bluehour.png) |
| [Native macOS](https://github.com/1zeroone0/thunk) (`thunk`) | ![Native macOS in Dusk](assets/thunk-dusk.png) | ![Native macOS in Day](assets/thunk-day.png) | ![Native macOS in Blue Hour](assets/thunk-bluehour.png) |

</details>

## Run it

```sh
npm run demo                 # web GUI at http://127.0.0.1:4173
npm run relay -- top         # terminal UI against the same server
npm run check                # tokens, WCAG contrast, tests, and audit
npm run vendor -- install --targets web,terminal --out ./vendor/design
```

## How it works

- [Tokens](tokens/) — three OKLCH palettes with automated WCAG AA and APCA contrast gates.
- [Specs](spec/) — the [client contract](spec/client.md), composition invariants, and terminal grammar.
- [Distribution](dist/) — zero-dependency GUI/TUI clients, terminal themes, and multi-language tokens.
- [Skills](skills/) — playbooks for composing clients over an API or applying a brand override.
- [Agent guide](AGENTS.md) — design invariants and verification gates.

[MIT](LICENSE)
