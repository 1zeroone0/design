import type { StatusSignal } from './tokens';
import type { LedgerSegment } from './grammar';

// ---------------------------------------------------------------------------
// Evidence primitives
// ---------------------------------------------------------------------------

/** Scalar shown in a fact, metric or block row. */
export type RowValue = string | number;

/** A labelled evidence row: `[label, value]`. Used by facts, history and block rows. */
export type Row = readonly [label: string, value: RowValue];

/** Block types used by the reference projection. Domains may add their own. */
export type KnownBlockType =
  | 'comparison' | 'decision' | 'evidence' | 'trace' | 'capability' | 'links'
  | 'facts' | 'history';
export type BlockType = KnownBlockType | (string & {});

/** An ordered piece of record evidence rendered in the inspector. */
export interface Block {
  readonly type: BlockType;
  readonly title?: string;
  readonly text?: string;
  readonly rows?: readonly Row[];
}

/** Overflow facts (beyond the first four) composed into a section. */
export interface FactsSection extends Block {
  readonly type: 'facts';
  readonly title: 'Details';
  readonly rows: readonly Row[];
}

/** Record history composed into a section. */
export interface HistorySection extends Block {
  readonly type: 'history';
  readonly title: 'Activity';
  readonly rows: readonly Row[];
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

/** Client-only (non-mutating) actions; never sent to the application. */
export type LocalActionId =
  | 'search' | 'filter' | 'groups' | 'table' | 'next' | 'previous' | 'close' | 'clear';

export interface LocalAction {
  readonly id: LocalActionId;
  readonly label: string;
}

/** A domain mutation offered by a record. `confirm` holds the confirmation prompt. */
export interface RecordAction {
  readonly id: string;
  readonly label: string;
  readonly confirm?: string;
}

/** A validated action bound to a specific record and record version. */
export interface InvocationPlan extends RecordAction {
  readonly target: string;
  readonly version: number;
}

/** Payload passed to `ClientApi.invoke`. The principal is supplied by the host. */
export interface InvokeRequest {
  readonly id: string;
  readonly target: string;
  readonly version: number;
  readonly confirmed: boolean;
}

/** Anything identifying an action to invoke, e.g. an `ActionSearchEntry` or `InvocationPlan`. */
export interface ActionRef {
  readonly id: string;
  /** Defaults to the selected record when omitted. */
  readonly target?: string | null;
  /** Defaults to the target's current version when omitted. */
  readonly version?: number;
}

/** Every action accepted by `Client.dispatch`. */
export type ClientAction = LocalActionId | 'lens' | 'metric' | 'signal' | 'inspect';

// ---------------------------------------------------------------------------
// Records, lenses, metrics, snapshots
// ---------------------------------------------------------------------------

/** A record as emitted by the application. Domain vocabulary stays in `status`. */
export interface SourceRecord {
  readonly id: string;
  /** Required (safe integer) when the record offers actions. */
  readonly version?: number;
  readonly title?: string;
  readonly kind?: string;
  /** Domain status, projected through the snapshot ontology. */
  readonly status?: string;
  /** Explicit canonical signal; overrides `status` projection. */
  readonly signal?: StatusSignal;
  readonly subtitle?: string;
  readonly value?: RowValue;
  readonly agentId?: string;
  /** Membership in the built-in `inbox` view. */
  readonly attention?: boolean;
  readonly tags?: readonly string[];
  readonly facts?: readonly Row[];
  readonly actions?: readonly RecordAction[];
  readonly history?: readonly Row[];
  readonly blocks?: readonly Block[];
  readonly [field: string]: unknown;
}

/** A record after ontology projection: `signal` is always canonical. */
export type ProjectedRecord<R extends SourceRecord = SourceRecord> =
  R & { readonly signal: StatusSignal };

/** Maps domain status strings onto the closed 5-state ontology. */
export type Ontology = Readonly<Record<string, StatusSignal>>;

export interface Metric {
  readonly id: string;
  readonly label: string;
  readonly value: RowValue;
  /** Record ids counted by the metric; selecting it narrows the lens to them. */
  readonly ids: readonly string[];
}

/** Built-in views. `inbox` = records with `attention`, `agents` = `kind: 'agent'`. */
export type ViewId = 'inbox' | 'agents';

export interface ViewDef {
  readonly id: ViewId;
  readonly label: string;
}

/** Application-defined lens. The id `results` is reserved. */
export interface LensDef {
  readonly id: string;
  readonly label: string;
  readonly ids: readonly string[];
  readonly metrics?: readonly Metric[];
}

/** A lens as listed by `Client.read()`, with its member count. */
export interface LensSummary {
  readonly id: string;
  readonly label: string;
  readonly ids?: readonly string[];
  readonly metrics?: readonly Metric[];
  readonly count: number;
}

/** A complete, self-contained application state at one revision. */
export interface Snapshot<R extends SourceRecord = SourceRecord> {
  /** Non-negative safe integer; older or equal revisions are discarded. */
  readonly revision: number;
  readonly records: readonly R[];
  readonly ontology?: Ontology;
  readonly lenses?: readonly LensDef[];
  readonly metrics?: Partial<Record<ViewId, readonly Metric[]>>;
}

// ---------------------------------------------------------------------------
// Client state and read model
// ---------------------------------------------------------------------------

export type Layout = 'groups' | 'table';

export interface ClientState {
  /** A lens id, a built-in view id, or `results` while searching. */
  readonly lens: ViewId | 'results' | (string & {});
  readonly search: string;
  readonly filter: string;
  readonly metric: string | null;
  readonly signal: StatusSignal | null;
  readonly layout: Layout;
  readonly selected: string | null;
}

export interface ClientView<R extends SourceRecord = SourceRecord> extends ClientState {
  readonly revision: number;
  readonly title: string;
  readonly metrics: readonly Metric[];
  readonly lenses: readonly LensSummary[];
  /** Counts before the signal filter, so the rail stays whole while filtered. */
  readonly ledger: LedgerSegment[];
  /** Rows in canonical severity order. */
  readonly rows: readonly ProjectedRecord<R>[];
  readonly record: ProjectedRecord<R> | null;
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

export interface LensSearchEntry {
  readonly type: 'lens';
  readonly id: string;
  readonly label: string;
}
export interface RecordSearchEntry {
  readonly type: 'record';
  readonly id: string;
  readonly label: string | undefined;
}
export interface ActionSearchEntry {
  readonly type: 'action';
  readonly id: string;
  readonly label: string;
  readonly target: string;
  readonly version: number;
}
export interface LocalSearchEntry extends LocalAction {
  readonly type: 'local';
}
export type SearchEntry =
  | LensSearchEntry | RecordSearchEntry | ActionSearchEntry | LocalSearchEntry;

// ---------------------------------------------------------------------------
// Composition
// ---------------------------------------------------------------------------

export interface ComposedRecord {
  readonly header: { readonly id: string; readonly version: number | undefined };
  readonly identity: {
    readonly signal: StatusSignal | undefined;
    readonly status: string | undefined;
    readonly title: string | undefined;
    readonly subtitle: string | undefined;
  };
  /** At most four. */
  readonly facts: readonly Row[];
  readonly gate: { readonly lead: Block | undefined; readonly actions: readonly RecordAction[] };
  readonly sections: readonly (Block | FactsSection | HistorySection)[];
}

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

export interface Client<R extends SourceRecord = SourceRecord> {
  read(): ClientView<R>;
  /**
   * Accept a complete snapshot. Returns `false` for stale (older or equal)
   * revisions. Throws without changing state for invalid snapshots.
   */
  accept(snapshot: Snapshot<R>): boolean;
  search(query?: string): SearchEntry[];

