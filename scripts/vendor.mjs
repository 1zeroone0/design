#!/usr/bin/env node
// Selective, hash-locked vendoring of Design Grammar artifacts into a downstream app.
// Zero dependencies. See spec/vendor.md.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { validateSchema } from './schema.mjs';
import { loadTokens, generateOutputs } from './build-tokens.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
export const DEFAULT_SRC = path.join(ROOT, 'dist');
export const LOCK = 'design.lock';
export const LOCK_VERSION = 1;

// generated: produced fresh by generateOutputs() (brand-aware). dist: copied verbatim from the source dist/.
export const TARGETS = {
  web: {
    generated: ['tokens.css', 'tokens.ts', 'states.json'],
    dist: ['grammar.css', 'grammar.js', 'grammar.d.ts', 'client.js', 'client.d.ts', 'chat.js', 'chat.d.ts', 'workbench.js', 'workbench.css', 'workbench.d.ts',
      'http.js', 'http.d.ts']
  },
  // Node: the frame renderer and state machine, its TTY host, the CLI ladder, the MCP server and the wire client.
  terminal: {
    generated: ['states.json', 'tokens.ts'],
    dist: ['terminal.js', 'terminal.d.ts', 'terminal-host.js', 'terminal-host.d.ts', 'cli.js', 'cli.d.ts', 'mcp.js', 'mcp.d.ts',
      'http.js', 'http.d.ts', 'client.js', 'client.d.ts', 'grammar.js', 'grammar.d.ts']
  },
  swift: { generated: ['tokens.swift'] },
  rust: { generated: ['tokens.rs'] },
  go: { generated: ['tokens.go'] },
  lua: { generated: ['tokens.lua'] },
  theme: { generated: ['theme.rex.json', 'theme.ghostty'] }
};

export class VendorError extends Error {
  constructor(message, details = [], hint = '') {
    super(message);
    this.details = details;
    this.hint = hint;
  }
}

const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const rel = (p) => path.relative(process.cwd(), p) || '.';
const posix = (p) => p.split(path.sep).join('/');
const readIf = (p) => (fs.existsSync(p) && fs.statSync(p).isFile() ? fs.readFileSync(p) : null);

