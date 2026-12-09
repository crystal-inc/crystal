import type { Tx } from './recorder';
import type { NodeId } from '../../ir/operation';
import type {
  EllipseConfig,
  FrameConfig,
  LineConfig,
  RectConfig,
  TextConfig,
} from './create/config';

/**
 * Top-level one-shot creators. Each wraps a SINGLE `edit()` so a plain create
 * doesn't need the full closure form — `edit()` stays the entry point for
 * multi-step actions. Wrapping one edit preserves undo grouping + the
 * sync-transactional contract (nothing bypasses the recorder).
 */
export interface Shortcuts {
  createRectangle(cfg?: RectConfig): Promise<NodeId>;
  createEllipse(cfg?: EllipseConfig): Promise<NodeId>;
  createFrame(cfg?: FrameConfig): Promise<NodeId>;
  createText(cfg?: TextConfig): Promise<NodeId>;
  createLine(cfg?: LineConfig): Promise<NodeId>;
}

/** The single-closure `edit()` entry point each shortcut composes over. */
export type ShortcutEditFn = (
  label: string,
  fn: (tx: Tx) => NodeId,
) => Promise<NodeId>;

/**
 * Build the five shortcut methods over an `edit` function. Each is exactly
 * `edit('Create <kind>', (tx) => tx.create<Kind>(cfg).ref)` — one labeled edit
 * returning the created node's id.
 */
export function createShortcuts(edit: ShortcutEditFn): Shortcuts {
  return {
    createRectangle: (cfg) =>
      edit('Create rectangle', (tx) => tx.createRectangle(cfg).ref),
    createEllipse: (cfg) =>
      edit('Create ellipse', (tx) => tx.createEllipse(cfg).ref),
    createFrame: (cfg) => edit('Create frame', (tx) => tx.createFrame(cfg).ref),
    createText: (cfg) => edit('Create text', (tx) => tx.createText(cfg).ref),
    createLine: (cfg) => edit('Create line', (tx) => tx.createLine(cfg).ref),
  };
}