  dispatch(action: 'lens', value: string): ClientView<R>;
  dispatch(action: 'search' | 'filter', value?: string | null): ClientView<R>;
  dispatch(action: 'metric', value?: string | null): ClientView<R>;
  dispatch(action: 'signal', value?: StatusSignal | null): ClientView<R>;
  dispatch(action: 'inspect', value: string): ClientView<R>;
  dispatch(action: 'groups' | 'table' | 'next' | 'previous' | 'close' | 'clear'): ClientView<R>;

  /**
   * Bind an action to a target at a version. Throws if the action is no longer
   * offered or the record version changed.
   */
  prepare(id: string, target?: string | null, version?: number): InvocationPlan;
}

// ---------------------------------------------------------------------------
// Transport
// ---------------------------------------------------------------------------

/** Receives invalidation hints carrying the new revision. */
export type RevisionListener = (revision: number) => void;

export interface ClientApi<R extends SourceRecord = SourceRecord> {
  snapshot(): Snapshot<R> | PromiseLike<Snapshot<R>>;
  /** Performs a mutation and returns the resulting snapshot. Never retried. */
  invoke(request: InvokeRequest): Snapshot<R> | PromiseLike<Snapshot<R>>;
  /** Optional invalidation stream; returns an unsubscribe function. */
  subscribe?(listener: RevisionListener): (() => unknown) | void;
}

export interface Connection<R extends SourceRecord = SourceRecord> {
  readonly client: Client<R>;
  /** Fetch a snapshot unless `revision` is already applied. Bursts coalesce. */
  refresh(revision?: number): Promise<void>;
  close(): void;
  /** Throws `Confirmation required` when the action has `confirm` and `confirmed` is not true. */
  invoke(action: ActionRef, confirmed?: boolean): Promise<void>;
}

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------

export declare const views: readonly ViewDef[];
export declare const localActions: readonly LocalAction[];

/** Throws `Unmapped signal for <id>` when no canonical signal can be resolved. */
export declare function projectRecord<R extends SourceRecord>(
  record: R,
  ontology?: Ontology
): ProjectedRecord<R>;

export declare function composeRecord(record: SourceRecord): ComposedRecord;

export declare function createClient<R extends SourceRecord = SourceRecord>(
  initial: Snapshot<R>
): Client<R>;

export declare function connect<R extends SourceRecord = SourceRecord>(
  api: ClientApi<R>,
  changed: (view: ClientView<R>) => void,
  failed?: (error: unknown) => void
): Promise<Connection<R>>;
