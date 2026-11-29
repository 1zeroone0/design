// Design Grammar — Zero-Dependency Headless Behavior Runtime (dist/grammar.js)
// Works in any browser framework (React, Vue, Svelte, Astro, vanilla HTML) or Node ESM.

export const STATUS_ORDER = Object.freeze(['error', 'blocked', 'working', 'done', 'idle']);

export const BANNED_SYNONYMS = Object.freeze([
  'Pending',
  'Open',
  'Waiting',
  'In review',
  'In progress',
  'Approved',
  'Resolved'
]);

export const STATE_META = Object.freeze({
  error:   Object.freeze({ label: 'Error',   tone: 'danger',  ansi: 1, tuiStem: '┆', tuiBar: '╍' }),
  blocked: Object.freeze({ label: 'Blocked', tone: 'warning', ansi: 3, tuiStem: '┃', tuiBar: '━' }),
  working: Object.freeze({ label: 'Working', tone: 'info',    ansi: 4, tuiStem: '╵', tuiBar: '─' }),
  done:    Object.freeze({ label: 'Done',    tone: 'success', ansi: 2, tuiStem: '•', tuiBar: '·' }),
  idle:    Object.freeze({ label: 'Idle',    tone: 'meta',    ansi: 8, tuiStem: '◦', tuiBar: '·' })
});

export function isCanonicalState(value) {
  return STATUS_ORDER.includes(value);
}

/**
 * DomainProjection: map any application-specific enum/status string 1-to-1
 * onto the closed 5-state ontology (error | blocked | working | done | idle).
 */
export function projectState(raw, mapping = {}, fallback = 'idle') {
  if (isCanonicalState(raw)) return raw;
  const key = String(raw ?? '').trim();
  const mapped = mapping[key] ?? mapping[key.toLowerCase()];
  if (isCanonicalState(mapped)) return mapped;
  if (!isCanonicalState(fallback)) {
    throw new Error(`Invalid fallback state "${fallback}". Expected one of: ${STATUS_ORDER.join(', ')}`);
  }
  return fallback;
}

/**
 * Compute proportional Ledger Rail segments in canonical severity order.
 * Returns [{ key: 'all', label: 'All', count, flex: 0, share: 1 }, ...nonZeroStates].
 */
export function computeLedgerSegments(counts = {}, { includeZero = false } = {}) {
  const total = STATUS_ORDER.reduce((sum, s) => sum + Math.max(0, Number(counts[s] || 0)), 0);
  const segments = [
    { key: 'all', state: null, label: 'All', count: total, flex: 0, share: 1 }
  ];
  for (const state of STATUS_ORDER) {
    const count = Math.max(0, Number(counts[state] || 0));
    if (!includeZero && count === 0) continue;
    const meta = STATE_META[state];
    segments.push({
      key: state,
      state,
      label: meta.label,
      tone: meta.tone,
      count,
      flex: Math.max(count, 1),
      share: total > 0 ? count / total : 0
    });
  }
  return segments;
}

/**
 * Format 1-based zero-padded inspector stepper count (e.g. "01 / 05").
 */
