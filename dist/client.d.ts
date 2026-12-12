import type { StatusSignal } from './tokens.js';
import type { LedgerSegment } from './grammar.js';

// ---------------------------------------------------------------------------
// Evidence primitives
// ---------------------------------------------------------------------------

/** Scalar shown in a fact or block row. */
export type RowValue = string | number;

/** A labelled evidence row: `[label, value]`. Used by facts and block rows. */
export type Row = readonly [label: string, value: RowValue];

/** Built-in evidence block types. Any other type composes generically unless registered. */
export type KnownBlockType = 'comparison' | 'meter' | 'change' | 'trace' | 'links';
export type BlockType = KnownBlockType | (string & {});

interface BlockBase {
  readonly title?: string;
  readonly text?: string;
}

export interface ComparisonBlock extends BlockBase {
  readonly type: 'comparison';
  readonly rows: readonly Row[];
}

export type MeterRow = readonly [label: string, value: number, target?: number | null];
export interface MeterBlock extends BlockBase {
  readonly type: 'meter';
  readonly rows: readonly MeterRow[];
  readonly max?: number;
  readonly unit?: string;
}

export type ChangeRow = readonly [what: string, from: RowValue, to: RowValue];
export interface ChangeBlock extends BlockBase {
  readonly type: 'change';
  readonly rows: readonly ChangeRow[];
}

export type TraceRow = readonly [phase: string, size: number];
export interface TraceBlock extends BlockBase {
  readonly type: 'trace';
  readonly rows: readonly TraceRow[];
  readonly unit?: string;
}

export type LinkRow = readonly [id: string, label: string];
export interface LinksBlock extends BlockBase {
  readonly type: 'links';
  readonly rows: readonly LinkRow[];
}

export interface GenericBlock extends BlockBase {
  readonly type: string & {};
  readonly rows?: readonly Row[];
  readonly [field: string]: unknown;
}

export type KnownBlock = ComparisonBlock | MeterBlock | ChangeBlock | TraceBlock | LinksBlock;
export type Block = KnownBlock | GenericBlock;

/** One headline sentence, optional detail, and at most one proving figure. */
export interface Lead {
  readonly headline: string;
  readonly detail?: string;
  readonly figure?: Block;
}

// ---------------------------------------------------------------------------
// Fields and columns
// ---------------------------------------------------------------------------

/** How a field value is drawn (`text` is the default when omitted). */
export type FieldType = 'text' | 'percent' | 'time' | 'participant' | 'status';

export interface Fact {
  readonly label: string;
  readonly value: RowValue;
  readonly type?: FieldType;
  readonly unit?: string;
}
export type FactEntry = Row | Fact;

/** A labelled, typed record field. Built-in keys: `status`, `age`, `owner`. */
export interface Field {
  readonly key: 'status' | 'age' | 'owner' | (string & {});
  readonly label: string;
  readonly value: RowValue;
  readonly type?: FieldType;
  readonly unit?: string;
}

export type BuiltinColumnKey = 'title' | 'status' | 'age' | 'owner';
export type ColumnKey = BuiltinColumnKey | (string & {});

export interface Column {
  readonly key: ColumnKey;
  readonly label: string;
}

export type DefaultColumns = readonly [
  { readonly key: 'title'; readonly label: 'Title' },
  { readonly key: 'status'; readonly label: 'Status' },
  { readonly key: 'age'; readonly label: 'Age' },
  { readonly key: 'owner'; readonly label: 'Owner' }
];

export type ColumnSpec = ColumnKey | Column;

// ---------------------------------------------------------------------------
// Participants, activity and chat
// ---------------------------------------------------------------------------

export type ParticipantKind = 'human' | 'agent' | (string & {});

/** Who is reading the snapshot. Supplied by the host, never by the client. */
export interface Principal {
  readonly id: string;
  readonly label: string;
  readonly kind?: ParticipantKind;
}

/** A normalized activity or chat entry. `at` is epoch milliseconds. */
export interface ActivityEvent {
  readonly by?: string;
  readonly text?: string;
  readonly at?: number;
  readonly kind?: string;
  readonly rev?: number;
}

export type ActivityEntry = readonly [by: string, text: string] | ActivityEvent;

/** Something said between the reader and a participant. Not a record transition. */
export interface ChatEvent extends ActivityEvent {
  readonly about?: string;
}
export type ChatEntry = readonly [by: string, text: string] | ChatEvent;

/** Whoever is connected: person, agent, or script. Presence is derived, not registered. */
export interface Participant {
  readonly id: string;
  readonly kind?: ParticipantKind;
  readonly state?: StatusSignal;
  readonly on?: string;
  readonly note?: string;
  readonly you?: boolean;
  /** Conversation between this participant and the reader, oldest first. */
  readonly chat?: readonly ChatEntry[];
}

