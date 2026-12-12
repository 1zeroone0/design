import type { Client, ClientApi, ClientAction, SourceRecord } from './client';
export interface WorkbenchOptions {
  name?: string;
  storagePrefix?: string;
  lensIcons?: Readonly<Record<string,'history'|'upload'|'lens'>>;
  /** Disable unmodified character shortcuts. Cmd/Ctrl-K and Escape remain. */
  shortcuts?: boolean;
}
export interface Workbench<R extends SourceRecord> {
  client: Client<R>;
  dispatch(command: ClientAction | 'phase' | 'density' | 'expand' | 'fold' | 'link' | 'palette' | 'invoke',
    value?: string | null): void | Promise<void>;
  refresh(revision?: number): Promise<void>;
  destroy(): void;
}
export function mountWorkbench<R extends SourceRecord>(root: HTMLElement, api: ClientApi<R>,
  options?: WorkbenchOptions): Promise<Workbench<R>>;
