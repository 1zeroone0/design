import type { ClientView, Connection, EvidenceKinds, SourceRecord } from './client.js';
import type { LedgerSegment } from './grammar.js';
import type { StatusSignal } from './tokens.js';

/** `ansi` uses the host's 16-colour palette, `mono` keeps attributes only, `plain` has no escapes. */
export type TerminalMode = 'ansi' | 'mono' | 'plain';

export type Paint = (text: unknown, attr?: string, signal?: StatusSignal) => string;

/** A drawer row. `off` lists it dimmed and unselectable (a withheld action). */
export type TerminalChoice = string | {
  readonly label: string;
  readonly hint?: string;
  readonly state?: StatusSignal;
  readonly off?: boolean;
};

export interface TerminalToast {
  readonly text: string;
  readonly state?: StatusSignal;
  readonly bold?: boolean;
}

export interface TerminalPrompt {
  readonly glyph?: string;
  readonly label?: string;
  readonly text?: string;
  readonly hint?: string;
  readonly alert?: TerminalToast | null;
}

export interface TerminalRecordRef {
  readonly signal: StatusSignal;
  readonly title?: string | undefined;
}

export interface FrameOptions {
  /** Cells. Below 24×8 the frame renders a resize notice. */
  width?: number;
  height?: number;
  mode?: TerminalMode;
  detail?: boolean;
  footer?: string;
  offset?: number;
  help?: boolean;
  choices?: readonly TerminalChoice[];
  cursor?: number;
  drawer?: string;
  prompt?: TerminalPrompt | null;
  toast?: TerminalToast | null;
  note?: string;
  now?: number;
  blocks?: EvidenceKinds;
  resolve?: (id: string) => TerminalRecordRef | null | undefined;
}

export function clean(value: unknown): string;
export function cells(text: string): number;
export function clip(value: unknown, width: number): string;
export function wrap(value: unknown, width: number): string[];
export function ledgerBar(ledger: readonly LedgerSegment[], width: number, mode?: TerminalMode): string;
export function renderFrame(view: ClientView, options?: FrameOptions): string;

// ---------------------------------------------------------------------------
// Interaction state machine
// ---------------------------------------------------------------------------

export type TerminalKeyName = 'enter' | 'escape' | 'up' | 'down' | 'backspace';

export type TerminalKey =
  | TerminalKeyName
  | (string & {})
  | { readonly name: TerminalKeyName }
  | { readonly text: string };

export interface TerminalOptions {
  mode?: TerminalMode;
  blocks?: EvidenceKinds;
}

export interface TerminalSize {
  width?: number;
  height?: number;
  now?: number;
}

/**
 * Pure terminal interaction state machine over one `Connection`.
 *
 * Keys: `1–9` lenses, `j`/`k` select, `enter` inspect, `up`/`down` scroll detail,
 * `a`/`x` record actions (including ownership ops), `m` message the open record's
 * owner (or ask whom), `o` linked records, `g` table or group-by drawer,
 * `/` filter, `:` search (lenses, records, actions, participants), `f` signal,
 * `?` keys, `escape` back, `q` quit, plus any workspace core-action `key`.
 *
 * Explorer renders `activity` (record transitions only) and, when the record's
 * owner is a connected non-you participant, a separate `chat with <id>` block.
 */
export interface Terminal {
  press(key: TerminalKey): 'quit' | Promise<void> | null | undefined;
  frame(size?: TerminalSize): string;
  changed(view?: ClientView): void;
  fail(error: { readonly message: string }): void;
}

export function createTerminal<R extends SourceRecord = SourceRecord>(
  session: Connection<R>,
  options?: TerminalOptions
): Terminal;
