import type { StatusSignal } from './tokens.js';
import type { CheckedInput, ConnectionStatus, InputField, StatusListener } from './client.js';

export type ChatItemKind = 'text' | 'thought' | 'step' | 'ask';

/** One thing the agent produced in a turn. Always settled whole, keyed by transcript-unique `id`. */
export interface ChatItem {
  /** Stable identifier, unique across the transcript (e.g. `${turnId}:step-1`). */
  readonly id: string;
  readonly kind: ChatItemKind;
  readonly state: StatusSignal;
  /** Full text so far (never a partial fragment when emitted as a whole item). */
  readonly text: string;
  /** Step name (what ran) or ask heading (the question). */
  readonly label?: string;
  /** Typed inputs for `kind: 'ask'`, reusing Design Grammar's own `InputField` schema. */
  readonly input?: readonly InputField[];
}

/** One user prompt and everything the agent runtime did in response. */
export interface ChatTurn {
  /** Client-minted idempotent turn id; resending the same id is a no-op on the runtime. */
  readonly id: string;
  readonly by: string;
  /** Optional target agent/participant id when a workspace has multiple agents. */
  readonly to?: string;
  readonly text: string;
  /** Optional record id that was open when the turn was sent (id only, never domain payload). */
  readonly about?: string;
  readonly at?: number;
  readonly state: StatusSignal;
  /** Short reason when `state` is `error` or `idle` (interrupted/cancelled). */
  readonly note?: string;
  readonly items: readonly ChatItem[];
}

/** Immutable transcript projection at one monotonic `seq`. */
export interface ChatSnapshot {
  readonly seq: number;
  readonly epoch?: string | number;
  readonly turns: readonly ChatTurn[];
}

export type ChatEvent =
  | { readonly seq: number; readonly turn: Omit<ChatTurn, 'items'> & { readonly items?: readonly ChatItem[] } }
  | { readonly seq: number; readonly on: string; readonly item: ChatItem }
  | {
      readonly seq: number;
      readonly on: string;
      readonly item: string;
      /** UTF-16 code-unit offset (`item.text.length`) where `chunk` appends. */
      readonly offset: number;
      readonly chunk: string;
    }
  | { readonly snapshot: ChatSnapshot };

export interface ChatSendRequest {
  readonly id: string;
  readonly to?: string;
  readonly text: string;
  readonly about?: string;
}

/**
 * Client-side adapter to any agent runtime / harness / sidecar.
 * Completely independent of `ClientApi` (`Snapshot`): the harness owns the
 * transcript, calls the domain API through MCP/API, and never stores chat in
 * the domain kernel.
 *
 * Capabilities are expressed by omission: omit `stop` for no stop button;
 * omit `answer` to render `ask` items read-only.
 */
export interface ChatApi {
  snapshot(): ChatSnapshot | PromiseLike<ChatSnapshot>;
  subscribe?(
    after: number,
    listener: (event: ChatEvent) => void,
    onStatus?: StatusListener
  ): (() => unknown) | void;
  send(turn: ChatSendRequest): void | PromiseLike<void>;
  stop?(turnId: string): void | PromiseLike<void>;
  answer?(itemId: string, input: CheckedInput): void | PromiseLike<void>;
  close?(): void;
}

export interface ChatView {
  readonly seq: number;
  readonly epoch: string | number | null;
  readonly turns: readonly ChatTurn[];
  /** Derived from the latest turn's state (`idle` when empty). */
  readonly state: StatusSignal;
  /**
   * Turns for a given target:
   * - `to === undefined`: all turns
   * - `to === null || to === ''`: untargeted solo turns (`t.to == null`)
   * - non-empty string: turns addressed to that exact target (`t.to === to`)
   */
  turnsFor(to?: string | null): readonly ChatTurn[];
  active(to?: string | null): ChatTurn | null;
}

export interface ChatClient {
  read(): ChatView;
  apply(event: ChatEvent): { readonly applied: boolean; readonly gap?: boolean; readonly needsResync?: boolean; readonly unresolved?: boolean };
}

export interface ChatConnection {
  readonly chat: ChatClient;
  readonly canStop: boolean;
  readonly canAnswer: boolean;
  send(input: { readonly to?: string; readonly text: string; readonly about?: string }): Promise<string>;
  stop(turnId: string): Promise<void>;
  answer(itemId: string, input: CheckedInput): Promise<void>;
  refresh(): Promise<void>;
  close(): void;
}

export function createChat(initial: ChatSnapshot): ChatClient;

export function connectChat(
  api: ChatApi,
  changed: (view: ChatView) => void,
  failed?: (error: Error) => void,
  onStatus?: StatusListener
): Promise<ChatConnection>;

export type { ConnectionStatus, StatusListener };
