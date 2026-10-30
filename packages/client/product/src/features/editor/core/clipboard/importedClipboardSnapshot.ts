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
  const roots = page.nodes.filter((node) => node.parentId === null);
  const primaryRoots = roots.filter((node) => page.rootIds.includes(node.id));
  const definitions = roots.filter((node) => !page.rootIds.includes(node.id));
  const primary = primaryRoots[0];
  const items: InternalClipboardItem[] = [...primaryRoots, ...definitions].map(
    (root) => ({
      kind: 'subtree',
      destinationParentId: null,
      rootId: root.id,
      nodes: subtreeOf(page.nodes, root.id),
      ...(primary && !page.rootIds.includes(root.id)
        ? { companionOfRootId: primary.id }
        : {}),
    }),
  );
  const transfer = createForeignClipboardSnapshot(items, {
    images: [...ir.assets].map(([id, bytes]) => ({ id, bytes })),
    fonts: ir.fonts ?? [],
  });
  return { items, transfer };
}

/**
 * Start a Copy: empty the system clipboard so an older external copy cannot
 * shadow the canvas clipboard on the next ⌘V. MUST be called synchronously
 * inside the user's click handler, before awaiting the capture: the platform
 * (WebKit included) checks user activation when the write is requested, not
 * when it settles. Rejects when the platform refuses the write or has no
 * clipboard API.
 */
export function beginClipboardCopy(): Promise<void> {
  const clipboard = navigator.clipboard as Clipboard | undefined;
  if (!clipboard)
    return Promise.reject(new Error('The system clipboard is unavailable'));
  // A synchronous throw would abort the click handler before the capture
  // starts; every refusal is a rejection the caller handles in one place.
  try {
    return clipboard.writeText('');
  } catch (error) {
    return Promise.reject(error);
  }
}

/**
 * Publish a capture on the canvas clipboard; the next ⌘V takes the ordinary
 * paste path. Call after {@link beginClipboardCopy} was started in the same
 * gesture. The caller transfers ownership of `ir`: its nodes are stored by
 * reference, so it must not be mutated afterwards.
 */
export function copyCapturedLayers(ir: SourceImportIR): void {
  const { items, transfer } = createImportedClipboardSnapshot(ir);
  publishInternalClipboard(items, transfer);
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
