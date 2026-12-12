#!/usr/bin/env node
// Zero-dependency token contract validator + DTCG 2025.10 interchange exporter.
//
//   validateSchema(tokens)  -> throws SchemaValidationError on invalid merged token sets
//   toDTCG(tokens)          -> interoperable DTCG 2025.10 document (structured color/dimension values)
//   node scripts/schema.mjs [brand-file]   -> prints the DTCG document to stdout
//
// See spec/interchange.md.
import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';
import { loadTokens } from './build-tokens.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const SCHEMA_PATH = path.join(ROOT, 'tokens/semantic.schema.json');
export const EXTENSION_NAMESPACE = 'design-grammar';
export const DIMENSION_UNITS = Object.freeze(['px', 'rem']);
export const TOKEN_TYPES = Object.freeze(['string', 'color', 'dimension', 'number', 'fontFamily']);

const DIMENSION_RE = /^(-?(?:\d+(?:\.\d+)?|\.\d+))(px|rem)$/;
const HEX_RE = /^#[0-9a-fA-F]{6}$/;

// The JSON Schema subset this validator implements. Any other keyword in the
// schema is rejected loudly rather than silently ignored.
const SUPPORTED_KEYWORDS = new Set([
  '$schema', '$id', '$comment', '$defs', '$ref', 'title', 'description',
  'type', 'const', 'enum',
  'properties', 'required', 'additionalProperties', 'minProperties',
  'pattern', 'minLength',
  'items', 'minItems'
]);

export class SchemaValidationError extends Error {
  constructor(issues, label = null) {
    const head = `${label ? `[${label}] ` : ''}Token schema validation failed (${issues.length} issue${issues.length === 1 ? '' : 's'}):`;
    super([head, ...issues.map((i) => `  - ${i.path}: ${i.message}`)].join('\n'));
    this.name = 'SchemaValidationError';
    this.issues = issues;
  }
}

let cachedSchema = null;
export function loadSchema() {
  if (!cachedSchema) cachedSchema = JSON.parse(fs.readFileSync(SCHEMA_PATH, 'utf8'));
  return cachedSchema;
}

// ---------------------------------------------------------------------------
// helpers

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function formatPath(at) {
  if (at.length === 0) return '(root)';
  let out = '';
  for (const seg of at) {
    if (typeof seg === 'number') out += `[${seg}]`;
    else if (/^[A-Za-z_$][\w$-]*$/.test(seg)) out += out ? `.${seg}` : seg;
    else out += `[${JSON.stringify(seg)}]`;
  }
  return out;
}

function fmt(value) {
  if (value === undefined) return 'undefined';
  if (typeof value === 'number' && !Number.isFinite(value)) return String(value);
  const s = JSON.stringify(value);
  return s.length > 80 ? `${s.slice(0, 77)}...` : s;
}

function kindOf(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'number' && !Number.isFinite(value)) return String(value);
  return typeof value;
}

function matchesType(value, type) {
  switch (type) {
    case 'object': return isPlainObject(value);
    case 'array': return Array.isArray(value);
    case 'string': return typeof value === 'string';
    case 'number': return typeof value === 'number' && Number.isFinite(value);
    case 'integer': return Number.isInteger(value);
    case 'boolean': return typeof value === 'boolean';
    case 'null': return value === null;
    default: throw new Error(`semantic.schema.json: unsupported JSON Schema type "${type}"`);
  }
}

function report(ctx, at, message) {
  ctx.issues.push({ path: formatPath(at), message });
}

function hasIssueAt(ctx, at) {
  const p = formatPath(at);
  return ctx.issues.some((i) => i.path === p || i.path.startsWith(`${p}.`) || i.path.startsWith(`${p}[`));
}

// ---------------------------------------------------------------------------
// JSON Schema subset

const checkedSchemas = new WeakSet();

