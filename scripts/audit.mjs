#!/usr/bin/env node
// Downstream Conformance Linter (scripts/audit.mjs)
// Usage: node scripts/audit.mjs <target-file-or-dir> [--allow-file <substring>]
// Guards the non-negotiable polish invariants without straitjacketing custom app POVs.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SKIP_DIRS = new Set([
  '.git', 'node_modules', 'dist', 'build', '.next', '.astro', 'out', 'target', 'coverage', '.turbo'
]);

const CODE_EXTS = new Set([
  '.css', '.scss', '.sass', '.html', '.htm', '.jsx', '.tsx', '.ts', '.js', '.mjs', '.cjs', '.astro', '.vue', '.svelte',
  '.swift', '.rs', '.go', '.lua'
]);

const CSS_EXTS = new Set(['.css', '.scss', '.sass']);
const TUI_EXTS = new Set(['.swift', '.rs', '.go', '.lua', '.js', '.mjs', '.cjs', '.ts']);

const PURE_BW_RE = /#(?:000000|ffffff|000|fff)\b|rgba?\(\s*(?:0\s*,\s*0\s*,\s*0|255\s*,\s*255\s*,\s*255)(?:\s*,\s*1(?:\.0+)?)?\s*\)/i;
const RAW_HEX_RE = /#[0-9a-fA-F]{3,8}\b/g;
const BACKDROP_RE = /backdrop-filter\s*:/i;
const FONT_FAMILY_RE = /font-family\s*:\s*([^;}{]+)/i;
const BANNED_STATUS_RE = /(?:status|state|badge|label|chip|pill|stage|phase)[^=\n]{0,30}['"`]\s*(Pending|In review|In progress|Waiting|Approved|Resolved)\s*['"`]|>\s*(Pending|In review|In progress|Waiting|Approved|Resolved)\s*</i;
const TUI_TRUECOLOR_RE = /(?:\\x1[bB]|\\u(?:\{1[bB]\}|001[bB])|\\033|\\e)\[(?:[0-9;]*;)?(?:38|48);[25];/;
const TUI_CELL_BG_RE = /(?:\\x1[bB]|\\u(?:\{1[bB]\}|001[bB])|\\033|\\e)\[(?:[0-9;]*;)?(?:4[0-7]|10[0-7])(?:;[0-9;]*)*m/;

function isTokenFile(filePath) {
  const base = path.basename(filePath).toLowerCase();
  return (
    base === 'tokens.css' ||
    base === 'design-tokens.css' ||
    base.endsWith('.tokens.json') ||
    base === 'tokens.ts' ||
    base === 'tokens.js' ||
    base === 'tokens.swift' ||
    base === 'tokens.rs' ||
    base === 'tokens.go' ||
    base === 'tokens.lua'
  );
}

function collectFiles(targetPath, allowPatterns) {
  const stat = fs.statSync(targetPath);
  if (stat.isFile()) return [targetPath];
  const results = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        walk(path.join(dir, entry.name));
      } else if (entry.isFile()) {
        const full = path.join(dir, entry.name);
        const ext = path.extname(entry.name).toLowerCase();
        if (!CODE_EXTS.has(ext)) continue;
        if (isTokenFile(full)) continue;
        if (allowPatterns.some((p) => full.includes(p))) continue;
        results.push(full);
      }
    }
  }
  walk(targetPath);
  return results;
}

