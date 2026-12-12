#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { validateSchema } from './schema.mjs';
import { loadTokens, generateOutputs, grammarAssets } from './build-tokens.mjs';
import { auditFile } from './audit.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const failures = [];
let checksPassed = 0;

function pass() { checksPassed++; }
function fail(msg) { failures.push(msg); }

function hexToRgb(hex) {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

function relLum(hex) {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(hexA, hexB) {
  const l1 = relLum(hexA);
  const l2 = relLum(hexB);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

function oklchL(hex) {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s;
}

// APCA 0.0.98G-4g perceptual lightness contrast (|Lc|).
function apcaLc(fgHex, bgHex) {
  const toY = (hex) => {
    const [r, g, b] = hexToRgb(hex).map((v) => Math.pow(v / 255, 2.4));
    const y = 0.2126729 * r + 0.7151522 * g + 0.0721750 * b;
    return y < 0.022 ? y + Math.pow(0.022 - y, 1.414) : y;
  };
  const txtY = toY(fgHex);
  const bgY = toY(bgHex);
  if (Math.abs(bgY - txtY) < 0.0005) return 0;
  if (bgY > txtY) {
    const sapc = (Math.pow(bgY, 0.56) - Math.pow(txtY, 0.57)) * 1.14;
    return sapc < 0.1 ? 0 : (sapc - 0.027) * 100;
  }
  const sapc = (Math.pow(bgY, 0.65) - Math.pow(txtY, 0.62)) * 1.14;
  return sapc > -0.1 ? 0 : Math.abs((sapc + 0.027) * 100);
}

const REQUIRED_COLORS = [
  'canvas', 'surface', 'surfaceSubtle', 'surfaceRaised',
  'content', 'contentSec', 'meta', 'receded', 'recededSec',
  'strokeSubtle', 'stroke', 'strokeControl',
  'accent', 'danger', 'dangerSolid', 'dangerOnSolid',
  'warning', 'success', 'info'
];

function validateTokenSet(label, tokens) {
  validateSchema(tokens, {label});
  pass();
  const hexRe = /^#[0-9a-fA-F]{6}$/;
  const defaultPhase = tokens.brand?.defaultPhase?.$value;
  if (!defaultPhase || !tokens.phases?.[defaultPhase]) {
    fail(`[${label}] defaultPhase "${defaultPhase}" missing from phases`);
    return;
  }
  pass();

  for (const [pk, phase] of Object.entries(tokens.phases)) {
    const c = phase.color || {};
    for (const key of REQUIRED_COLORS) {
      const val = c[key]?.$value;
      if (!val || !hexRe.test(val)) {
        fail(`[${label}:${pk}] missing or invalid hex for color.${key}`);
        continue;
      }
      const lower = val.toLowerCase();
      if (lower === '#000000' || lower === '#ffffff') {
        fail(`[${label}:${pk}] color.${key} uses forbidden pure black/white (${val})`);
      }
    }

    // WCAG 2.2 AA Contrast Gate (4.5:1 text, 3.0:1 non-text UI/stems)
    const textPairs = [
      ['content', 'canvas', 4.5],
      ['content', 'surface', 4.5],
      ['content', 'surfaceSubtle', 4.5],
      ['content', 'surfaceRaised', 4.5],
      ['contentSec', 'canvas', 4.5],
      ['contentSec', 'surface', 4.5],
      ['contentSec', 'surfaceSubtle', 4.5],
      ['meta', 'canvas', 4.5],
      ['meta', 'surface', 4.5],
      ['meta', 'surfaceSubtle', 4.5],
      ['meta', 'surfaceRaised', 4.5],
      ['receded', 'surface', 4.5],
      ['dangerOnSolid', 'dangerSolid', 4.5]
    ];
    const uiPairs = [
      ['danger', 'surface', 3.0],
      ['danger', 'surfaceSubtle', 3.0],
      ['danger', 'surfaceRaised', 3.0],
      ['warning', 'canvas', 3.0],
      ['warning', 'surface', 3.0],
      ['warning', 'surfaceSubtle', 3.0],
      ['success', 'surface', 3.0],
      ['success', 'surfaceSubtle', 3.0],
      ['info', 'surface', 3.0],
      ['info', 'surfaceSubtle', 3.0],
      ['accent', 'surface', 3.0],
      ['accent', 'surfaceSubtle', 3.0],
      ['strokeControl', 'surface', 3.0]
    ];

    for (const [fg, bg, min] of [...textPairs, ...uiPairs]) {
      const a = c[fg]?.$value;
      const b = c[bg]?.$value;
      if (!a || !b) continue;
      const ratio = contrastRatio(a, b);
      if (ratio < min) {
        fail(`[${label}:${pk}] contrast ${fg}(${a}) on ${bg}(${b}) = ${ratio.toFixed(2)}:1 < ${min}:1`);
      } else {
        pass();
      }
    }

    // APCA perceptual contrast floors (body >= 75, secondary >= 60, meta >= 45 / 42 raised)
    const apcaPairs = [
      ['content', 'canvas', 75],
      ['content', 'surface', 75],
      ['content', 'surfaceSubtle', 75],
      ['content', 'surfaceRaised', 75],
      ['contentSec', 'canvas', 60],
      ['contentSec', 'surface', 60],
      ['contentSec', 'surfaceSubtle', 60],
      ['meta', 'canvas', 45],
      ['meta', 'surface', 45],
      ['meta', 'surfaceSubtle', 45],
      ['meta', 'surfaceRaised', 42]
    ];
    for (const [fg, bg, minLc] of apcaPairs) {
      const a = c[fg]?.$value;
      const b = c[bg]?.$value;
      if (!a || !b) continue;
      const lc = apcaLc(a, b);
      if (lc < minLc) {
        fail(`[${label}:${pk}] APCA ${fg}(${a}) on ${bg}(${b}) = Lc ${lc.toFixed(1)} < ${minLc}`);
      } else {
        pass();
      }
    }

    if (c.mineral?.$value) {
      for (const bg of ['surface', 'surfaceSubtle', 'surfaceRaised']) {
        if (!c[bg]?.$value) continue;
        const ratio = contrastRatio(c.mineral.$value, c[bg].$value);
        if (ratio < 3.0) fail(`[${label}:${pk}] contrast mineral(${c.mineral.$value}) on ${bg}(${c[bg].$value}) = ${ratio.toFixed(2)}:1 < 3.0:1`);
        else pass();
      }
    }
    if (c.accentInk?.$value) {
      const dark = phase.polarity?.$value === 'dark';
      const inkFg = dark ? c.canvas?.$value : c.surfaceRaised?.$value;
      if (inkFg) {
        const ratio = contrastRatio(inkFg, c.accentInk.$value);
        const lc = apcaLc(inkFg, c.accentInk.$value);
        if (ratio < 4.5) fail(`[${label}:${pk}] contrast inkFillFg(${inkFg}) on accentInk(${c.accentInk.$value}) = ${ratio.toFixed(2)}:1 < 4.5:1`);
        else pass();
        if (lc < 70) fail(`[${label}:${pk}] APCA inkFillFg(${inkFg}) on accentInk(${c.accentInk.$value}) = Lc ${lc.toFixed(1)} < 70`);
        else pass();
      }
    }

    // Monotonic OKLCH surface luminance ladder (prevents flat/muddy layering)
    if (c.canvas?.$value && c.surface?.$value && c.surfaceSubtle?.$value && c.surfaceRaised?.$value) {
      const dark = phase.polarity?.$value === 'dark';
      const Lc = oklchL(c.canvas.$value);
      const Ls = oklchL(c.surface.$value);
      const Lss = oklchL(c.surfaceSubtle.$value);
      const Lr = oklchL(c.surfaceRaised.$value);
      const ladder = dark
        ? [['canvas->surface', Ls - Lc, 0.025], ['surface->surfaceSubtle', Lss - Ls, 0.025], ['surfaceSubtle->surfaceRaised', Lr - Lss, 0.025]]
        : [['canvas->surface', Ls - Lc, 0.012], ['surfaceSubtle->surface', Ls - Lss, 0.012], ['surface->surfaceRaised', Lr - Ls, 0.012]];
      for (const [step, dL, minStep] of ladder) {
        if (dL < minStep) {
          fail(`[${label}:${pk}] OKLCH surface step ${step} dL=${dL.toFixed(4)} < ${minStep}`);
        } else {
          pass();
        }
      }
    }
  }
}

// CLI flags: optional --brand <path> and --out <dir> (mirrors build-tokens.mjs)
const args = process.argv.slice(2);
const brandIdx = args.indexOf('--brand');
const brandPath = brandIdx !== -1 ? args[brandIdx + 1] : null;
const outIdx = args.indexOf('--out');
const outDir = outIdx !== -1 ? path.resolve(process.cwd(), args[outIdx + 1]) : path.join(ROOT, 'dist');
const outLabel = path.relative(process.cwd(), outDir) || '.';

if (brandIdx !== -1 && !brandPath) {
  fail('[cli] --brand requires a path to a *.tokens.json override file');
}

// 1. Validate base tokens + all brand override files (+ explicit --brand if outside tokens/brands/)
const { tokens: baseTokens, states } = loadTokens(null);
validateTokenSet('base', baseTokens);

const checkedBrandFiles = new Set();
const brandsDir = path.join(ROOT, 'tokens/brands');
if (fs.existsSync(brandsDir)) {
  for (const f of fs.readdirSync(brandsDir).filter((n) => n.endsWith('.tokens.json'))) {
    const fullBrand = path.join(brandsDir, f);
    checkedBrandFiles.add(path.resolve(fullBrand));
    const { tokens: brandTokens } = loadTokens(path.join('tokens/brands', f));
    validateTokenSet(f, brandTokens);
  }
}

let activeTokens = baseTokens;
if (brandPath) {
  const fromCwd = path.resolve(process.cwd(), brandPath);
  const resolvedBrand = path.isAbsolute(brandPath) ? brandPath : (fs.existsSync(fromCwd) ? fromCwd : path.resolve(ROOT, brandPath));
  const { tokens: targetBrandTokens } = loadTokens(brandPath);
  activeTokens = targetBrandTokens;
  if (!checkedBrandFiles.has(path.resolve(resolvedBrand))) {
    validateTokenSet(path.basename(resolvedBrand), targetBrandTokens);
  }
}

// 2. Validate state order invariant (Rex OSC 7501 canonical order)
const expectedOrder = ['error', 'blocked', 'working', 'done', 'idle'];
if (JSON.stringify(states.order) !== JSON.stringify(expectedOrder)) {
  fail(`[states.json] order must be ${JSON.stringify(expectedOrder)}, got ${JSON.stringify(states.order)}`);
} else {
  pass();
}

// 3. Stale-output check on emitted dist/ (or --out dir) for base or --brand
const expectedDist = generateOutputs(activeTokens, states);
const outArg = outIdx !== -1 ? ` --out ${args[outIdx + 1]}` : '';
const rebuildCmd = brandPath ? `node scripts/build-tokens.mjs --brand ${brandPath}${outArg}` : 'npm run build';
for (const [name, expected] of Object.entries(expectedDist)) {
  const p = path.join(outDir, name);
  if (!fs.existsSync(p)) {
    fail(`[${outLabel}] missing generated file ${outLabel}/${name} — run "${rebuildCmd}"`);
    continue;
  }
  const actual = fs.readFileSync(p, 'utf8');
  if (actual !== expected) {
    fail(`[${outLabel}] stale file ${outLabel}/${name} — run "${rebuildCmd}"`);
  } else {
    pass();
  }
}

// Verify generated TUI host palette clears text AA (>= 4.5:1 on background) and separates cyan/mineral from blue/info.
try {
  const rex = JSON.parse(expectedDist['theme.rex.json']);
  for (const theme of rex.themes || []) {
    for (const idx of ['1', '2', '3', '4', '5', '6', '9', '10', '11', '12', '13', '14']) {
      const ratio = contrastRatio(theme.ansi[idx], theme.background);
      if (ratio < 4.5) fail(`[theme.rex.json:${theme.id}] ansi[${idx}](${theme.ansi[idx]}) on bg(${theme.background}) = ${ratio.toFixed(2)}:1 < 4.5:1`);
      else pass();
    }
    if (theme.ansi['4'] === theme.ansi['6']) {
      fail(`[theme.rex.json:${theme.id}] ansi[6] duplicates ansi[4] (${theme.ansi['4']}) — mineral slot should stay distinct`);
    } else {
      pass();
    }
  }
} catch (err) {
  fail(`[theme.rex.json] parse/contrast check failed: ${err.message}`);
}

// 4. Specimen hygiene + JS syntax check (app/TUI specimens must stay app-agnostic & error-free)
const appSpecimens = ['specimens/workbench.html', 'specimens/terminal.html'];
for (const rel of appSpecimens) {
  const full = path.join(ROOT, rel);
  if (!fs.existsSync(full)) {
    fail(`[specimens] missing ${rel}`);
    continue;
  }
  const src = fs.readFileSync(full, 'utf8');
  if (src.includes('>──<') || src.includes('&gt;──&lt;')) {
    fail(`[${rel}] contains personal Ogham mark (>──<) — keep app/TUI grammar agnostic`);
  } else {
    pass();
  }
  if (/backdrop-filter\s*:/i.test(src)) {
    fail(`[${rel}] contains forbidden backdrop-filter`);
  } else {
    pass();
  }
  if (/#000000|#ffffff\b/i.test(src)) {
    fail(`[${rel}] contains forbidden pure #000000 or #ffffff`);
  } else {
    pass();
  }
  const scripts = [...src.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)];
  scripts.forEach((m, idx) => {
    try {
      new vm.Script(m[1]);
      pass();
    } catch (err) {
      fail(`[${rel}] script[${idx}] syntax error: ${err.message}`);
    }
  });
}

// 5. Verify structural grammar primitives, starter template, and dogfood audit.mjs
const requiredAssets = [
  ...grammarAssets.map(name => 'dist/' + name),
  'templates/web-starter.html',
  'spec/composition.md',
  'spec/tui-grammar.md',
  'skills/compose-client/SKILL.md',
  'LICENSE'
];
for (const rel of requiredAssets) {
  const full = path.join(ROOT, rel);
  if (!fs.existsSync(full)) {
    fail(`[assets] missing required grammar file: ${rel}`);
  } else {
    pass();
  }
}

// With --out, verify the actual downstream bundle, not just our own dist/.
if (outDir !== path.join(ROOT,'dist') && (args.includes('--with-grammar') ||
    grammarAssets.some(name=>fs.existsSync(path.join(outDir,name))))) {
  for (const name of grammarAssets) {
    const dst=path.join(outDir,name);
    if (!fs.existsSync(dst) || !fs.readFileSync(dst).equals(fs.readFileSync(path.join(ROOT,'dist',name))))
      fail('Missing or stale grammar asset: ' + dst);
    else pass();
  }
}

for (const rel of [...grammarAssets.map(name => 'dist/'+name), ...appSpecimens,
    'specimens/index.html', 'templates/web-starter.html']) {
  const full = path.join(ROOT, rel);
  if (!fs.existsSync(full)) continue;
  const findings = auditFile(full, ROOT);
  if (findings.length) {
    for (const f of findings) fail(`[audit:${f.file}:${f.line}] (${f.rule}) ${f.message}`);
  } else {
    pass();
  }
}

try {
  const grammarMod = await import(new URL('../dist/grammar.js', import.meta.url));
  for (const id of states.order) {
    const meta=grammarMod.STATE_META[id];
    if (!meta || Object.entries(meta).some(([k,v])=>states.states[id][k]!==v))
      fail('Runtime state drift: '+id);
    else pass();
  }
  const segs = grammarMod.computeLedgerSegments({ error: 1, blocked: 2, working: 1, done: 3, idle: 0 });
  if (segs.length !== 5 || segs[0].key !== 'all' || segs[0].count !== 7 || segs[1].key !== 'error') {
    fail('[dist/grammar.js] computeLedgerSegments invariant failed');
  } else {
    pass();
  }
  if (grammarMod.projectState('in_progress', { in_progress: 'working' }) !== 'working') {
    fail('[dist/grammar.js] projectState mapping failed');
  } else {
    pass();
  }
  if (grammarMod.formatStepper(0, 5) !== '01 / 05') {
    fail('[dist/grammar.js] formatStepper formatting failed');
  } else {
    pass();
  }
} catch (err) {
  fail(`[dist/grammar.js] runtime import/test failed: ${err.message}`);
}

if (failures.length) {
  console.error(`\nFAIL (${failures.length} error${failures.length === 1 ? '' : 's'}):`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}

const scope = brandPath ? `brand "${activeTokens.brand.name.$value}" -> ${outLabel}/` : `base + brand overrides -> ${outLabel}/`;
console.log(`PASS (${checksPassed} deterministic checks passed [${scope}]: semantic schema, WCAG contrast pairs, dist freshness, specimen hygiene & syntax)`);
