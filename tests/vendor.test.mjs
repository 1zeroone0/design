import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { install, verify, update, parseTargets, lineDiff, TARGETS, LOCK, VendorError } from '../scripts/vendor.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'scripts/vendor.mjs');
const BRAND = path.join(ROOT, 'tokens/brands/enterprise.example.tokens.json');

// Each test gets its own temp sandbox with a stub source dist/ so concurrently-built artifacts aren't required.
function sandbox(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dg-vendor-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const src = path.join(dir, 'src');
  fs.mkdirSync(src);
  for (const spec of Object.values(TARGETS)) {
    for (const name of spec.dist ?? []) fs.writeFileSync(path.join(src, name), `// stub ${name}\nline 2\n`);
  }
  return { src, out: path.join(dir, 'app/vendor/design') };
}

const read = (p) => fs.readFileSync(p, 'utf8');
const lockOf = (out) => JSON.parse(read(path.join(out, LOCK)));

test('install web vendors generated + dist files and writes a hashed lock', (t) => {
  const { src, out } = sandbox(t);
  const r = install({ out, src, targets: 'web' });
  const expected = [...TARGETS.web.generated, ...TARGETS.web.dist].sort();
  assert.deepEqual(Object.keys(r.lock.files), expected);
  for (const f of expected) assert.ok(fs.existsSync(path.join(out, f)), f);
  const lock = lockOf(out);
  assert.equal(lock.lockfileVersion, 1);
  assert.equal(lock.version, JSON.parse(read(path.join(ROOT, 'package.json'))).version);
  assert.deepEqual(lock.targets, ['web']);
  assert.equal(lock.brand.path, null);
  assert.match(lock.files['tokens.css'].sha256, /^[0-9a-f]{64}$/);
  assert.equal(lock.files['client.js'].source, 'dist');
  assert.ok(!fs.existsSync(path.join(out, 'terminal.js')));
});

test('selective targets: swift only, terminal shares files with web', (t) => {
  const { src, out } = sandbox(t);
  install({ out, src, targets: 'swift' });
  assert.deepEqual(fs.readdirSync(out).sort(), [LOCK, 'tokens.swift']);

  const b = sandbox(t);
  const r = install({ out: b.out, src: b.src, targets: 'terminal,web' });
  assert.deepEqual(r.lock.targets, ['web', 'terminal']);
  assert.deepEqual(r.lock.files['client.js'].targets, ['web', 'terminal']);
  assert.ok(r.lock.files['terminal.js']);
});

test('targets are self-contained against the real dist/: every module has typings and every relative import is vendored', () => {
  assert.ok(TARGETS.web.dist.includes('http.js') && TARGETS.web.dist.includes('http.d.ts'));
  for (const f of ['terminal-host', 'cli', 'mcp', 'http']) {
    assert.ok(TARGETS.terminal.dist.includes(f + '.js') && TARGETS.terminal.dist.includes(f + '.d.ts'), f);
  }
  for (const [target, spec] of Object.entries(TARGETS)) {
    const files = new Set([...(spec.generated ?? []), ...(spec.dist ?? [])]);
    for (const name of spec.dist ?? []) {
      const source = read(path.join(ROOT, 'dist', name));
      if (name.endsWith('.js')) assert.ok(files.has(name.replace(/\.js$/, '.d.ts')), `${target}: ${name} has typings`);
      for (const [, dep] of source.matchAll(/(?:from|import)\s*['"]\.\/([\w.-]+)['"]/g)) {
        // A typings import of './tokens.js' resolves to the generated tokens.ts.
        const file = name.endsWith('.d.ts') && dep === 'tokens.js' ? 'tokens.ts' : dep;
        assert.ok(files.has(file), `${target}: ${name} imports ./${dep}, which the target does not vendor`);
      }
    }
  }
});

test('the wire client is shared by web and terminal and written once', (t) => {
  const { src, out } = sandbox(t);
  const r = install({ out, src, targets: 'web,terminal' });
  assert.deepEqual(r.lock.files['http.js'].targets, ['web', 'terminal']);
  assert.deepEqual(r.lock.files['http.d.ts'].targets, ['web', 'terminal']);
  for (const f of ['cli.js', 'mcp.js', 'terminal-host.js']) assert.deepEqual(r.lock.files[f].targets, ['terminal'], f);
});

test('dry-run writes nothing', (t) => {
  const { src, out } = sandbox(t);
  const r = install({ out, src, dryRun: true });
  assert.ok(r.actions.length > 0);
  assert.ok(!fs.existsSync(out));
});

test('install refuses unrelated files, adopts identical ones, refuses existing lock', (t) => {
  const { src, out } = sandbox(t);
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'grammar.css'), '/* mine */');
  assert.throws(() => install({ out, src }), (e) => e instanceof VendorError && /grammar\.css/.test(e.details.join()));
  assert.equal(read(path.join(out, 'grammar.css')), '/* mine */');
  assert.ok(!fs.existsSync(path.join(out, LOCK)));

  fs.copyFileSync(path.join(src, 'grammar.css'), path.join(out, 'grammar.css'));
  const r = install({ out, src });
  assert.equal(r.actions.find((a) => a.file === 'grammar.css').action, 'adopt');
  assert.throws(() => install({ out, src }), /already exists/);
});

