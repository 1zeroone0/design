import type { ClientApi, OperationCatalog, Snapshot, SourceRecord } from './client.js';

/** `ClientApi` with the members the MCP server needs: the catalog and held reads. */
export type McpApi<R extends SourceRecord = SourceRecord> = ClientApi<R> & {
  help(): OperationCatalog | PromiseLike<OperationCatalog>;
  after(revision: number): Snapshot<R> | PromiseLike<Snapshot<R>>;
};

export interface McpOptions {
  /** Tool name prefix and `serverInfo.name`. Defaults to `app`. */
  name?: string;
  /** Newline-delimited JSON-RPC in, e.g. `process.stdin`. Must be a Node readable stream. */
  input?: NodeLikeReadable;
  /** Newline-delimited JSON-RPC out, e.g. `process.stdout`. */
  output?: { write(chunk: string): unknown };
}

/** Structural stand-in for `NodeJS.ReadableStream`, so this file needs no Node typings. */
export interface NodeLikeReadable {
  on(event: string, listener: (...args: any[]) => void): unknown;
  [Symbol.asyncIterator](): AsyncIterator<unknown>;
}

/**
 * A stdio MCP server (JSON-RPC 2.0, one message per line) for any application
 * API. Tools are regenerated from `api.help()` on each request:
 *
 * - `{name}_search {query}` — record and action search entries.
 * - `{name}_inspect {id}` — one projected record.
 * - `{name}_participants {}` — who is connected, reported states, and chats.
 * - `{name}_wait {after}` — `{revision, changes}` after the next change, where
 *   `changes` is `Client.since(after)` on that snapshot: transitions and incoming
 *   chat (`said: true`), correct even in a fresh session.
 * - one `{name}_{operation id with non-word characters as _}` per catalog
 *   operation, taking `{target, version}` when it applies to a record, plus its
 *   declared input. It returns the record, or `{revision}` for a workspace
 *   operation. Operations that need confirmation are sent unconfirmed, so the
 *   application refuses them.
 *
 * A failed call is a tool result with `isError: true` and text `{error, code}`.
 * Resolves when `input` ends.
 */
export function serveMcp<R extends SourceRecord = SourceRecord>(api: McpApi<R>, options?: McpOptions): Promise<void>;
