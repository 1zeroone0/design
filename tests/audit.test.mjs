// scripts/audit.mjs, the downstream conformance linter: the case and primitive rules.
// Each fixture is a file in a fresh temporary directory, audited as an app would be.
import {test, describe, after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {auditFile} from '../scripts/audit.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dg-audit-'));
let n = 0;
after(() => fs.rmSync(dir, {recursive: true, force: true}));
// Findings for one source file, as `rule:line` so a failure shows where.
function audit(source, ext = '.css') {
  const file = path.join(dir, 'app' + (n++) + ext);
  fs.writeFileSync(file, source);
  return auditFile(file, dir).map(f => f.rule + ':' + f.line);
}
const only = (rule, found) => found.filter(f => f.startsWith(rule + ':'));

describe('no-text-transform', () => {
  test('uppercase, capitalize and lowercase fail in CSS', () => {
    assert.deepEqual(audit('.app-label { text-transform: uppercase; }\n.app-a{text-transform:capitalize}\n.app-b { text-transform : lowercase }\n'),
      ['no-text-transform:1', 'no-text-transform:2', 'no-text-transform:3']);
  });
  test('in a <style> block and a style attribute in markup', () => {
    assert.deepEqual(only('no-text-transform', audit('<style>\n.app-x { text-transform: uppercase; }\n</style>\n<b style="text-transform: capitalize">x</b>\n', '.html')),
      ['no-text-transform:2', 'no-text-transform:4']);
  });
  test('none, other properties and markup text pass', () => {
    assert.deepEqual(audit('.app-label { text-transform: none; font-variant-numeric: tabular-nums; }\n'), []);
    assert.deepEqual(audit('<p>We never use text-transform: uppercase here.</p>\n', '.html'), []);
  });
  test('dg-audit-ignore-line still silences one line', () => {
    assert.deepEqual(audit('.app-kbd { text-transform: uppercase; } /* dg-audit-ignore-line */\n.app-x { text-transform: uppercase; }\n'),
      ['no-text-transform:2']);
  });
});

describe('no-primitive-restyle', () => {
  test('shape, type or colour on a .dg-* selector fails', () => {
    const css = [
      '.dg-btn { border-radius: 0; }',
      '.dg-row-title { font-size: 20px; }',
      '.dg-row { font-weight: 700; }',
      '.dg-section-title { letter-spacing: .1em; }',
      '.dg-actions { background: var(--surface); }',
      '.dg-record { background-color: var(--surface); }',
      '.dg-cell-value { color: var(--text); }',
      '.dg-cell-key { font-family: var(--font-mono); }',
      '.app-shell .dg-btn.is-primary { color: var(--text); }',
      '.app-a, .dg-btn { border-radius: 2px; }',
      'main > .dg-row { color: var(--text); }'
    ].join('\n') + '\n';
    assert.deepEqual(only('no-primitive-restyle', audit(css)), css.trim().split('\n').map((_, i) => 'no-primitive-restyle:' + (i + 1)));
  });
  test('layout on a primitive passes', () => {
    assert.deepEqual(audit('.dg-stage { min-height: 0; grid-template-columns: 1fr 2fr; }\n.dg-actions { position: sticky; bottom: 0; }\n'), []);
  });
  test("an app's own classes are free to style", () => {
    assert.deepEqual(audit('.app-graph { color: var(--text); font-weight: 600; border-radius: var(--radius-sm); background: var(--surface); }\n' +
      '.my-dg-like { color: var(--text); }\n.appdg-x { font-size: 12px; }\n'), []);
  });
  test('in a <style> block of markup too', () => {
    assert.deepEqual(only('no-primitive-restyle', audit('<style>\n.dg-btn { color: var(--text); }\n</style>\n', '.html')), ['no-primitive-restyle:2']);
  });
  test('a selector in a script string or markup text is not CSS', () => {
    assert.deepEqual(audit("const s = '.dg-btn { color: red }';\n", '.js'), []);
  });
  test('dg-audit-ignore-line still silences one line', () => {
    assert.deepEqual(audit('.dg-btn { border-radius: 0; } /* dg-audit-ignore-line */\n.dg-btn { border-radius: 0; }\n'),
      ['no-primitive-restyle:2']);
  });
  // Suspected bug (scripts/audit.mjs): the rule reads one line at a time, so a rule written over several lines is never caught.
  test('a multi-line rule restyling a primitive fails', () => {
    assert.deepEqual(only('no-primitive-restyle', audit('.dg-btn {\n  color: var(--text);\n}\n')), ['no-primitive-restyle:2']);
  });
  // Suspected bug (scripts/audit.mjs): a .dg-* ancestor makes any descendant a "primitive", including the app's own view in .dg-stage.
  test("an app's own class inside .dg-stage is free to style", () => {
    assert.deepEqual(audit('.dg-stage .app-graph { color: var(--text); }\n'), []);
  });
});

// Suspected bug (scripts/audit.mjs, scripts/check.mjs): the grammar's own primitive stylesheets are audited as app CSS, so `npm run check` fails.
test("the grammar's own stylesheets pass the audit that check.mjs runs on them", () => {
  for (const name of ['grammar.css', 'workbench.css']) {
    assert.deepEqual(auditFile(path.join(ROOT, 'dist', name), ROOT).filter(f => f.rule === 'no-primitive-restyle').length, 0, name);
  }
});