test('verify detects missing and modified files, and upstream changes', (t) => {
  const { src, out } = sandbox(t);
  install({ out, src });
  assert.equal(verify({ out, src }).ok, true);

  fs.appendFileSync(path.join(out, 'tokens.css'), '\n/* hack */');
  fs.rmSync(path.join(out, 'client.d.ts'));
  const r = verify({ out, src });
  assert.equal(r.ok, false);
  assert.deepEqual(r.issues.map((i) => `${i.kind}:${i.file}`).sort(), ['missing:client.d.ts', 'modified:tokens.css']);

  fs.writeFileSync(path.join(src, 'workbench.js'), '// v2\n');
  assert.ok(verify({ out, src }).outdated.some((o) => o.file === 'workbench.js'));

  fs.rmSync(path.join(src, 'workbench.css'));
  assert.ok(verify({ out, src }).warnings.some((w) => /workbench\.css/.test(w)));
});

test('update previews diffs on dry-run, then applies and restores missing files', (t) => {
  const { src, out } = sandbox(t);
  install({ out, src });
  fs.writeFileSync(path.join(src, 'grammar.js'), '// stub grammar.js\nline 2 changed\n');
  fs.rmSync(path.join(out, 'grammar.d.ts'));

  const dry = update({ out, src, dryRun: true });
  const mod = dry.changes.find((c) => c.file === 'grammar.js');
  assert.equal(mod.action, 'modify');
  assert.equal(dry.changes.find((c) => c.file === 'grammar.d.ts').action, 'restore');
  assert.match(read(path.join(out, 'grammar.js')), /^line 2$/m);

  update({ out, src });
  assert.match(read(path.join(out, 'grammar.js')), /line 2 changed/);
  assert.ok(fs.existsSync(path.join(out, 'grammar.d.ts')));
  const v = verify({ out, src });
  assert.equal(v.ok, true);
  assert.equal(v.outdated.length, 0);
});

test('update refuses to overwrite local edits or untracked files', (t) => {
  const { src, out } = sandbox(t);
  install({ out, src });
  fs.writeFileSync(path.join(out, 'grammar.js'), '// my patch\n');
  fs.writeFileSync(path.join(src, 'grammar.js'), '// upstream v2\n');
  assert.throws(() => update({ out, src }), (e) => /grammar\.js: modified locally/.test(e.details.join()));
  assert.equal(read(path.join(out, 'grammar.js')), '// my patch\n');

  fs.writeFileSync(path.join(out, 'grammar.js'), '// stub grammar.js\nline 2\n'); // revert
  fs.writeFileSync(path.join(out, 'terminal.js'), '// unrelated user file\n');
  assert.throws(() => update({ out, src, targets: 'web,terminal' }), /untracked/);
  assert.equal(read(path.join(out, 'terminal.js')), '// unrelated user file\n');
});