/** How another participant joins, rendered as copyable rows in the roster popover. */
export interface ConnectInfo {
  readonly title: string;
  readonly text?: string;
  readonly rows?: readonly Row[];
}

// ---------------------------------------------------------------------------
// Actions and typed input
// ---------------------------------------------------------------------------

export type LocalActionId =
  | 'search' | 'filter' | 'groups' | 'table' | 'next' | 'previous' | 'close' | 'clear';

export interface LocalAction {
  readonly id: LocalActionId;
  readonly label: string;
}

export interface FieldOption {
  readonly value: string;
  readonly label: string;
  readonly hint?: string;
  readonly state?: StatusSignal;
}

export type InputFieldType = 'text' | 'number' | 'choice';

export interface InputField {
  readonly name: string;
  readonly label: string;
  readonly type: InputFieldType;
  readonly options?: readonly FieldOption[];
  readonly min?: number;
  readonly max?: number;
  readonly value?: string | number;
  readonly placeholder?: string;
  readonly required?: boolean;
  readonly multiline?: boolean;
}

export type InputValue = string | number;
export type InputValues = Readonly<Record<string, InputValue | null | undefined>>;
export type CheckedInput = Readonly<Record<string, InputValue>>;

export type OwnsActionKind = 'take' | 'give' | 'release';

/** A domain mutation offered on a record. */
export interface RecordAction {
  readonly id: string;
  readonly label: string;
  readonly confirm?: string;
  readonly tone?: 'danger';
  readonly input?: readonly InputField[];
  readonly unavailable?: string;
  /** Ownership arbitration operation, drawn in the explorer's owner menu. */
  readonly owns?: OwnsActionKind;
}

export type Action = RecordAction;

export type ActionKey =
  | 'a' | 'b' | 'c' | 'd' | 'e' | 'f' | 'g' | 'h' | 'i' | 'j' | 'k' | 'l' | 'm'
  | 'n' | 'o' | 'p' | 'q' | 'r' | 's' | 't' | 'u' | 'v' | 'w' | 'x' | 'y' | 'z';

/** A workspace operation (no record target). */
export interface WorkspaceAction extends RecordAction {
  /** Free single-letter shortcut shown on the control strip button. */
  readonly key?: ActionKey;
  /** Marks the workspace chat operation (`say {to, text, about?}`). */
  readonly thread?: boolean;
  /** Marks the self-reported state operation (`report {state, on?, note?}`). */
  readonly presence?: boolean;
}

export interface RecordPlan extends RecordAction {
  readonly target: string;
  readonly version: number;
}

export interface WorkspacePlan extends WorkspaceAction {
  readonly target: null;
  readonly version?: undefined;
}

export type InvocationPlan = RecordPlan | WorkspacePlan;

export interface InvokeRequest {
  readonly id: string;
  readonly target: string | null;
  readonly version: number | undefined;
  readonly confirmed: boolean;
  readonly input?: CheckedInput;
}

export interface ActionRef {
  readonly id: string;
  readonly target?: string | null;
  readonly version?: number;
}

export type InvokeOptions = boolean | { readonly confirmed?: boolean; readonly input?: InputValues };
export type ClientAction = LocalActionId | 'lens' | 'signal' | 'inspect' | 'group';

// ---------------------------------------------------------------------------
// Records, lenses and snapshots
// ---------------------------------------------------------------------------

/** A record as emitted by the application. */
export interface SourceRecord {
  readonly id: string;
  /** Required (safe integer) when the record offers actions. */
  readonly version?: number;
  readonly title?: string;
  readonly kind?: string;
  readonly status?: string;
  readonly signal?: StatusSignal;
  /** Disallowed: every value must carry a label via `facts`. */
  readonly subtitle?: never;
  /** Disallowed: every measure must carry a label via `facts`. */
  readonly value?: never;
  /** Participant id currently owning the record (arbitration, not authorization). */
  readonly owner?: string;
  /** Epoch ms since entering the current status. */
  readonly since?: number;
  /** Membership in the built-in `inbox` view. */
  readonly attention?: boolean;
  readonly tags?: readonly string[];
  readonly facts?: readonly FactEntry[];
  readonly actions?: readonly RecordAction[];
  /** Record transitions, newest first. Never holds chat. */
  readonly history?: readonly ActivityEntry[];
  readonly lead?: Lead;
  readonly blocks?: readonly Block[];
  readonly [field: string]: unknown;
}

