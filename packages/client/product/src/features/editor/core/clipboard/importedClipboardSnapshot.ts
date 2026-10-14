import type { SourceImportIR } from '@repo/engine/import';
import {
  publishInternalClipboard,
  type InternalClipboardItem,
} from '@repo/renderer';
import { createForeignClipboardSnapshot } from './createWorkspaceClipboardTransfer';

type SourceNodes = SourceImportIR['pages'][number]['nodes'];

/**
 * The canvas clipboard content for an imported design (a browser capture): one
 * subtree per page root, plus a transfer that is foreign to every workspace and
 * carries every asset and font the IR owns.
 */
export function createImportedClipboardSnapshot(ir: SourceImportIR): {
  readonly items: readonly InternalClipboardItem[];
  readonly transfer: unknown;
} {
  const page = ir.pages[0];
  if (!page || ir.pages.length !== 1)
    throw new Error('A copied capture has exactly one page');
  const items: InternalClipboardItem[] = page.nodes
    .filter((node) => node.parentId === null)
    .map((root) => ({
      kind: 'subtree',
      destinationParentId: null,
      rootId: root.id,
      nodes: subtreeOf(page.nodes, root.id),
    }));
  const transfer = createForeignClipboardSnapshot(items, {
    images: [...ir.assets].map(([id, bytes]) => ({ id, bytes })),
    fonts: ir.fonts ?? [],
  });
  return { items, transfer };
}

/**
 * Copy = publish on the canvas clipboard, then empty the system clipboard so an
 * older external copy cannot shadow it: the next ⌘V takes the ordinary paste path.
 * The canvas clipboard is published synchronously; the promise settles with the
 * system clipboard write, and rejects when the platform refuses it.
 */
export async function copyCapturedLayers(ir: SourceImportIR): Promise<void> {
  const { items, transfer } = createImportedClipboardSnapshot(ir);
  publishInternalClipboard(items, transfer);
  await navigator.clipboard?.writeText('');
}

/** The root and its descendants, in the IR's parents-first order. */
function subtreeOf(nodes: SourceNodes, rootId: string): SourceNodes {
  const ids = new Set([rootId]);
  return nodes.filter((node) => {
    if (node.id === rootId) return true;
    if (node.parentId !== null && ids.has(node.parentId)) {
      ids.add(node.id);
      return true;
    }
    return false;
  });
}
