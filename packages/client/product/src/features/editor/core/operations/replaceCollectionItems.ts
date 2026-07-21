import type { OperationResult, ReplaceCollectionItemsInput } from '@repo/workspace/operations'
import { requireGraph } from '@/features/editor/core/stores/scene'
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc'
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions'

function _replaceCollectionItems(input: ReplaceCollectionItemsInput): OperationResult {
  try {
    const graph = requireGraph()
    if (!graph.getNode(input.nodeId)) {
      return {
        ok: false,
        error: { code: 'replace-collection-items-failed', message: `Node ${input.nodeId} not found` },
      }
    }
    if (input.collection === 'fills') graph.replaceCollectionItems(input.nodeId, 'fills', input.items)
    else if (input.collection === 'strokes') graph.replaceCollectionItems(input.nodeId, 'strokes', input.items)
    else graph.replaceCollectionItems(input.nodeId, 'effects', input.items)
    return { ok: true }
  } catch (error) {
    return {
      ok: false,
      error: {
        code: 'replace-collection-items-failed',
        message: error instanceof Error ? error.message : String(error),
      },
    }
  }
}

export async function replaceCollectionItems(input: ReplaceCollectionItemsInput): Promise<OperationResult> {
  const doc = getCurrentDoc()
  if (!doc) return { ok: false, error: { code: 'no-doc', message: 'No active workspace document' } }
  return runWorkspaceAction(doc, `Replace ${input.collection}`, () => _replaceCollectionItems(input))
}
