import type { StatusSignal } from './tokens.js';

export declare const STATUS_ORDER: readonly StatusSignal[];
export declare const BANNED_SYNONYMS: readonly string[];

export interface StateMeta {
  readonly label: string;
  readonly tone: 'danger' | 'warning' | 'info' | 'success' | 'meta';
  readonly ansi: number;
  readonly tuiStem: string;
  readonly tuiBar: string;
}

export declare const STATE_META: Readonly<Record<StatusSignal, StateMeta>>;

export interface LedgerSegment {
  key: 'all' | StatusSignal;
  state: StatusSignal | null;
  label: string;
  tone?: StateMeta['tone'];
  count: number;
  flex: number;
  share: number;
}

export declare function isCanonicalState(value: unknown): value is StatusSignal;
export declare function projectState(
  raw: unknown,
  mapping?: Record<string, StatusSignal>,
  fallback?: StatusSignal
): StatusSignal;
export declare function computeLedgerSegments(
  counts: Partial<Record<StatusSignal, number>>,
  options?: { includeZero?: boolean }
): LedgerSegment[];
export declare function formatStepper(index: number, total: number): string;
export declare function setPhase(
  phase: string,
  options?: { storageKey?: string; storagePrefix?: string; ground?: 'light' | 'dark' }
): string;
export declare function setDensity(
  density: 'comfortable' | 'compact',
  options?: { storageKey?: string; storagePrefix?: string }
): 'comfortable' | 'compact';
export declare function initPreferences(options?: {
  defaultPhase?: string;
  defaultDensity?: 'comfortable' | 'compact';
  validPhases?: string[] | null;
  storagePrefix?: string;
}): { phase: string; density: 'comfortable' | 'compact' };

export interface GrammarKeyHandlers {
  onSearch?: (e: KeyboardEvent) => void;
  onFilter?: (e: KeyboardEvent) => void;
  onNext?: (e: KeyboardEvent) => void;
  onPrev?: (e: KeyboardEvent) => void;
  onStepPrev?: (e: KeyboardEvent) => void;
  onStepNext?: (e: KeyboardEvent) => void;
  onEscape?: (e: KeyboardEvent) => void;
}

export declare function bindGrammarKeys(
  handlers: GrammarKeyHandlers,
  target?: EventTarget | null
): () => void;
