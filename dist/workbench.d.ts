import type { Client, ClientApi, ClientAction, ClientView, EvidenceKinds, OwnsActionKind, SourceRecord } from './client.js';
import type { ChatApi } from './chat.js';
import type { StatusSignal } from './tokens.js';

/** Resolved live CSS custom properties for the active phase and density (for SVG/Canvas stages). */
export interface ResolvedTokens {
  readonly phase: string;
  readonly density: Density;
  readonly canvas: string;
  readonly surface: string;
  readonly surfaceSubtle: string;
  readonly surfaceRaised: string;
  readonly wellBg: string;
  readonly content: string;
  readonly contentSec: string;
  readonly meta: string;
  readonly strokeSubtle: string;
  readonly stroke: string;
  readonly strokeControl: string;
  readonly accent: string;
  readonly accentInk: string;
  readonly mineral: string;
  readonly danger: string;
  readonly dangerSolid: string;
  readonly dangerOnSolid: string;
  readonly warning: string;
  readonly success: string;
  readonly info: string;
  readonly fontDisplay: string;
  readonly fontUi: string;
  readonly fontMono: string;
}

/** Escaping, grammar fragments, and live token lookup for a custom stage. */
export interface RenderHelpers {
  esc(value: unknown): string;
  mini(state: StatusSignal): string;
  readonly stem: string;
  button(cmd: string, value: unknown, label: string, cls?: string, attrs?: string): string;
  say(value: unknown): string;
  age(from: number | undefined): string;
  /** Resolve the active phase's live CSS tokens for SVG/Canvas/WebGL rendering. */
  tokens(): ResolvedTokens;
}

/** Stateful custom stage mounted once per lens entry, preserving DOM/Canvas state across updates. */
export interface StatefulStage<R extends SourceRecord = SourceRecord> {
  mount(el: HTMLElement, view: ClientView<R>, helpers: RenderHelpers): void;
  update?(el: HTMLElement, view: ClientView<R>, helpers: RenderHelpers): void;
  destroy?(el: HTMLElement): void;
}

/** Renders a lens's collection inside `.dg-stage` instead of groups/table. */
export type StageRenderer<R extends SourceRecord = SourceRecord> =
  | ((view: ClientView<R>, helpers: RenderHelpers) => string)
  | StatefulStage<R>;

/** A rail icon: a built-in name or 24×24 SVG path data. Anything else falls back to `lens`. */
export type LensIcon = 'history' | 'upload' | 'lens' | (string & {});

export interface WorkbenchOptions<R extends SourceRecord = SourceRecord> {
  /** Display name and accessible label, including on the icon rail. Defaults to "Workspace". */
  name?: string;
  /** 24×24 SVG mark: a filled path (even-odd), or a stroked path / built-in icon as a string. Omit for stacked layers. */
  logo?: { readonly path: string } | LensIcon;
  storagePrefix?: string;
  lensIcons?: Readonly<Record<string, LensIcon>>;
  /** Disable unmodified character shortcuts. Cmd/Ctrl-K and Escape remain. */
  shortcuts?: boolean;
  /** Evidence kinds by block type: `(block) => rows`. Shared with `createTerminal`. */
  blocks?: EvidenceKinds;
  /** Custom collection renderers by lens id. The layout switch is hidden on that lens. */
  stages?: Readonly<Record<string, StageRenderer<R>>>;
  /** Optional decoupled agent/copilot chat runtime (`ChatApi`). Omit for zero chat UI. */
  chat?: ChatApi;
}

export type Density = 'comfortable' | 'compact';

/** Every `data-cmd` the workbench routes. */
export type WorkbenchCommand =
  | ClientAction
  | 'phase' | 'density' | 'rail' | 'roster' | 'account' | 'expand' | 'fold'
  | 'columns' | 'col-toggle' | 'col-move' | 'col-reset' | 'export-csv'
  | 'link' | 'palette' | 'results' | 'pick' | 'more' | 'invoke' | 'menu'
  | 'choose' | 'confirm' | 'cancel'
  | 'chat' | 'close-chat' | 'earlier' | 'later' | 'joining' | 'owner' | 'own' | 'say' | 'stop' | 'ask-choose' | 'answer' | 'copy';

export interface Workbench<R extends SourceRecord> {
  client: Client<R>;
  dispatch(command: 'chat', value: string, data?: { readonly open?: boolean | string }): void;
  dispatch(command: 'own', value: OwnsActionKind, data?: { readonly to?: string }): void | Promise<void>;
  dispatch(command: 'phase', value?: string | null): void;
  dispatch(command: 'density', value?: Density | null): void;
  dispatch(command: 'rail' | 'columns' | 'col-reset' | 'export-csv' | 'close-chat' | 'roster' | 'account' | 'menu' | 'owner' | 'joining' | 'expand' | 'palette' | 'cancel' | 'earlier' | 'later'): void;
  dispatch(command: 'col-toggle', value: string): void;
  dispatch(command: 'col-move', value: string, data: { readonly dir: '-1' | '1' }): void;
  dispatch(command: 'invoke', value: string, data?: { readonly target?: string; readonly version?: string }): void | Promise<void>;
  dispatch(command: Exclude<WorkbenchCommand, 'density' | 'chat' | 'own' | 'col-toggle' | 'col-move'>, value?: string | null,
    data?: Readonly<Record<string, string | undefined>>): void | Promise<void>;
  refresh(revision?: number): Promise<void>;
  destroy(): void;
}

/**
 * Mount the workbench over a `ClientApi`.
 *
 * - Rail: `Inbox`, separator, application lenses, sidebar collapse toggle
 *   (auto-collapses when the peer chat pane opens), and account/settings sheet.
 * - Control strip: roster popover (`[data-cmd=roster]`, other connected
 *   participants + `snapshot.connect` copy rows) or solo copilot toggle when
 *   `{ chat }` is mounted alone, then workspace actions (excluding `presence`),
 *   then live transition/chat notices.
 * - Toolbar: `Groups ⌄ | Table` and `Columns` (toggle/reorder/reset/Export CSV;
 *   horizontal scroll with sticky `ID` when custom columns exceed pane width)
 *   on the left; keyboard-first filter (`/`), on the right.
 * - Record explorer & peer chat pane: `.dg-inspector` always renders the full
 *   composable record (edge-to-edge bar, head, actions, `Lead`, `Details`,
 *   evidence blocks, `Activity`). Optional `{ chat }` (`ChatApi`) mounts as a
 *   peer `.dg-chat-pane` beside the record so chat never replaces record data.
 */
export function mountWorkbench<R extends SourceRecord>(
  root: HTMLElement,
  api: ClientApi<R>,
  options?: WorkbenchOptions<R>
): Promise<Workbench<R>>;