function assertSupportedSchema(schema) {
  if (checkedSchemas.has(schema)) return;
  const unsupported = [];
  const visit = (node, at) => {
    if (typeof node === 'boolean') return;
    if (!isPlainObject(node)) {
      unsupported.push(`${at || '#'} (schema node must be an object or boolean)`);
      return;
    }
    for (const k of Object.keys(node)) {
      if (!SUPPORTED_KEYWORDS.has(k)) unsupported.push(`${at || '#'}/${k}`);
    }
    for (const [k, sub] of Object.entries(node.properties || {})) visit(sub, `${at}/properties/${k}`);
    for (const [k, sub] of Object.entries(node.$defs || {})) visit(sub, `${at}/$defs/${k}`);
    if (node.additionalProperties !== undefined) visit(node.additionalProperties, `${at}/additionalProperties`);
    if (node.items !== undefined) visit(node.items, `${at}/items`);
  };
  visit(schema, '');
  if (unsupported.length) {
    throw new Error(`scripts/schema.mjs: schema uses keywords outside the supported subset: ${unsupported.join(', ')}`);
  }
  checkedSchemas.add(schema);
}

function resolveRef(ref, root) {
  if (!ref.startsWith('#/')) throw new Error(`scripts/schema.mjs: only local "#/..." $ref is supported (got "${ref}")`);
  let node = root;
  for (const raw of ref.slice(2).split('/')) {
    const key = raw.replace(/~1/g, '/').replace(/~0/g, '~');
    if (!isPlainObject(node) || !Object.hasOwn(node, key)) {
      throw new Error(`scripts/schema.mjs: unresolved $ref "${ref}"`);
    }
    node = node[key];
  }
  return node;
}

