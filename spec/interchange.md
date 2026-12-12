# Token Interchange (DTCG 2025.10)

`scripts/schema.mjs` is a zero-dependency gate and exporter for **merged** token sets, meaning `tokens/base.tokens.json` with an optional brand override deep-merged on top through `loadTokens()` from `scripts/build-tokens.mjs`.

## CLI

```sh
node scripts/schema.mjs                                              # base tokens
node scripts/schema.mjs tokens/brands/enterprise.example.tokens.json # merged brand
```

On success the CLI prints a DTCG 2025.10 JSON document to stdout and exits `0`. When validation fails, it writes the diagnostics to stderr, leaves stdout empty, and exits `1`. A usage error exits `2`.

## `validateSchema(tokens, { label?, schema? })`

This function checks the token set against `tokens/semantic.schema.json`. It implements only the JSON Schema subset that the contract uses: `type`, `required`, `properties`, `additionalProperties`, `minProperties`, `const`, `enum`, `pattern`, `minLength`, `items`, `minItems`, and local `$ref`. If the schema contains any other keyword, the validator throws instead of silently ignoring it. Keys that start with `$` (`$description`, `$extensions`) count as group metadata, not members.

It then runs token-level checks on every token, including the loosely typed `typography.scale`, `radius` and `layout` groups:

| `$type` | Accepted `$value` |
| --- | --- |
| `dimension` | `"<number>px"` or `"<number>rem"` (for example `12px`, `0.75rem`, `-4px`), or `{ "value": <number>, "unit": "px" \| "rem" }` |
| `number` | a finite JSON number. Numeric strings are rejected. |
| `color` | 6-digit hex `#rrggbb` |
| `string` | a non-empty string |
| `fontFamily` | a non-empty string, or a non-empty array of non-empty strings |

Every token must declare `$type`, because this contract does not use group-level type inheritance. Any other type is rejected, and so are aliases (`{a.b}`).

The validator collects every issue and then throws one `SchemaValidationError`. Its `.issues` property is an array of `{ path, message }`, and its message reads like this:

```
[tokens/brands/acme.tokens.json] Token schema validation failed (2 issues):
  - phases.dusk.color.accent.$value: "#be4a2" does not match pattern ^#[0-9a-fA-F]{6}$
  - layout.unit.$value: invalid dimension "4em": expected <number><px|rem> ...
```

On success it returns the input unchanged.

## `toDTCG(tokens, { namespace?, label? })`

This function validates the token set first, then returns a new document. It never mutates the input.

- **color** becomes `{ "colorSpace": "srgb", "components": [r, g, b], "alpha": 1, "hex": "#rrggbb" }`. Components are rounded to 4 decimal places, and `hex` stays the authoritative value.
- **dimension** becomes `{ "value": 42, "unit": "px" }`.
- **number** and **fontFamily** pass through unchanged.
- **`string` tokens**, which are not a DTCG type, move into `$extensions["design-grammar"]` on their parent group. For example, a phase's `polarity` and `label` end up on that phase. A group that contains only strings is hoisted to its parent: `brand` becomes `$extensions["design-grammar"].brand = { name, defaultPhase, logoSlot }` at the document root.
- `$description`, `$deprecated` and any existing `$extensions` are preserved. The repo-local `$schema` pointer is dropped.

```json
{
  "phases": {
    "dusk": {
      "color": { "canvas": { "$type": "color", "$value": { "colorSpace": "srgb", "components": [0.0784, 0.0627, 0.0549], "alpha": 1, "hex": "#14100e" } } },
      "$extensions": { "design-grammar": { "polarity": "dark", "label": "Dusk" } }
    }
  },
  "$extensions": { "design-grammar": { "brand": { "name": "Studio Mineral", "defaultPhase": "dusk", "logoSlot": "neutral-mark" } } }
}
```

Tests: `node --test tests/schema.test.mjs`.