function writeAtomic(p, buf) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.vendor-${process.pid}.tmp`;
  fs.writeFileSync(tmp, buf);
  fs.renameSync(tmp, p);
}

export function parseTargets(input) {
  const list = (Array.isArray(input) ? input : String(input ?? '').split(','))
    .map((t) => t.trim()).filter(Boolean);
  if (!list.length) throw new VendorError('no targets given', [], `known targets: ${Object.keys(TARGETS).join(', ')}`);
  const unknown = list.filter((t) => !Object.hasOwn(TARGETS,t));
  if (unknown.length) {
    throw new VendorError(`unknown target${unknown.length > 1 ? 's' : ''}: ${unknown.join(', ')}`, [], `known targets: ${Object.keys(TARGETS).join(', ')}`);
  }
  return Object.keys(TARGETS).filter((t) => list.includes(t));
}

function resolveBrand(p, base = process.cwd()) {
  if (!p) return null;
  const cands = path.isAbsolute(p) ? [p] : [path.resolve(base, p), path.resolve(ROOT, p)];
  const hit = cands.find((c) => fs.existsSync(c));
  if (!hit) throw new VendorError(`brand file not found: ${p}`, cands.map((c) => `looked at ${c}`));
  return hit;
}

function lockBrand(lock, out) {
  if (!lock.brand?.path) return null;
  const p = path.resolve(out, lock.brand.path);
  if (!fs.existsSync(p)) {
    throw new VendorError(`brand file recorded in ${LOCK} not found: ${p}`, [], 'pass --brand PATH (or --brand none) to update');
  }
  return p;
}

function guardOut(out, src) {
  if (path.resolve(out) === path.resolve(src) || path.resolve(out) === path.resolve(DEFAULT_SRC)) {
    throw new VendorError('--out must not be the source dist/ directory');
  }
}

export function buildPlan({ targets, brandPath = null, src = DEFAULT_SRC }) {
  let tokens, states;
  try {
    ({ tokens, states } = loadTokens(brandPath));
    validateSchema(tokens);
  } catch (e) {
    throw new VendorError(`could not load tokens${brandPath ? ` with brand ${rel(brandPath)}` : ''}: ${e.message}`);
  }
  const gen = generateOutputs(tokens, states);
  const files = new Map();
  const missing = new Map();
  const add = (name, content, source, target) => {
    const f = files.get(name);
    if (f) f.targets.push(target);
    else files.set(name, { content, source, targets: [target] });
  };
  for (const t of targets) {
    for (const name of TARGETS[t].generated ?? []) add(name, Buffer.from(gen[name], 'utf8'), 'generated', t);
    for (const name of TARGETS[t].dist ?? []) {
      const buf = readIf(path.join(src, name));
      if (buf) add(name, buf, 'dist', t);
      else missing.set(name, [...(missing.get(name) ?? []), t]);
    }
  }
  if (missing.size) {
    throw new VendorError(
      `missing source artifacts in ${rel(src)}/`,
      [...missing].map(([n, ts]) => `${n} (needed by ${ts.join(', ')})`),
      'build or wait for these dist/ artifacts, or narrow --targets'
    );
  }
  return { targets, files, brandPath, brandName: tokens.brand?.name?.$value ?? null };
}

function makeLock(plan, out) {
  const names = [...plan.files.keys()].sort();
  return {
    lockfileVersion: LOCK_VERSION,
    package: PKG.name,
    version: PKG.version,
    brand: {
      name: plan.brandName,
      path: plan.brandPath ? posix(path.relative(out, plan.brandPath)) : null,
      sha256: plan.brandPath ? sha(fs.readFileSync(plan.brandPath)) : null
    },
    targets: plan.targets,
    files: Object.fromEntries(names.map((n) => {
      const f = plan.files.get(n);
      return [n, { sha256: sha(f.content), source: f.source, targets: f.targets }];
    }))
  };
}

export function readLock(out) {
  const p = path.join(out, LOCK);
  if (!fs.existsSync(p)) throw new VendorError(`no ${LOCK} in ${rel(out)}/`, [], 'run `vendor install --out DIR` first');
  let lock;
  try {
    lock = JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch (e) {
    throw new VendorError(`${LOCK} is not valid JSON: ${e.message}`);
  }
  if (lock.lockfileVersion !== LOCK_VERSION || !lock.files || !Array.isArray(lock.targets)) {
    throw new VendorError(`${LOCK} has an unsupported format (lockfileVersion ${lock.lockfileVersion})`);
  }
  const allowed = new Set(Object.values(TARGETS).flatMap(t=>[...t.generated,...(t.dist || [])]));
  for (const [name,entry] of Object.entries(lock.files)) {
    if (!allowed.has(name) || !/^[a-f0-9]{64}$/.test(entry?.sha256)) throw new VendorError('Invalid lock entry: '+name);
  }
  return lock;
}

const writeLock = (out, lock) => writeAtomic(path.join(out, LOCK), JSON.stringify(lock, null, 2) + '\n');

export function install({ out, targets = ['web'], brand = null, src = DEFAULT_SRC, dryRun = false }) {
  out = path.resolve(out);
  src = path.resolve(src);
  guardOut(out, src);
  if (fs.existsSync(path.join(out, LOCK))) {
    throw new VendorError(`${LOCK} already exists in ${rel(out)}/`, [], 'use `update` to change targets/brand, or `verify` to check drift');
  }
  const plan = buildPlan({ targets: parseTargets(targets), brandPath: resolveBrand(brand), src });
  const actions = [];
  const conflicts = [];
  for (const [name, f] of plan.files) {
    const cur = readIf(path.join(out, name));
    if (!cur) actions.push({ file: name, action: 'add', after: f.content });
    else if (cur.equals(f.content)) actions.push({ file: name, action: 'adopt' });
    else conflicts.push(`${name}: already exists with different content (not vendored by this tool)`);
  }
  if (conflicts.length) throw new VendorError('refusing to overwrite existing files', conflicts, 'move or remove them, then re-run install');
  const lock = makeLock(plan, out);
  if (!dryRun) {
    for (const a of actions) if (a.after) writeAtomic(path.join(out, a.file), a.after);
    writeLock(out, lock);
  }
  return { out, lock, actions, dryRun };
}

export function verify({ out, src = DEFAULT_SRC }) {
  out = path.resolve(out);
  const lock = readLock(out);
  const issues = [];
  const outdated = [];
  const warnings = [];
  for (const [name, entry] of Object.entries(lock.files)) {
    const cur = readIf(path.join(out, name));
    if (!cur) issues.push({ file: name, kind: 'missing', detail: `listed in ${LOCK} but not on disk` });
    else if (sha(cur) !== entry.sha256) issues.push({ file: name, kind: 'modified', detail: `hash differs from ${LOCK} (local edits)` });
  }
  if (lock.version !== PKG.version) outdated.push({ file: LOCK, detail: `vendored ${lock.version}, source is ${PKG.version}` });
  try {
    const brandPath = lockBrand(lock, out);
    if (brandPath && lock.brand.sha256 && sha(fs.readFileSync(brandPath)) !== lock.brand.sha256) {
      outdated.push({ file: lock.brand.path, detail: 'brand file changed since vendoring' });
    }
    const plan = buildPlan({ targets: parseTargets(lock.targets), brandPath, src: path.resolve(src) });
    for (const [name, f] of plan.files) {
      const e = lock.files[name];
      if (!e) outdated.push({ file: name, detail: 'new upstream file for vendored targets' });
      else if (e.sha256 !== sha(f.content)) outdated.push({ file: name, detail: 'upstream changed' });
    }
    for (const name of Object.keys(lock.files)) {
      if (!plan.files.has(name)) outdated.push({ file: name, detail: 'no longer part of these targets upstream' });
    }
  } catch (e) {
    if (!(e instanceof VendorError)) throw e;
    warnings.push(`upstream comparison skipped: ${e.message}${e.details.length ? ` (${e.details.join('; ')})` : ''}`);
  }
  return { out, lock, ok: issues.length === 0, issues, outdated, warnings };
}

export function update({ out, targets, brand, src = DEFAULT_SRC, dryRun = false }) {
  out = path.resolve(out);
  src = path.resolve(src);
  guardOut(out, src);
  const lock = readLock(out);
  const brandPath = brand == null ? lockBrand(lock, out) : brand === 'none' ? null : resolveBrand(brand);
  const plan = buildPlan({ targets: parseTargets(targets ?? lock.targets), brandPath, src });
  const changes = [];
  const conflicts = [];
  for (const [name, f] of plan.files) {
    const cur = readIf(path.join(out, name));
    const entry = lock.files[name];
    if (!cur) changes.push({ file: name, action: entry ? 'restore' : 'add', after: f.content });
    else if (cur.equals(f.content)) changes.push({ file: name, action: 'unchanged' });
    else if (!entry) conflicts.push(`${name}: exists but is not tracked by ${LOCK}`);
    else if (sha(cur) !== entry.sha256) conflicts.push(`${name}: modified locally since vendoring`);
    else changes.push({ file: name, action: 'modify', before: cur, after: f.content });
  }
  for (const [name, entry] of Object.entries(lock.files)) {
    if (plan.files.has(name)) continue;
    const cur = readIf(path.join(out, name));
    if (!cur) continue;
    if (sha(cur) !== entry.sha256) conflicts.push(`${name}: modified locally; refusing to remove`);
    else changes.push({ file: name, action: 'remove', before: cur });
  }
  if (conflicts.length) {
    throw new VendorError('refusing to touch user-modified or untracked files', conflicts,
      'revert the edits (or delete the file to accept upstream), then re-run update');
  }
  const nextLock = makeLock(plan, out);
  if (!dryRun) {
    for (const c of changes) {
      const p = path.join(out, c.file);
      if (c.action === 'remove') fs.unlinkSync(p);
      else if (c.after) writeAtomic(p, c.after);
    }
    writeLock(out, nextLock);
  }
  return { out, previous: lock, lock: nextLock, changes, dryRun };
}

// Minimal line diff (common prefix/suffix trim + LCS on the middle).
export function lineDiff(a, b) {
  const A = a.split('\n');
  const B = b.split('\n');
  let s = 0;
  while (s < A.length && s < B.length && A[s] === B[s]) s++;
  let e = 0;
  while (e < A.length - s && e < B.length - s && A[A.length - 1 - e] === B[B.length - 1 - e]) e++;
  const x = A.slice(s, A.length - e);
  const y = B.slice(s, B.length - e);
  const ops = [];
  if (x.length * y.length > 4e6) {
    x.forEach((l) => ops.push(`- ${l}`));
    y.forEach((l) => ops.push(`+ ${l}`));
  } else {
    const dp = Array.from({ length: x.length + 1 }, () => new Uint32Array(y.length + 1));
    for (let i = x.length - 1; i >= 0; i--) {
      for (let j = y.length - 1; j >= 0; j--) {
        dp[i][j] = x[i] === y[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < x.length && j < y.length) {
      if (x[i] === y[j]) { ops.push(`  ${x[i]}`); i++; j++; }
      else if (dp[i + 1][j] >= dp[i][j + 1]) ops.push(`- ${x[i++]}`);
      else ops.push(`+ ${y[j++]}`);
    }
    while (i < x.length) ops.push(`- ${x[i++]}`);
    while (j < y.length) ops.push(`+ ${y[j++]}`);
  }
  return {
    line: s + 1,
    ops,
    added: ops.filter((o) => o[0] === '+').length,
    removed: ops.filter((o) => o[0] === '-').length
  };
}

// ---------------------------------------------------------------- CLI

const USAGE = `usage: node scripts/vendor.mjs <install|verify|update> --out DIR [options]

  install   vendor selected targets into DIR and write DIR/${LOCK}
  verify    check DIR against ${LOCK} (missing / modified files; upstream changes)
  update    preview and apply upstream changes; never overwrites local edits