function validateNode(value, schema, at, ctx) {
  if (schema === true) return;
  if (schema === false) {
    report(ctx, at, 'is not allowed here');
    return;
  }
  if (schema.$ref) validateNode(value, resolveRef(schema.$ref, ctx.root), at, ctx);

  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((t) => matchesType(value, t))) {
      report(ctx, at, `expected ${types.join(' | ')}, got ${kindOf(value)}`);
      return;
    }
  }
  if (Object.hasOwn(schema, 'const') && !isDeepStrictEqual(value, schema.const)) {
    report(ctx, at, `expected ${fmt(schema.const)}, got ${fmt(value)}`);
  }
  if (schema.enum && !schema.enum.some((e) => isDeepStrictEqual(e, value))) {
    report(ctx, at, `expected one of ${schema.enum.map(fmt).join(', ')}, got ${fmt(value)}`);
  }

  if (typeof value === 'string') {
    if (schema.minLength !== undefined && [...value].length < schema.minLength) {
      report(ctx, at, `must be at least ${schema.minLength} character(s), got ${fmt(value)}`);
    }
    if (schema.pattern !== undefined && !new RegExp(schema.pattern, 'u').test(value)) {
      report(ctx, at, `${fmt(value)} does not match pattern ${schema.pattern}`);
    }
  }

  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      report(ctx, at, `must contain at least ${schema.minItems} item(s), got ${value.length}`);
    }
    if (schema.items !== undefined) {
      value.forEach((item, i) => validateNode(item, schema.items, [...at, i], ctx));
    }
  }

  if (isPlainObject(value)) {
    // DTCG groups may carry $description / $extensions; `$`-prefixed keys are
    // metadata, so they don't count as members for minProperties /
    // additionalProperties.
    const keys = Object.keys(value);
    const members = keys.filter((k) => !k.startsWith('$'));
    if (schema.minProperties !== undefined && members.length < schema.minProperties) {
      report(ctx, at, `must define at least ${schema.minProperties} entr${schema.minProperties === 1 ? 'y' : 'ies'}, got ${members.length}`);
    }
    for (const k of schema.required || []) {
      if (!Object.hasOwn(value, k)) report(ctx, [...at, k], 'is required but missing');
    }
    const props = schema.properties || {};
    for (const k of keys) {
      if (Object.hasOwn(props, k)) {
        validateNode(value[k], props[k], [...at, k], ctx);
      } else if (schema.additionalProperties !== undefined && !k.startsWith('$')) {
        validateNode(value[k], schema.additionalProperties, [...at, k], ctx);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Token-level checks (every token in the tree, including the loosely typed
// typography.scale / radius / layout groups).

function parseDimension(value) {
  if (typeof value === 'string') {
    const m = DIMENSION_RE.exec(value);
    return m ? { value: Number(m[1]), unit: m[2] } : null;
  }
  if (isPlainObject(value)
    && typeof value.value === 'number' && Number.isFinite(value.value)
    && DIMENSION_UNITS.includes(value.unit)
    && Object.keys(value).every((k) => k === 'value' || k === 'unit')) {
    return { value: value.value, unit: value.unit };
  }
  return null;
}

function checkToken(token, at, ctx) {
  const valueAt = [...at, '$value'];
  const { $type: type, $value: value } = token;
  if (type === undefined) {
    report(ctx, [...at, '$type'], 'is required but missing (group-level $type inheritance is not used by this contract)');
    return;
  }
  if (!TOKEN_TYPES.includes(type)) {
    report(ctx, [...at, '$type'], `unsupported $type ${fmt(type)} (expected one of ${TOKEN_TYPES.join(', ')})`);
    return;
  }
  switch (type) {
    case 'dimension':
      if (!parseDimension(value)) {
        report(ctx, valueAt, `invalid dimension ${fmt(value)}: expected <number><${DIMENSION_UNITS.join('|')}> (e.g. "12px", "0.75rem") or { "value": <number>, "unit": "${DIMENSION_UNITS.join('" | "')}" }`);
      }
      break;
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        report(ctx, valueAt, `invalid number ${fmt(value)}: expected a finite JSON number (not a string)`);
      }
      break;
    case 'color':
      if (typeof value !== 'string' || !HEX_RE.test(value)) {
        report(ctx, valueAt, `invalid color ${fmt(value)}: expected 6-digit hex "#rrggbb"`);
      }
      break;
    case 'string':
      if (typeof value !== 'string' || value.length === 0) {
        report(ctx, valueAt, `invalid string ${fmt(value)}: expected a non-empty string`);
      }
      break;
    case 'fontFamily': {
      const ok = (typeof value === 'string' && value.length > 0)
        || (Array.isArray(value) && value.length > 0 && value.every((f) => typeof f === 'string' && f.length > 0));
      if (!ok) report(ctx, valueAt, `invalid fontFamily ${fmt(value)}: expected a non-empty string or non-empty array of non-empty strings`);
      break;
    }
  }
}

function checkTokenTree(node, at, ctx) {
  if (!isPlainObject(node)) return;
  for (const [k, v] of Object.entries(node)) {
    if (k.startsWith('$')) continue;
    const childAt = [...at, k];
    if (isPlainObject(v) && !Object.hasOwn(v, '$value')) {
      checkTokenTree(v, childAt, ctx);
      continue;
    }
    if (hasIssueAt(ctx, childAt)) continue; // schema pass already reported this token
    if (!isPlainObject(v)) {
      report(ctx, childAt, `expected a token ({ "$type", "$value" }) or a nested group, got ${kindOf(v)} ${fmt(v)}`);
    } else {
      checkToken(v, childAt, ctx);
    }
  }
}

/**
 * Validate a merged token set against tokens/semantic.schema.json (the JSON
 * Schema subset it uses) plus token-level DTCG value checks for every token.
 * Collects every issue and throws one SchemaValidationError; returns `tokens`
 * unchanged on success.
 */
export function validateSchema(tokens, { schema = loadSchema(), label = null } = {}) {
  assertSupportedSchema(schema);
  const ctx = { root: schema, issues: [] };
  validateNode(tokens, schema, [], ctx);
  checkTokenTree(tokens, [], ctx);
  if (ctx.issues.length) throw new SchemaValidationError(ctx.issues, label);
  return tokens;
}

// ---------------------------------------------------------------------------
// DTCG 2025.10 export

const round4 = (n) => Math.round(n * 10000) / 10000;

function convertValue(type, value) {
  switch (type) {
    case 'color': {
      const hex = value.toLowerCase();
      const components = [1, 3, 5].map((i) => round4(parseInt(hex.slice(i, i + 2), 16) / 255));
      return { colorSpace: 'srgb', components, alpha: 1, hex };
    }
    case 'dimension':
      return parseDimension(value);
    default:
      return structuredClone(value);
  }
}

function copyMeta(from, to, keys) {
  for (const k of keys) if (Object.hasOwn(from, k)) to[k] = structuredClone(from[k]);
}

function attachExtension(target, namespace, data) {
  target.$extensions = target.$extensions || {};
  target.$extensions[namespace] = { ...(target.$extensions[namespace] || {}), ...data };
}

function convertGroup(node, namespace) {
  const out = {};
  const meta = {};
  copyMeta(node, out, ['$description', '$deprecated']);
  for (const [k, v] of Object.entries(node)) {
    if (k.startsWith('$')) continue;
    if (Object.hasOwn(v, '$value')) {
      if (v.$type === 'string') {
        // `string` is not a DTCG type: keep it as namespaced group metadata.
        meta[k] = v.$value;
      } else {
        const token = { $type: v.$type, $value: convertValue(v.$type, v.$value) };
        copyMeta(v, token, ['$description', '$deprecated', '$extensions']);
        out[k] = token;
      }
    } else {
      const child = convertGroup(v, namespace);
      const hasMembers = Object.keys(child.out).some((ck) => !ck.startsWith('$'));
      if (hasMembers) {
        if (Object.keys(child.meta).length) attachExtension(child.out, namespace, child.meta);
        out[k] = child.out;
      } else if (Object.keys(child.meta).length) {
        // Group held only string metadata (e.g. `brand`): hoist to the parent.
        meta[k] = child.meta;
      }
    }
  }
  if (node.$extensions) out.$extensions = { ...structuredClone(node.$extensions), ...(out.$extensions || {}) };
  return { out, meta };
}

/**
 * Convert a (validated) token set into an interoperable DTCG 2025.10 document:
 * - color      -> { colorSpace: "srgb", components: [r, g, b], alpha: 1, hex }
 * - dimension  -> { value: <number>, unit: "px" | "rem" }
 * - `string` tokens (not a DTCG type) -> `$extensions["design-grammar"]` on the
 *   nearest group that still has tokens (all-string groups such as `brand`
 *   hoist to the document root).
 * The input is not mutated. Throws SchemaValidationError on invalid input.
 */
export function toDTCG(tokens, { namespace = EXTENSION_NAMESPACE, label = null, schema } = {}) {
  validateSchema(tokens, { label, ...(schema ? { schema } : {}) });
  const { out, meta } = convertGroup(tokens, namespace);
  if (Object.keys(meta).length) attachExtension(out, namespace, meta);
  return out;
}

// ---------------------------------------------------------------------------
// CLI

const USAGE = 'usage: node scripts/schema.mjs [brand-file]\n  Validates the merged token set and prints a DTCG 2025.10 document to stdout.\n';

export function main(argv = process.argv.slice(2)) {
  const args = argv.filter((a) => a !== '--');
  if (args.includes('-h') || args.includes('--help')) {
    process.stdout.write(USAGE);
    return 0;
  }
  if (args.length > 1 || args.some((a) => a.startsWith('-'))) {
    process.stderr.write(USAGE);
    return 2;
  }
  const brandPath = args[0] ?? null;
  try {
    const { tokens } = loadTokens(brandPath);
    const doc = toDTCG(tokens, { label: brandPath || 'tokens/base.tokens.json' });
    process.stdout.write(`${JSON.stringify(doc, null, 2)}\n`);
    return 0;
  } catch (err) {
    process.stderr.write(err instanceof SchemaValidationError ? `${err.message}\n` : `scripts/schema.mjs: ${err.message}\n`);
    return 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
