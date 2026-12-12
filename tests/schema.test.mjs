import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadTokens } from '../scripts/build-tokens.mjs';
import {
  validateSchema,
  toDTCG,
  SchemaValidationError,
  EXTENSION_NAMESPACE
} from '../scripts/schema.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(ROOT, 'scripts/schema.mjs');
const BRAND = 'tokens/brands/enterprise.example.tokens.json';
const DTCG_TYPES = new Set(['color', 'dimension', 'fontFamily', 'fontWeight', 'duration', 'cubicBezier', 'number', 'strokeStyle', 'border', 'transition', 'shadow', 'gradient', 'typography']);

const base = () => structuredClone(loadTokens().tokens);

function expectInvalid(tokens, ...patterns) {
  let caught;
  assert.throws(() => validateSchema(tokens), (err) => {
    caught = err;
    return err instanceof SchemaValidationError;
  });
  for (const re of patterns) assert.match(caught.message, re);
  return caught;
}

function walkTokens(node, visit, at = []) {
  for (const [k, v] of Object.entries(node)) {
    if (k.startsWith('$') || !v || typeof v !== 'object') continue;
    if ('$value' in v) visit(v, [...at, k].join('.'));
    else walkTokens(v, visit, [...at, k]);
  }
}

// --- validateSchema ------------------------------------------------------

test('base token set validates and is returned unchanged', () => {
  const tokens = base();
  assert.equal(validateSchema(tokens), tokens);
});

test('merged brand override validates', () => {
  const { tokens } = loadTokens(BRAND);
  assert.doesNotThrow(() => validateSchema(tokens));
});

test('rejects malformed hex color with path + pattern', () => {
  const t = base();
  t.phases.dusk.color.accent.$value = '#be4a2';
  expectInvalid(t, /phases\.dusk\.color\.accent\.\$value/, /"#be4a2"/, /pattern/);
});

test('rejects missing required color', () => {
  const t = base();
  delete t.phases.day.color.canvas;
  expectInvalid(t, /phases\.day\.color\.canvas: is required but missing/);
});

test('rejects wrong $type const and polarity enum', () => {
  const t = base();
  t.phases.dusk.color.info.$type = 'string';
  t.phases.day.polarity.$value = 'dim';
  const err = expectInvalid(t, /phases\.dusk\.color\.info\.\$type: expected "color"/, /phases\.day\.polarity\.\$value: expected one of "dark", "light"/);
  assert.ok(err.issues.length >= 2, 'collects every issue instead of stopping at the first');
});

test('rejects empty fontFamily list and empty phases map', () => {
  const t = base();
  t.typography.mono.$value = [];
  t.phases = {};
  expectInvalid(t, /typography\.mono\.\$value: must contain at least 1 item/, /phases: must define at least 1 entry/);
});

test('rejects missing top-level groups and non-object input', () => {
  const t = base();
  delete t.radius;
  expectInvalid(t, /radius: is required but missing/);
  expectInvalid(null, /\(root\): expected object, got null/);
});

test('rejects malformed dimensions', () => {
  for (const bad of ['42', '4em', 'px', '1.px', '12 px', 12, '']) {
    const t = base();
    t.typography.scale.body.$value = bad;
    expectInvalid(t, /typography\.scale\.body\.\$value: invalid dimension/);
  }
  const t = base();
  t.radius.row.$value = { value: 12, unit: 'em' };
  expectInvalid(t, /radius\.row\.\$value: invalid dimension/);
});

test('accepts px/rem/decimal/negative and structured dimensions', () => {
  const t = base();
  t.typography.scale.body.$value = '0.875rem';
  t.typography.scale.meta.$value = '.75rem';
  t.layout.unit.$value = '-4px';
  t.radius.row.$value = { value: 12, unit: 'px' };
  assert.doesNotThrow(() => validateSchema(t));
});

test('rejects non-numeric numbers', () => {
  for (const bad of ['118', NaN, Infinity, null]) {
    const t = base();
    t.layout.terminalColsWide.$value = bad;
    expectInvalid(t, /layout\.terminalColsWide\.\$value: invalid number/);
  }
});

test('rejects missing / unsupported $type and bare values in loose groups', () => {
  const t = base();
  delete t.radius.pill.$type;
  t.layout.unit.$type = 'size';
  t.radius.sheet = '22px';
  expectInvalid(
    t,
    /radius\.pill\.\$type: is required but missing/,
    /layout\.unit\.\$type: unsupported \$type "size"/,
    /radius\.sheet: expected a token/
  );
});

test('error message carries brand label', () => {
  const t = base();
  t.layout.unit.$value = '4em';
  assert.throws(() => validateSchema(t, { label: 'acme.tokens.json' }), /\[acme\.tokens\.json\] Token schema validation failed \(1 issue\)/);
});