options
  --out DIR            destination directory (required)
  --targets a,b        ${Object.keys(TARGETS).join(', ')} (install default: web; update default: from lock)
  --brand PATH|none    brand override tokens file (update default: from lock; none = base)
  --dry-run            print the plan / diff preview without writing
  --src DIR            source artifact dir (default: dist/ of this repo)
  --diff-lines N       max diff lines per file in update preview (default 40)

exit codes: 0 ok, 1 drift or refused, 2 usage error`;

export function parseArgs(argv) {
  const opts = { cmd: null, dryRun: false, diffLines: 40 };
  const valued = { '--out': 'out', '--targets': 'targets', '--brand': 'brand', '--src': 'src', '--diff-lines': 'diffLines' };
  for (let i = 0; i < argv.length; i++) {
    let arg = argv[i];
    let val;
    if (arg.startsWith('--') && arg.includes('=')) [arg, val] = [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)];
    if (arg === '-h' || arg === '--help') opts.help = true;
    else if (arg === '--dry-run') opts.dryRun = true;
    else if (valued[arg]) {
      val ??= argv[++i];
      if (val === undefined || val.startsWith('--')) throw new VendorError(`${arg} needs a value`);
      opts[valued[arg]] = valued[arg] === 'diffLines' ? Number(val) : val;
    } else if (!arg.startsWith('-') && !opts.cmd) opts.cmd = arg;
    else throw new VendorError(`unknown argument: ${arg}`);
  }
  return opts;
}

function describeBrand(lock) {
  return lock.brand?.path ? `${lock.brand.name} (${lock.brand.path})` : `${lock.brand?.name ?? 'base'} (base)`;
}

export function main(argv, log = console.log, err = console.error) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (e) {
    err(`vendor: ${e.message}\n\n${USAGE}`);
    return 2;
  }
  if (opts.help) { log(USAGE); return 0; }
  if (!['install', 'verify', 'update'].includes(opts.cmd)) {
    err(`vendor: ${opts.cmd ? `unknown command "${opts.cmd}"` : 'missing command'}\n\n${USAGE}`);
    return 2;
  }
  if (!opts.out) { err(`vendor: --out DIR is required\n\n${USAGE}`); return 2; }
  const common = { out: opts.out, src: opts.src ?? DEFAULT_SRC };
  const dry = opts.dryRun ? ' (dry run: nothing written)' : '';
  try {
    if (opts.cmd === 'install') {
      const r = install({ ...common, targets: opts.targets ?? ['web'], brand: opts.brand === 'none' ? null : opts.brand, dryRun: opts.dryRun });
      log(`vendor install -> ${rel(r.out)}/  targets: ${r.lock.targets.join(', ')}  brand: ${describeBrand(r.lock)}  v${r.lock.version}`);
      for (const a of r.actions) log(`  ${a.action.padEnd(9)}${a.file}`);
      log(`${r.actions.length} files + ${LOCK}${dry}`);
      return 0;
    }
    if (opts.cmd === 'verify') {
      const r = verify(common);
      log(`vendor verify ${rel(r.out)}/  targets: ${r.lock.targets.join(', ')}  brand: ${describeBrand(r.lock)}  v${r.lock.version}`);
      for (const i of r.issues) log(`  ${i.kind.padEnd(10)}${i.file}  ${i.detail}`);
      for (const o of r.outdated) log(`  ${'outdated'.padEnd(10)}${o.file}  ${o.detail}`);
      for (const w of r.warnings) log(`  note      ${w}`);
      if (r.ok) {
        log(`ok: ${Object.keys(r.lock.files).length} files match ${LOCK}${r.outdated.length ? `; ${r.outdated.length} upstream change(s), run update` : ''}`);
        return 0;
      }
      err(`drift: ${r.issues.length} issue(s). Restore missing files with \`update\`; revert local edits (update refuses to overwrite them).`);
      return 1;
    }
    const r = update({ ...common, targets: opts.targets, brand: opts.brand, dryRun: opts.dryRun });
    log(`vendor update -> ${rel(r.out)}/  targets: ${r.lock.targets.join(', ')}  brand: ${describeBrand(r.lock)}  v${r.lock.version}`);
    const meta = [];
    if (r.previous.version !== r.lock.version) meta.push(`version ${r.previous.version} -> ${r.lock.version}`);
    if (r.previous.targets.join() !== r.lock.targets.join()) meta.push(`targets ${r.previous.targets.join(',')} -> ${r.lock.targets.join(',')}`);
    if (describeBrand(r.previous) !== describeBrand(r.lock) || r.previous.brand?.sha256 !== r.lock.brand.sha256) meta.push(`brand ${describeBrand(r.previous)} -> ${describeBrand(r.lock)}`);
    for (const m of meta) log(`  lock      ${m}`);
    let changed = 0;
    for (const c of r.changes) {
      if (c.action === 'unchanged') continue;
      changed++;
      if (c.action !== 'modify') { log(`  ${c.action.padEnd(10)}${c.file}`); continue; }
      const d = lineDiff(c.before.toString('utf8'), c.after.toString('utf8'));
      log(`  modify    ${c.file}  (+${d.added} -${d.removed})`);
      log(`    @@ line ${d.line}`);
      for (const op of d.ops.slice(0, opts.diffLines)) log(`    ${op}`);
      if (d.ops.length > opts.diffLines) log(`    ... ${d.ops.length - opts.diffLines} more diff lines`);
    }
    const same = r.changes.length - changed;
    log(changed ? `${changed} change(s), ${same} unchanged${dry}` : `up to date (${same} files)${dry}`);
    return 0;
  } catch (e) {
    if (!(e instanceof VendorError)) throw e;
    err(`vendor ${opts.cmd}: error: ${e.message}`);
    for (const d of e.details) err(`  - ${d}`);
    if (e.hint) err(`hint: ${e.hint}`);
    return 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