export function formatStepper(index, total) {
  if (!total || total < 1) return '00 / 00';
  const cur = Math.min(Math.max(index + 1, 1), total);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(cur)} / ${pad(total)}`;
}

let activeStoragePrefix = 'dg';

/**
 * Persist and apply daylight/brand phase on <html data-phase="...">.
 */
export function setPhase(phase, { storageKey, storagePrefix = activeStoragePrefix, ground } = {}) {
  if (typeof document === 'undefined') return phase;
  const root = document.documentElement;
  root.setAttribute('data-phase', phase);
  if (ground === 'light' || ground === 'dark') {
    root.setAttribute('data-ground', ground);
  } else {
    root.removeAttribute('data-ground');
  }
  const key = storageKey || `${storagePrefix}-phase`;
  try { localStorage.setItem(key, phase); } catch {}
  return phase;
}

/**
 * Persist and apply row density ("comfortable" | "compact") on <html data-density="...">.
 */
export function setDensity(density, { storageKey, storagePrefix = activeStoragePrefix } = {}) {
  const next = density === 'compact' ? 'compact' : 'comfortable';
  if (typeof document === 'undefined') return next;
  document.documentElement.setAttribute('data-density', next);
  const key = storageKey || `${storagePrefix}-density`;
  try { localStorage.setItem(key, next); } catch {}
  return next;
}

/**
 * Initialize phase & density from URL query params (?phase=, ?density=),
 * localStorage, or provided defaults.
 */
export function initPreferences({
  defaultPhase = 'dusk',
  defaultDensity = 'comfortable',
  validPhases = null,
  storagePrefix = 'dg'
} = {}) {
  activeStoragePrefix = storagePrefix || 'dg';
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return { phase: defaultPhase, density: defaultDensity };
  }
  const params = new URLSearchParams(window.location.search || '');
  const phaseKey = `${activeStoragePrefix}-phase`;
  const densityKey = `${activeStoragePrefix}-density`;
  let savedPhase = '';
  let savedDensity = '';
  try {
    savedPhase = (localStorage.getItem(phaseKey) || '').toLowerCase();
    savedDensity = (localStorage.getItem(densityKey) || '').toLowerCase();
  } catch {}

  const rawPhase = (params.get('phase') || '').toLowerCase().trim();
  const isAllowed = (p) => Boolean(p) && (!validPhases || validPhases.includes(p));
  const phase = isAllowed(rawPhase) ? rawPhase : (isAllowed(savedPhase) ? savedPhase : defaultPhase);

  const rawDensity = (params.get('density') || '').toLowerCase().trim();
  const density = (rawDensity === 'compact' || rawDensity === 'comfortable')
    ? rawDensity
    : ((savedDensity === 'compact' || savedDensity === 'comfortable') ? savedDensity : defaultDensity);

  setPhase(phase, { storageKey: phaseKey });
  setDensity(density, { storageKey: densityKey });
  return { phase, density };
}

function isEditableTarget(el) {
  if (!el) return false;
  const tag = (el.tagName || '').toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || el.isContentEditable;
}

/**
 * Bind standard two-ring keyboard ergonomics:
 *   Cmd/Ctrl+K -> outer search/dispatch (onSearch)
 *   /          -> inline view filter (onFilter)
 *   j / Down   -> next item (onNext)
 *   k / Up     -> previous item (onPrev)
 *   [ / ]      -> inspector stepper (onStepPrev / onStepNext)
 *   Escape     -> close sheet -> close inspector -> clear filter (onEscape)
 * Returns an unsubscribe function.
 */
export function bindGrammarKeys(handlers = {}, target = typeof window !== 'undefined' ? window : null) {
  if (!target) return () => {};
  const onKeyDown = (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      if (handlers.onSearch) {
        e.preventDefault();
        handlers.onSearch(e);
      }
      return;
    }
    if (e.key === 'Escape') {
      if (handlers.onEscape) handlers.onEscape(e);
      return;
    }
    if (isEditableTarget(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;

    if ((e.key === ':') && handlers.onSearch) {
      e.preventDefault();
      handlers.onSearch(e);
    } else if (e.key === '/' && handlers.onFilter) {
      e.preventDefault();
      handlers.onFilter(e);
    } else if ((e.key === 'j' || e.key === 'ArrowDown') && handlers.onNext) {
      e.preventDefault();
      handlers.onNext(e);
    } else if ((e.key === 'k' || e.key === 'ArrowUp') && handlers.onPrev) {
      e.preventDefault();
      handlers.onPrev(e);
    } else if (e.key === '[' && handlers.onStepPrev) {
      e.preventDefault();
      handlers.onStepPrev(e);
    } else if (e.key === ']' && handlers.onStepNext) {
      e.preventDefault();
      handlers.onStepNext(e);
    }
  };
  target.addEventListener('keydown', onKeyDown);
  return () => target.removeEventListener('keydown', onKeyDown);
}
