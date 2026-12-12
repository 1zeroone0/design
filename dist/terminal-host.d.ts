import type { ClientApi, EvidenceKinds, SourceRecord } from './client.js';

/** What `readline.emitKeypressEvents` reports for one key. */
export interface Keypress {
  readonly name?: string;
  readonly ctrl?: boolean;
  readonly meta?: boolean;
  readonly shift?: boolean;
  readonly sequence?: string;
}

/** A TTY input stream, e.g. `process.stdin`. Must be a Node readable stream. */
export interface TerminalInput {
  readonly isTTY?: boolean;
  setRawMode(mode: boolean): unknown;
  pause(): unknown;
  on(event: 'keypress', listener: (text: string | undefined, key?: Keypress) => void): unknown;
  off(event: 'keypress', listener: (text: string | undefined, key?: Keypress) => void): unknown;
}

/** A TTY output stream, e.g. `process.stdout`. */
export interface TerminalOutput {
  readonly isTTY?: boolean;
  readonly columns?: number;
  readonly rows?: number;
  write(chunk: string): unknown;
  on(event: 'resize', listener: () => void): unknown;
  off(event: 'resize', listener: () => void): unknown;
}

export interface RunTerminalOptions {
  input?: TerminalInput;
  output?: TerminalOutput;
  /** `NO_COLOR` selects `mono`; a non-TTY output selects `plain`. */
  env?: Readonly<Record<string, string | undefined>>;
  /** Evidence kinds by block type, as `createTerminal` takes them. */
  blocks?: EvidenceKinds;
}

/**
 * Run `createTerminal` full-screen: raw mode, the alternate screen, redraws on
 * changes, resizes and every 30 s. Without `api.subscribe` it polls every
 * 1.5 s. Resolves after `q`, Ctrl-C, SIGINT or SIGTERM, with the terminal restored.
 */
export function runTerminal<R extends SourceRecord = SourceRecord>(
  api: ClientApi<R>,
  options?: RunTerminalOptions
): Promise<void>;