test('update switching targets removes unmodified files no longer needed', (t) => {
  const { src, out } = sandbox(t);
  install({ out, src, targets: 'web' });
  const r = update({ out, src, targets: 'terminal' });
  const removed = r.changes.filter((c) => c.action === 'remove').map((c) => c.file).sort();
  assert.deepEqual(removed, ['chat.d.ts', 'chat.js', 'grammar.css', 'tokens.css', 'workbench.css', 'workbench.d.ts', 'workbench.js']);
  assert.deepEqual(fs.readdirSync(out).sort(), [...TARGETS.terminal.dist, ...TARGETS.terminal.generated, LOCK].sort());
  assert.deepEqual(lockOf(out).targets, ['terminal']);
});

test('brand is applied, recorded with hash, and kept on update', (t) => {
  const { src, out } = sandbox(t);
  const base = sandbox(t);
  install({ out: base.out, src: base.src, targets: 'web' });
  install({ out, src, targets: 'web', brand: BRAND });
  const lock = lockOf(out);
  assert.ok(lock.brand.path.endsWith('enterprise.example.tokens.json'));
  assert.match(lock.brand.sha256, /^[0-9a-f]{64}$/);
  assert.notEqual(read(path.join(out, 'tokens.css')), read(path.join(base.out, 'tokens.css')));

  const r = update({ out, src });
  assert.ok(r.changes.every((c) => c.action === 'unchanged'));
  assert.equal(lockOf(out).brand.sha256, lock.brand.sha256);

  const reset = update({ out, src, brand: 'none' });
  assert.equal(reset.changes.find((c) => c.file === 'tokens.css').action, 'modify');
  assert.equal(lockOf(out).brand.path, null);
});

test('diagnostics: unknown targets, missing sources, missing lock', (t) => {
  const { src, out } = sandbox(t);
  assert.throws(() => parseTargets('web,android'), /unknown target: android/);
  fs.rmSync(path.join(src, 'terminal.js'));
  assert.throws(() => install({ out, src, targets: 'terminal' }), (e) => /terminal\.js \(needed by terminal\)/.test(e.details.join()));
  assert.throws(() => verify({ out, src }), /no design\.lock/);
});

test('lineDiff reports minimal changes', () => {
  const d = lineDiff('a\nb\nc\nd', 'a\nB\nc\nd\ne');
  assert.equal(d.line, 2);
  assert.equal(d.added, 2);
  assert.equal(d.removed, 1);
});

test('CLI: exit codes and output', (t) => {
  const { src, out } = sandbox(t);
  const run = (...args) => spawnSync(process.execPath, [CLI, ...args, '--src', src], { encoding: 'utf8' });

  assert.equal(run('bogus', '--out', out).status, 2);
  assert.equal(run('install').status, 2);
  const dry = run('install', '--out', out, '--targets', 'web,swift', '--dry-run');
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /dry run/);
  assert.ok(!fs.existsSync(out));

  assert.equal(run('install', '--out', out, '--targets=web').status, 0);
  assert.equal(run('verify', '--out', out).status, 0);

  fs.writeFileSync(path.join(src, 'client.js'), '// stub client.js\nline 2\nline 3\n');
  const prev = run('update', '--out', out, '--dry-run');
  assert.equal(prev.status, 0, prev.stderr);
  assert.match(prev.stdout, /modify +client\.js +\(\+1 -0\)/);
  assert.match(prev.stdout, /\+ line 3/);

  fs.rmSync(path.join(out, 'tokens.ts'));
  const bad = run('verify', '--out', out);
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /missing +tokens\.ts/);
  assert.match(bad.stdout, /outdated +client\.js/);
});
