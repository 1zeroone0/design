import type { ClientView } from './client';
import type { LedgerSegment } from './grammar';

export type TerminalMode = 'ansi' | 'mono' | 'plain';
export interface FrameOptions {
  width?: number;
  height?: number;
  mode?: TerminalMode;
  detail?: boolean;
  footer?: string;
  offset?: number;
  help?: boolean;
  choices?: readonly string[];
  cursor?: number;
}

export function clean(value: unknown): string;
export function cells(text: string): number;
export function clip(value: unknown, width: number): string;
export function ledgerBar(ledger: readonly LedgerSegment[], width: number, mode?: TerminalMode): string;
export function renderFrame(view: ClientView, options?: FrameOptions): string;
