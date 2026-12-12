# Design Grammar

A design language for web, terminal, and native macOS. Shape and color distinguish five states.<br>
Relay’s composable clients turn one version-checked operation into a button, a keystroke, and an agent tool.

![Relay in Blue Hour: the replay queue beside a record showing one missing posting](assets/relay-bluehour.png)

<details>
<summary><strong>Compare Relay, the developer TUI, and native macOS</strong> · Dusk, Day, Blue Hour</summary>

| Interface | Dusk | Day | Blue Hour |
| :--- | :---: | :---: | :---: |
| [Relay](examples/relay/) · Web GUI | ![Relay with chat in Dusk](assets/relay-dusk.png) | ![Relay in Day](assets/relay-day.png) | ![Relay in Blue Hour](assets/relay-bluehour.png) |
| [Developer TUI](specimens/terminal.html) | ![Terminal in Dusk](assets/terminal-dusk.png) | ![Terminal in Day](assets/terminal-day.png) | ![Terminal in Blue Hour](assets/terminal-bluehour.png) |
| [thunk](https://github.com/1zeroone0/thunk) · Native macOS | ![thunk in Dusk](assets/thunk-dusk.png) | ![thunk in Day](assets/thunk-day.png) | ![thunk in Blue Hour](assets/thunk-bluehour.png) |

</details>

## Run it

```sh
npm run demo                 # http://127.0.0.1:4173
npm run relay -- top         # second terminal, same server
npm run check
npm run vendor -- install --targets web,terminal --out ./vendor/design
```

## How it works

- [Design tokens](tokens/) — three palettes with automated contrast checks.
- [Specs](spec/) — the [client contract](spec/client.md), layout rules, and terminal behavior.
- [Distribution](dist/) — zero-dependency clients, terminal themes, and native tokens.
- [Skills](skills/) — compose a client or adapt a brand.
- [Agent guide](AGENTS.md) — design rules and verification commands.

[MIT](LICENSE)