export type ProjectedRecord<R extends SourceRecord = SourceRecord> =
  R & { readonly signal: StatusSignal };

export type Ontology = Readonly<Record<string, StatusSignal>>;
export type SignalNames = Readonly<Partial<Record<StatusSignal, string>>>;

/** Built-in view id (`inbox` = records with `attention: true`). */
export type ViewId = 'inbox';

export interface ViewDef {
  readonly id: ViewId;
  readonly label: string;
}

export interface LensDef {
  readonly id: string;
  readonly label: string;
  readonly ids: readonly string[];
  readonly signals?: SignalNames;
  readonly groupBy?: string;
  readonly columns?: readonly ColumnSpec[];
}

export type Lens = LensDef;

/** Configures the built-in `inbox` view without replacing its label or membership. */
export interface ViewConfig {
  readonly id: ViewId;
  readonly signals?: SignalNames;
  readonly groupBy?: string;
  readonly columns?: readonly ColumnSpec[];
}

export interface LensSummary {
  readonly id: string;
  readonly label: string;
  readonly ids?: readonly string[];
  readonly signals?: SignalNames;
  readonly groupBy?: string;
  readonly columns?: readonly ColumnSpec[];
  readonly count: number;
}

/** A complete, authorized application snapshot at one monotonic revision. */
export interface Snapshot<R extends SourceRecord = SourceRecord> {
  readonly revision: number;
  /** Optional server boot epoch; when it changes, clients reset their revision fence cleanly. */
  readonly epoch?: string | number;
  readonly records: readonly R[];
  readonly ontology?: Ontology;
  readonly lenses?: readonly (LensDef | ViewConfig)[];
  readonly columns?: readonly ColumnSpec[];
  readonly signals?: SignalNames;
  readonly actions?: readonly WorkspaceAction[];
  readonly participants?: readonly Participant[];
  readonly connect?: ConnectInfo;
  readonly now?: number;
  readonly principal?: Principal;
}

// ---------------------------------------------------------------------------
// Client state, changes and read model
// ---------------------------------------------------------------------------

export type Layout = 'groups' | 'table';

export interface ClientState {
  readonly lens: ViewId | 'results' | (string & {});
  readonly search: string;
  readonly filter: string;
  readonly signal: StatusSignal | null;
  readonly layout: Layout;
  readonly selected: string | null;
}

export interface RowGroup<R extends SourceRecord = SourceRecord> {
  readonly key: string;
  readonly label: string;
  readonly state: StatusSignal;
  readonly rows: readonly ProjectedRecord<R>[];
}

export interface RecordDelta {
  readonly id: string;
  readonly type: 'added' | 'changed' | 'removed';
  readonly title: string | undefined;
  readonly signal: StatusSignal;
  readonly by: string | undefined;
  readonly kind: string | undefined;
  readonly text: string | undefined;
  readonly at: number | undefined;
  readonly mine: boolean;
  readonly own: boolean;
}

export interface JoinedDelta {
  readonly id: string;
  readonly type: 'joined';
  readonly kind: ParticipantKind | undefined;
  readonly signal: StatusSignal | undefined;
  readonly own: false;
}

export interface SaidDelta {
  readonly id: string;
  readonly type: 'said';
  readonly signal: StatusSignal | undefined;
  readonly by: string | undefined;
  readonly kind: string | undefined;
  readonly text: string | undefined;
  readonly about: string | undefined;
  readonly at: number | undefined;
  readonly mine: boolean;
  readonly own: boolean;
}

export type Change = RecordDelta | JoinedDelta | SaidDelta;

export interface RecordTransition {
  readonly id: string;
  readonly title: string | undefined;
  readonly signal: StatusSignal;
  readonly by: string | undefined;
  readonly kind: string | undefined;
  readonly text: string | undefined;
  readonly at: number | undefined;
  readonly rev: number;
}

export interface SaidNotice {
  readonly said: true;
  readonly by: string | undefined;
  readonly kind: string | undefined;
  readonly text: string | undefined;
  readonly at: number | undefined;
  readonly rev: number;
  readonly about?: string;
}

/** Returned by `Client.since(after)`, sorted by `rev` ascending. */
export type RecordChange = RecordTransition | SaidNotice;

export interface Grouping {
  readonly key: 'signal' | ColumnKey;
  readonly label: string;
}

export type View<R extends SourceRecord = SourceRecord> = ClientView<R>;

