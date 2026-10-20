import type {
  InsertCollectionItemInput,
  UpdateCollectionItemInput,
  RemoveCollectionItemInput,
  OperationResult,
} from '@repo/workspace/operations';
import type { CollectionItem } from '@repo/engine/scene';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import {
  executeOperationAction,
  type WorkspaceOperationContext,
} from '@/features/editor/core/workspace/workspaceOperationContext';

/**
 * Internal logic for insertCollectionItem — pure work, no atomic boundary.
 * Use `insertCollectionItem` (without underscore) from external callers.
 */
async function _insertCollectionItem(
  input: InsertCollectionItemInput,
): Promise<OperationResult> {
  try {
    const graph = requireGraph();
    // Surface ops return OperationResult rather than throw, so validate-then-mutate
    // keeps the "no node → no mutation" guarantee without relying on rollback.
    if (!graph.getNode(input.nodeId)) {
      return {
        ok: false,
        error: {
          code: 'insert-collection-item-failed',
          message: `Node ${input.nodeId} not found`,
        },
      };
    }
    // The surface payload is intentionally untyped. The collection key selects
    // the concrete Engine item type at this validated domain boundary.
    const item = input.item as unknown as CollectionItem<
      typeof input.collection
    >;
    graph.insertCollectionItem(
      input.nodeId,
      input.collection,
      item,
      input.index,
    );
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error: {
        code: 'insert-collection-item-failed',
        message: e instanceof Error ? e.message : String(e),
      },
    };
  }
}

/**
 * Internal logic for updateCollectionItem — pure work, no atomic boundary.
 * Use `updateCollectionItem` (without underscore) from external callers.
 */
async function _updateCollectionItem(
  input: UpdateCollectionItemInput,
): Promise<OperationResult> {
  try {
    const graph = requireGraph();
    if (!graph.getNode(input.nodeId)) {
      return {
        ok: false,
        error: {
          code: 'update-collection-item-failed',
          message: `Node ${input.nodeId} not found`,
        },
      };
    }
    graph.updateCollectionItem(
      input.nodeId,
      input.collection,
      input.itemId,
      input.patch,
    );
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error: {
        code: 'update-collection-item-failed',
        message: e instanceof Error ? e.message : String(e),
      },
    };
  }
}

/**
 * Internal logic for removeCollectionItem — pure work, no atomic boundary.
 * Use `removeCollectionItem` (without underscore) from external callers.
 */
async function _removeCollectionItem(
  input: RemoveCollectionItemInput,
): Promise<OperationResult> {
  try {
    const graph = requireGraph();
    if (!graph.getNode(input.nodeId)) {
      return {
        ok: false,
        error: {
          code: 'remove-collection-item-failed',
          message: `Node ${input.nodeId} not found`,
        },
      };
    }
    graph.removeCollectionItem(input.nodeId, input.collection, input.itemId);
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error: {
        code: 'remove-collection-item-failed',
        message: e instanceof Error ? e.message : String(e),
      },
    };
  }
}

/**
 * Canonical insertCollectionItem — appends (or inserts at `index`) a fill /
 * stroke / effect onto a node's collection component. Returns failure when the
 * node id does not exist.
 */
export async function insertCollectionItem(
  input: InsertCollectionItemInput,
  context?: WorkspaceOperationContext,
): Promise<OperationResult> {
  const doc = getCurrentDoc();
  if (!doc) {
    return {
      ok: false,
      error: { code: 'no-doc', message: 'No active workspace document' },
    };
  }
  return executeOperationAction(
    doc,
    `Add ${input.collection} item`,
    () => _insertCollectionItem(input),
    context,
  );
}

/**
 * Canonical updateCollectionItem — merges a partial onto the collection item
 * whose `referenceId` is `itemId` (fill / stroke / effect). Returns failure
 * when the node id does not exist; an unknown item id is a no-op (still `ok`).
 */
export async function updateCollectionItem(
  input: UpdateCollectionItemInput,
  context?: WorkspaceOperationContext,
): Promise<OperationResult> {
  const doc = getCurrentDoc();
  if (!doc) {
    return {
      ok: false,
      error: { code: 'no-doc', message: 'No active workspace document' },
    };
  }
  return executeOperationAction(
    doc,
    `Update ${input.collection} item`,
    () => _updateCollectionItem(input),
    context,
  );
}

/**
 * Canonical removeCollectionItem — removes the collection item whose
 * `referenceId` is `itemId` (fill / stroke / effect). Returns failure when the
 * node id does not exist; an unknown item id is a no-op (still `ok`).
 */
export async function removeCollectionItem(
  input: RemoveCollectionItemInput,
  context?: WorkspaceOperationContext,
): Promise<OperationResult> {
  const doc = getCurrentDoc();
  if (!doc) {
    return {
      ok: false,
      error: { code: 'no-doc', message: 'No active workspace document' },
    };
  }
  return executeOperationAction(
    doc,
    `Remove ${input.collection} item`,
    () => _removeCollectionItem(input),
    context,
  );
}
