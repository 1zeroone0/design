# Vendoring

`scripts/vendor.mjs` copies a chosen subset of Design Grammar artifacts into a downstream app and pins them with a `design.lock` file. Later runs can then find drift and apply upstream changes without overwriting anything you changed. It has no dependencies.

```sh
node scripts/vendor.mjs install --out ../app/vendor/design --targets web,swift [--brand tokens/brands/acme.tokens.json] [--dry-run]
node scripts/vendor.mjs verify  --out ../app/vendor/design
node scripts/vendor.mjs update  --out ../app/vendor/design [--targets web,terminal] [--brand PATH|none] [--dry-run]
```

Exit codes: `0` ok, `1` drift or refused, `2` usage error.

## Targets

| target     | generated (brand-aware, via `loadTokens` + `generateOutputs`) | copied from `dist/` |
|------------|------------------------------------|---------------------|
| `web`      | `tokens.css` `tokens.ts` `states.json` | `grammar.css` `grammar.js` `client.js` `chat.js` `workbench.js` `workbench.css` `http.js` + their declarations |
| `terminal` | `states.json` `tokens.ts` | `terminal.js` `terminal-host.js` `cli.js` `mcp.js` `http.js` `client.js` `grammar.js` + their declarations |
| `swift`    | `tokens.swift` | |
| `rust`     | `tokens.rs` | |
| `go` / `lua` | `tokens.go` / `tokens.lua` | |
| `theme`    | `theme.rex.json` `theme.ghostty` | |

When two targets list the same file, it is written once and the lock records both targets. Generated files are always regenerated from tokens with the brand applied, so a brand never depends on a stale `dist/`. Files copied from `dist/` are taken byte for byte. If any of them is missing, the command fails and lists each missing file with the target that needs it.

## `design.lock`

```json
{
  "lockfileVersion": 1,
  "package": "design-grammar",
  "version": "1.0.0",
  "brand": { "name": "Acme", "path": "../../design/tokens/brands/acme.tokens.json", "sha256": "…" },
  "targets": ["web", "terminal"],
  "files": { "client.js": { "sha256": "…", "source": "dist", "targets": ["web", "terminal"] } }
}
```

`brand.path` is stored relative to the `--out` directory. For the base tokens it is `null`. Commit the lock together with the vendored files.

## Safety rules

- **install** refuses to run if `design.lock` already exists; use `update` instead. It also refuses to overwrite an existing file whose content differs from what it would write. A file whose content is already identical is adopted into the lock.
- **verify** reports `missing` and `modified` files by comparing them with the lock, and either one makes it exit `1`. It also reports `outdated` items without failing: upstream changes, a version bump, a changed brand file, or files added to or dropped from a target. If the upstream comparison can't run (for example, missing sources), it prints a `note` and skips that check.
- **update** prints a lock summary, one action per file (`add`, `restore`, `modify`, `remove`), and a line diff for each modified file (`--diff-lines N`, default 40). It refuses to touch:
  - files edited locally since vendoring
  - untracked files that differ from upstream
  - edited files it would otherwise remove

  To accept upstream, revert or delete the file. Missing tracked files are restored. With `--dry-run` it shows the preview and writes nothing.
- Writes are atomic (temp file + rename), and the lock is written last. `--out` may not be the source `dist/`.

`--src DIR` changes where the copied artifacts come from. The tests use it to point at a stub `dist/`.
