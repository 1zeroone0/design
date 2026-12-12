import type { ClientApi, EvidenceKinds, SourceRecord } from './client.js';
import type { TerminalInput, TerminalOutput } from './terminal-host.js';

/**
 * Returns the application API. `live` is true only for `top`, which wants a
 * change stream (`subscribe`). `ops` needs `help()` and `wait` needs `after()`.
 */
export type OpenApi<R extends SourceRecord = SourceRecord> = (live: boolean) => ClientApi<R>;

export interface CliOptions {
  /** Defaults to `process.argv.slice(2)`. */
  argv?: readonly string[];
  /** Only read by `top` on a TTY. */
  input?: TerminalInput;
  /** `isTTY` and `columns` choose the mode and rail width. */
  output?: TerminalOutput;
  env?: Readonly<Record<string, string | undefined>>;
  /** Evidence kinds by block type, as `createTerminal` takes them. */
  blocks?: EvidenceKinds;
}

/**
 * The terminal ladder for any `ClientApi`. JSON results are one line each.
 *
 * - `top` — interactive (`runTerminal`) on a TTY; otherwise the same as `ls`.
 * - `up` — the ledger rail, then one line per row.
 * - `ls [--lens L] [--search Q] [--filter F] [--signal S] [--json]` — rows.
 * - `search <words…>` — search entries as JSON.
 * - `snapshot` — the authorized snapshot as JSON.
 * - `lint` — `lintSnapshot`: one `id  rule  fix` line per finding, then
 *   rejects (code `lint`); prints `composition ok, N records` when clean.
 * - `ops` — the operation catalog as JSON.
 * - `do <operation> [record] [--<field> value]… [--yes]` — prepare against the
 *   version just read, coerce `number` fields, invoke; prints the record, or
 *   `{revision}` for a workspace operation.
 * - `invoke '<json>'` — send a raw `InvokeRequest`; prints the snapshot.
 * - `wait <revision>` — prints `{revision}` of the first newer snapshot.
 *
 * Rejects on unknown commands and on any API error.
 */
export function runCli<R extends SourceRecord = SourceRecord>(open: OpenApi<R>, options?: CliOptions): Promise<void>;

/**
 * `runCli` as a program: prints a failure to stderr and exits `0` on success,
 * `3` for `forbidden`, `4` for `stale`, else `1` (including lint findings).
 */
export function main<R extends SourceRecord = SourceRecord>(open: OpenApi<R>, options?: CliOptions): Promise<never>;
