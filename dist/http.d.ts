import type {
  ConnectionStatus, InvokeRequest, OperationCatalog, RevisionListener,
  Snapshot, SourceRecord, StatusListener
} from './client.js';

/** A rejected request. `code` is the application's error code when it sent one. */
export interface RemoteError extends Error {
  readonly code?: string;
}

/** `ClientApi` over the reference HTTP+SSE wire protocol. */
export interface RemoteApi<R extends SourceRecord = SourceRecord> {
  snapshot(): Promise<Snapshot<R>>;
  invoke(request: InvokeRequest): Promise<Snapshot<R>>;
  after(revision: number): Promise<Snapshot<R>>;
  help(): Promise<OperationCatalog>;
  subscribe?(listener: RevisionListener, onStatus?: StatusListener): () => void;
}

/** `ClientApi` over a single persistent bidirectional WebSocket. */
export interface RealtimeApi<R extends SourceRecord = SourceRecord> {
  snapshot(): Promise<Snapshot<R>>;
  invoke(request: InvokeRequest): Promise<Snapshot<R>>;
  after(revision: number): Promise<Snapshot<R>>;
  help(): Promise<OperationCatalog>;
  subscribe(listener: RevisionListener, onStatus?: StatusListener): () => void;
  close(): void;
}

export interface RealtimeOptions {
  /** Automatically reconnect with exponential backoff + jitter on disconnect. Defaults to `true`. */
  reconnect?: boolean;
  /** Optional WebSocket constructor override (defaults to `globalThis.WebSocket`). */
  WebSocket?: typeof globalThis.WebSocket;
}

export type { ConnectionStatus, StatusListener };

/** Optional HTTP + SSE client (`GET/POST {base}/api`, `GET {base}/api/help`, `GET /events`). */
export function remote<R extends SourceRecord = SourceRecord>(base?: string, live?: true): RemoteApi<R> & {
  subscribe(listener: RevisionListener, onStatus?: StatusListener): () => void;
};
export function remote<R extends SourceRecord = SourceRecord>(base: string, live: false): RemoteApi<R> & {
  subscribe?: undefined;
};
export function remote<R extends SourceRecord = SourceRecord>(base?: string, live?: boolean): RemoteApi<R>;

/** Single-socket bidirectional WebSocket `ClientApi` with correlated RPCs, push invalidations, and epoch resync. */
export function realtime<R extends SourceRecord = SourceRecord>(
  url: string,
  options?: RealtimeOptions
): RealtimeApi<R>;