export interface ClientView<R extends SourceRecord = SourceRecord> extends ClientState {
  readonly revision: number;
  readonly title: string;
  readonly signals: Readonly<Record<StatusSignal, string>>;
  readonly lenses: readonly LensSummary[];
  readonly ledger: LedgerSegment[];
  readonly rows: readonly ProjectedRecord<R>[];
  readonly groups: readonly RowGroup<R>[];
  readonly groupBy: string;
  readonly grouping: readonly Grouping[];
  readonly columns: readonly Column[];
  readonly participants: readonly Participant[];
  /** Offered workspace `thread` operation (`say`), or null. */
  readonly say: WorkspaceAction | null;
  readonly connect: ConnectInfo | null;
  readonly record: ProjectedRecord<R> | null;
  readonly position: number;
  readonly detached: boolean;
  readonly changes: readonly Change[];
  readonly principal: Principal | null;
  readonly actions: readonly WorkspaceAction[];
  readonly now: number | null;
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

export interface LensSearchEntry {
  readonly type: 'lens';
  readonly id: string;
  readonly label: string;
}
export interface ParticipantSearchEntry {
  readonly type: 'participant';
  readonly id: string;
  readonly label: string;
  readonly signal: StatusSignal | undefined;
}
export interface RecordSearchEntry {
  readonly type: 'record';
  readonly id: string;
  readonly label: string | undefined;
  readonly signal: StatusSignal;
}
export interface RecordActionSearchEntry {
  readonly type: 'action';
  readonly id: string;
  readonly label: string;
  readonly target: string;
  readonly version: number;
}
export interface WorkspaceActionSearchEntry {
  readonly type: 'action';
  readonly id: string;
  readonly label: string;
  readonly target: null;
}
export type ActionSearchEntry = RecordActionSearchEntry | WorkspaceActionSearchEntry;
export interface LocalSearchEntry extends LocalAction {
  readonly type: 'local';
}
export type SearchEntry =
  | LensSearchEntry
  | ParticipantSearchEntry
  | RecordSearchEntry
  | ActionSearchEntry
  | LocalSearchEntry;

// ---------------------------------------------------------------------------
// Composition & linting
// ---------------------------------------------------------------------------

/** Span on a horizontal track in percent (`0..=100`, not `0..=1` fractions). `next` marks a target value. */
export interface EvidenceTrack {
  readonly from: number;
  readonly to: number;
  readonly next?: number;
}
export interface ValueRow {
  readonly label: string;
  readonly value: RowValue;
  readonly strong?: boolean;
  readonly track?: EvidenceTrack;
}
export interface TextRow {
  readonly text: string;
  readonly detail?: string;
}
export interface FieldRow {
  readonly label: string;
  readonly field: Field;
}
export interface LinkedRow {
  readonly record: string;
  readonly label: string;
}
export type EvidenceRow = ValueRow | FieldRow | TextRow | LinkedRow;

export type EvidenceKind<B = any> = (block: B) => readonly EvidenceRow[];
export type EvidenceKinds = Readonly<Record<string, EvidenceKind>>;

export interface ComposedBlock {
  readonly type: BlockType;
  readonly title: string | undefined;
  readonly rows: readonly EvidenceRow[];
}
export type SectionRow = EvidenceRow | ActivityEvent;

export interface ComposedSection {
  readonly type: 'lead' | 'fields' | 'activity' | BlockType;
  readonly title: string | undefined;
  readonly rows: readonly SectionRow[];
}

export interface ComposedRecord {
  readonly header: {
    readonly id: string;
    readonly version: number | undefined;
  };
  readonly identity: {
    readonly signal: StatusSignal | undefined;
    readonly title: string | undefined;
  };
  readonly sections: readonly ComposedSection[];
  /** Offered ownership arbitration operations (`take`, `give`, `release`), omitted from `gate`. */
  readonly owning: Readonly<Partial<Record<OwnsActionKind, RecordAction>>>;
  readonly gate: {
    readonly actions: readonly RecordAction[];
    readonly unavailable: readonly (RecordAction & { readonly unavailable: string })[];
  };
}

export type LintRule =
  | 'field' | 'label' | 'column'
  | 'headline' | 'detail' | 'lead' | 'figure' | 'facts' | 'blocks' | 'since' | 'action' | 'activity' | 'case'
  | 'signal' | 'key' | 'lens' | 'thread' | 'participant' | 'chat';

export interface LintFinding {
  readonly id: string;
  readonly rule: LintRule;
  readonly fix: string;
}

// ---------------------------------------------------------------------------
// Client & transport
// ---------------------------------------------------------------------------

export interface Client<R extends SourceRecord = SourceRecord> {
  read(): ClientView<R>;
  accept(snapshot: Snapshot<R>, own?: boolean): boolean;
  search(query?: string): SearchEntry[];
  record(id: string): ProjectedRecord<R> | null;
  participant(id: string): Participant | null;