export function auditFile(filePath, rootDir = process.cwd()) {
  const findings = [];
  const ext = path.extname(filePath).toLowerCase();
  const isCss = CSS_EXTS.has(ext);
  const rel = path.relative(rootDir, filePath) || path.basename(filePath);
  const src = fs.readFileSync(filePath, 'utf8');
  const lines = src.split(/\r?\n/);

  let inStyleBlock = isCss;
  let inBlockComment = false;
  let inFontFaceBlock = false;
  // The grammar's own stylesheets and specimens define the primitives they style.
  const ownsPrimitives = /(?:^|[\\/])(?:grammar|workbench)\.css$/.test(filePath) || /(?:^|[\\/])(?:specimens|templates)[\\/]/.test(filePath);
  let restyling = false, pendingSelector = '';

  lines.forEach((rawLine, idx) => {
    const lineNum = idx + 1;
    const line = rawLine;

    if (!isCss) {
      if (/<style\b[^>]*>/i.test(line)) inStyleBlock = true;
    }

    if (line.includes('dg-audit-ignore-line')) {
      if (!isCss && /<\/style>/i.test(line)) inStyleBlock = false;
      return;
    }

    // Track CSS/JS block comments simply so comments don't trigger style rules
    let checkLine = line;
    if (inBlockComment) {
      const endIdx = checkLine.indexOf('*/');
      if (endIdx === -1) {
        if (!isCss && /<\/style>/i.test(line)) inStyleBlock = false;
        return;
      }
      inBlockComment = false;
      checkLine = checkLine.slice(endIdx + 2);
    }
    checkLine = checkLine.replace(/\/\*[\s\S]*?\*\//g, '');
    const openComment = checkLine.indexOf('/*');
    if (openComment !== -1) {
      inBlockComment = true;
      checkLine = checkLine.slice(0, openComment);
    }
    const trimmed = checkLine.trim();
    if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('<!--')) {
      if (!isCss && /<\/style>/i.test(line)) inStyleBlock = false;
      return;
    }

    // 1. Pure black/white forbidden anywhere in UI files
    if (PURE_BW_RE.test(checkLine)) {
      findings.push({
        file: rel,
        line: lineNum,
        rule: 'no-pure-bw',
        message: 'Forbidden pure black/white (#000/#fff). Use ceramic tokens from dist/tokens.css.'
      });
    }

    // 2. backdrop-filter forbidden
    if (BACKDROP_RE.test(checkLine)) {
      findings.push({
        file: rel,
        line: lineNum,
        rule: 'no-backdrop-filter',
        message: 'Forbidden backdrop-filter. Use matte ceramic surface elevation tokens instead.'
      });
    }

    // 3. Raw hex colors inside CSS / <style>, inline style="...", or SVG fill/stroke attributes
    const styleAttrMatches = [...checkLine.matchAll(/style\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)].map((m) => m[1] || m[2] || '');
    const svgAttrMatches = [...checkLine.matchAll(/\b(?:fill|stroke|stop-color)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)].map((m) => m[1] || m[2] || '');
    const styleFragments = inStyleBlock ? [checkLine] : [...styleAttrMatches, ...svgAttrMatches];
    for (const frag of styleFragments) {
      const strippedUrls = frag.replace(/url\([^)]*\)/gi, '');
      const hexMatches = strippedUrls.match(RAW_HEX_RE);
      if (hexMatches) {
        const nonPure = hexMatches.filter((h) => !/^#(?:000000|ffffff|000|fff)$/i.test(h));
        if (nonPure.length > 0) {
          findings.push({
            file: rel,
            line: lineNum,
            rule: 'no-raw-hex',
            message: `Raw hex color (${nonPure.join(', ')}) in style/SVG. Use var(--*) tokens from dist/tokens.css.`
          });
          break;
        }
      }
    }

    // 4. Hardcoded font-family in CSS / <style> (exempt @font-face descriptors)
    if (inStyleBlock) {
      if (/@font-face\b/i.test(checkLine)) inFontFaceBlock = true;
      const fm = checkLine.match(FONT_FAMILY_RE);
      if (fm && !inFontFaceBlock) {
        const val = fm[1].trim();
        if (!/^var\(--font-(?:display|ui|mono)\b|^inherit\b/i.test(val)) {
          findings.push({
            file: rel,
            line: lineNum,
            rule: 'token-font-family',
            message: `Hardcoded font-family "${val}". Use var(--font-display), var(--font-ui), or var(--font-mono).`
          });
        }
      }
      if (inFontFaceBlock && checkLine.includes('}')) inFontFaceBlock = false;
    }

    // 5. Banned vague status synonyms in status/label UI markup or code
    // Case is the grammar's: sentence case in the source, never transformed in CSS.
    if ((isCss || inStyleBlock || /style\s*=/.test(checkLine)) && /text-transform\s*:\s*(?:uppercase|capitalize|lowercase)/i.test(checkLine)) {
      findings.push({
        file: rel,
        line: lineNum,
        rule: 'no-text-transform',
        message: 'Do not transform case in CSS. Write labels in sentence case; identifiers and units keep their own.'
      });
    }
    // A grammar primitive looks the same in every app. Compose `.dg-*`; do not restyle it.
    // The subject of a rule is its last compound selector: `.dg-stage .app-graph`
    // styles the app's own class and is free; `.app .dg-btn` restyles a primitive.
    if ((isCss || inStyleBlock) && !ownsPrimitives) {
      for (const piece of checkLine.split(/(?<=[{}])/)) {
        const open = piece.indexOf('{'), close = piece.indexOf('}');
        const body = open >= 0 ? piece.slice(open + 1) : piece;
        if (open >= 0) {
          const selector = (pendingSelector + ' ' + piece.slice(0, open)).trim();
          restyling = !selector.startsWith('@') && selector.split(',').some(one =>
            /\.dg-[\w-]+/.test(one.trim().split(/\s*[>+~]\s*|\s+/).pop() || ''));
          pendingSelector = '';
        } else if (close < 0 && !restyling && !/[:;]/.test(piece)) pendingSelector += ' ' + piece;
        if (restyling && /(?:^|[;{\s])(?:border-radius|font-family|font-size|font-weight|letter-spacing|background(?:-color)?|color)\s*:/.test(body)) {
          findings.push({
            file: rel,
            line: lineNum,
            rule: 'no-primitive-restyle',
            message: 'Do not restyle a .dg-* primitive (shape, type or colour). Compose primitives, or build a bespoke view inside .dg-stage with your own classes.'
          });
          restyling = false;
        }
        if (close >= 0) { restyling = false; pendingSelector = ''; }
      }
    }

    const bannedMatch = checkLine.match(BANNED_STATUS_RE);
    if (bannedMatch) {
      const word = bannedMatch[1] || bannedMatch[2];
      findings.push({
        file: rel,
        line: lineNum,
        rule: 'closed-5-state',
        message: `Banned vague status label "${word}". Project onto Error, Blocked, Working, Done, or Idle.`
      });
    }

    // 6. Canonical data-state values (must be error | blocked | working | done | idle)
    const stateAttrs = [...checkLine.matchAll(/\bdata-state\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)];
    for (const m of stateAttrs) {
      const val = (m[1] ?? m[2] ?? '').trim();
      if (!val || val.includes('${') || val.includes('{')) continue;
      if (!/^(?:error|blocked|working|done|idle)$/.test(val)) {
        findings.push({
          file: rel,
          line: lineNum,
          rule: 'canonical-data-state',
          message: `Non-canonical data-state="${val}". Expected one of: error, blocked, working, done, idle.`
        });
      }
    }

    // 7. TUI discipline (native/terminal files): no 24-bit RGB escapes or hardcoded cell backgrounds
    if (TUI_EXTS.has(ext)) {
      if (TUI_TRUECOLOR_RE.test(checkLine)) {
        findings.push({
          file: rel,
          line: lineNum,
          rule: 'tui-no-truecolor',
          message: 'Forbidden truecolor or indexed terminal escape. Use host-respecting ANSI-16 tokens from dist/tokens.* (see spec/tui-grammar.md).'
        });
      }
      if (TUI_CELL_BG_RE.test(checkLine)) {
        findings.push({
          file: rel,
          line: lineNum,
          rule: 'tui-no-cell-bg',
          message: 'Forbidden hardcoded ANSI cell background (40-47 / 100-107). Respect the host terminal canvas and use SGR 7 reverse on tight focused tags only.'
        });
      }
    }

    if (!isCss && /<\/style>/i.test(line)) inStyleBlock = false;
  });

  return findings;
}

export function auditTarget(targetPath, { allowPatterns = [] } = {}) {
  const resolved = path.resolve(targetPath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Target path does not exist: ${targetPath}`);
  }
  const files = collectFiles(resolved, allowPatterns);
  const rootDir = fs.statSync(resolved).isDirectory() ? resolved : path.dirname(resolved);
  const findings = [];
  for (const f of files) {
    findings.push(...auditFile(f, rootDir));
  }
  return { filesScanned: files.length, findings };
}

// CLI execution
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const allowPatterns = [];
  const targets = [];

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--allow-file' && args[i + 1]) {
      allowPatterns.push(args[++i]);
    } else if (!args[i].startsWith('-')) {
      targets.push(args[i]);
    }
  }

  if (targets.length === 0) {
    console.error('Usage: node scripts/audit.mjs <app-dir-or-file> [--allow-file <substring>]');
    process.exit(2);
  }

  let totalFiles = 0;
  const allFindings = [];
  for (const t of targets) {
    const { filesScanned, findings } = auditTarget(t, { allowPatterns });
    totalFiles += filesScanned;
    allFindings.push(...findings);
  }

  if (allFindings.length > 0) {
    console.error(`\nAUDIT FAIL (${allFindings.length} issue${allFindings.length === 1 ? '' : 's'} across ${totalFiles} file${totalFiles === 1 ? '' : 's'}):`);
    for (const f of allFindings) {
      console.error(`  ${f.file}:${f.line} [${f.rule}] ${f.message}`);
    }
    process.exit(1);
  }

  console.log(`AUDIT PASS (${totalFiles} file${totalFiles === 1 ? '' : 's'} scanned: token hygiene, zero pure B/W, zero backdrop-filter, token fonts, closed 5-state labels)`);
}