test('refuses schemas that use keywords outside the implemented subset', () => {
  assert.throws(() => validateSchema(base(), { schema: { type: 'object', oneOf: [] } }), /outside the supported subset: #\/oneOf/);
});

// --- toDTCG --------------------------------------------------------------

test('toDTCG emits structured color and dimension values', () => {
  const doc = toDTCG(base());
  assert.deepEqual(doc.phases.dusk.color.canvas, {
    $type: 'color',
    $value: { colorSpace: 'srgb', components: [0.0784, 0.0627, 0.0549], alpha: 1, hex: '#14100e' }
  });
  assert.deepEqual(doc.typography.scale.pageTitle, { $type: 'dimension', $value: { value: 42, unit: 'px' } });
  assert.deepEqual(doc.layout.terminalColsWide, { $type: 'number', $value: 118 });
  assert.deepEqual(doc.typography.mono.$value, ['Commit Mono', 'SF Mono', 'ui-monospace', 'monospace']);
});

test('toDTCG moves string metadata into namespaced $extensions', () => {
  const doc = toDTCG(base());
  assert.equal(doc.brand, undefined);
  assert.deepEqual(doc.$extensions[EXTENSION_NAMESPACE].brand, {
    name: 'Studio Mineral',
    defaultPhase: 'dusk',
    logoSlot: 'neutral-mark'
  });
  assert.deepEqual(doc.phases.bluehour.$extensions[EXTENSION_NAMESPACE], { polarity: 'dark', label: 'Blue hour' });
  assert.equal(doc.phases.dusk.polarity, undefined);
  assert.equal(doc.$schema, undefined, 'local JSON Schema pointer is not carried into the interchange doc');
});

test('toDTCG output only contains DTCG types with well-formed values', () => {
  const doc = toDTCG(loadTokens(BRAND).tokens);
  let count = 0;
  walkTokens(doc, (tok, p) => {
    count++;
    assert.ok(DTCG_TYPES.has(tok.$type), `${p} has non-DTCG $type ${tok.$type}`);
    if (tok.$type === 'color') {
      assert.equal(tok.$value.colorSpace, 'srgb');
      assert.equal(tok.$value.components.length, 3);
      for (const c of tok.$value.components) assert.ok(c >= 0 && c <= 1, `${p} component out of range`);
      assert.match(tok.$value.hex, /^#[0-9a-f]{6}$/);
    }
    if (tok.$type === 'dimension') {
      assert.equal(typeof tok.$value.value, 'number');
      assert.ok(['px', 'rem'].includes(tok.$value.unit));
    }
  });
  assert.ok(count > 40);
  assert.equal(doc.$extensions[EXTENSION_NAMESPACE].brand.name, 'Acme Enterprise');
  assert.deepEqual(Object.keys(doc.phases), ['day', 'dusk']);
});

test('toDTCG handles rem/decimal dimensions and does not mutate input', () => {
  const t = base();
  t.typography.scale.meta.$value = '.75rem';
  const snapshot = structuredClone(t);
  const doc = toDTCG(t);
  assert.deepEqual(doc.typography.scale.meta.$value, { value: 0.75, unit: 'rem' });
  assert.deepEqual(t, snapshot);
});

test('toDTCG throws on invalid input', () => {
  const t = base();
  t.phases.day.color.success.$value = 'green';
  assert.throws(() => toDTCG(t), SchemaValidationError);
});

// --- CLI -----------------------------------------------------------------

const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: ROOT, encoding: 'utf8' });

test('cli prints DTCG document for base tokens', () => {
  const r = run();
  assert.equal(r.status, 0, r.stderr);
  const doc = JSON.parse(r.stdout);
  assert.equal(doc.$extensions[EXTENSION_NAMESPACE].brand.name, 'Studio Mineral');
});

test('cli accepts a brand file', () => {
  const r = run(BRAND);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).$extensions[EXTENSION_NAMESPACE].brand.name, 'Acme Enterprise');
});

test('cli exits 1 with diagnostics for an invalid brand', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dg-schema-'));
  const file = path.join(dir, 'bad.tokens.json');
  fs.writeFileSync(file, JSON.stringify({ layout: { unit: { $type: 'dimension', $value: '4em' } } }));
  try {
    const r = run(file);
    assert.equal(r.status, 1);
    assert.equal(r.stdout, '');
    assert.match(r.stderr, /layout\.unit\.\$value: invalid dimension "4em"/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('cli exits 1 for a missing brand file', () => {
  const r = run('tokens/brands/does-not-exist.tokens.json');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /ENOENT|no such file/);
});