  dispatch(action: 'lens', value: string): ClientView<R>;
  dispatch(action: 'search' | 'filter', value?: string | null): ClientView<R>;
  dispatch(action: 'signal', value?: StatusSignal | null): ClientView<R>;
  dispatch(action: 'inspect', value: string): ClientView<R>;
  dispatch(action: 'groups' | 'table' | 'next' | 'previous' | 'close' | 'clear'): ClientView<R>;
  dispatch(action: 'group', value: string): ClientView<R>;

  prepare(id: string, target: null): WorkspacePlan;
  prepare(id: string, target?: string, version?: number): RecordPlan;
  prepare(id: string, target?: string | null, version?: number): InvocationPlan;
  since(after: number): RecordChange[];
}

/** Transport link state reported by live subscriptions. */
export type ConnectionStatus = 'connected' | 'reconnecting' | 'offline';
export type StatusListener = (status: ConnectionStatus) => void;
/** Receives a revision hint, an inline snapshot push, or `undefined` to force a fresh bootstrap. */
export type RevisionListener = (hint?: number | { readonly snapshot: Snapshot }) => void;

export interface Operation {
  readonly id: string;
  readonly label: string;
  readonly about: string;
  readonly on: string | null;
  readonly tone?: 'danger';
  readonly confirm: boolean;
  readonly input: readonly Omit<InputField, 'options'>[];
}

export interface OperationCatalog {
  readonly operations: readonly Operation[];
}

export interface ClientApi<R extends SourceRecord = SourceRecord> {
  snapshot(): Snapshot<R> | PromiseLike<Snapshot<R>>;
  invoke(request: InvokeRequest): Snapshot<R> | PromiseLike<Snapshot<R>>;
  subscribe?(listener: RevisionListener, onStatus?: StatusListener): (() => unknown) | void;
  help?(): OperationCatalog | PromiseLike<OperationCatalog>;
  after?(revision: number): Snapshot<R> | PromiseLike<Snapshot<R>>;
  close?(): void;
}

export interface Connection<R extends SourceRecord = SourceRecord> {
  readonly client: Client<R>;
  refresh(revision?: number): Promise<void>;
  close(): void;
  invoke(action: ActionRef, options?: InvokeOptions): Promise<void>;
}

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------

export declare const views: readonly ViewDef[];
export declare const RESERVED_KEYS: 'afgjkmoqx';
export declare const localActions: readonly LocalAction[];

export declare function projectRecord<R extends SourceRecord>(
  record: R,
  ontology?: Ontology
): ProjectedRecord<R>;

export declare function toEvent(entry: ActivityEntry | ChatEntry): ChatEvent;
export declare function formatAge(from: number | undefined, now: number | null | undefined): string;
export declare function toField(fact: FactEntry): Field;
export declare function fieldsOf(record: SourceRecord): Field[];

export interface TitleCell {
  readonly key: 'title';
  readonly label: 'Title';
  readonly value: string | undefined;
  readonly type?: undefined;
  readonly unit?: undefined;
}

export declare function cell(record: SourceRecord, key: 'title'): TitleCell;
export declare function cell(record: SourceRecord, key: ColumnKey): Field | TitleCell | null;
export declare function groupKey(record: SourceRecord & { signal?: string }, by?: string): string;
export declare function fieldText(field: Field | TitleCell | null | undefined, now?: number | null): string;
export declare function checkInput(action: Pick<RecordAction, 'input'>, input?: InputValues): CheckedInput;

export declare const evidence: {
  readonly comparison: (block: ComparisonBlock) => (TextRow | ValueRow)[];
  readonly meter: (block: MeterBlock) => (TextRow | ValueRow)[];
  readonly change: (block: ChangeBlock) => (TextRow | ValueRow)[];
  readonly trace: (block: TraceBlock) => (TextRow | ValueRow)[];
  readonly links: (block: LinksBlock) => LinkedRow[];
};

export declare function composeBlock(block: Block, kinds?: EvidenceKinds): ComposedBlock;
export declare function composeRecord(record: SourceRecord, kinds?: EvidenceKinds): ComposedRecord;
export declare function lintSnapshot(snapshot: Snapshot): LintFinding[];

export declare function createClient<R extends SourceRecord = SourceRecord>(
  initial: Snapshot<R>
): Client<R>;

export declare function connect<R extends SourceRecord = SourceRecord>(
  api: ClientApi<R>,
  changed: (view: ClientView<R>) => void,
  failed?: (error: unknown) => void,
  onStatus?: StatusListener
): Promise<Connection<R>>;
