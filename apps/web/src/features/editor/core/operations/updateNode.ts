import type { OperationResult, UpdateNodeInput } from '@repo/workspace/operations'
import { requireGraph } from '@/features/editor/core/stores/scene'
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc'
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions'

function _updateNode(input: UpdateNodeInput): OperationResult {
  try {
    const graph = requireGraph()
    if (!graph.getNode(input.nodeId)) {
      return { ok: false, error: { code: 'update-node-failed', message: `Node ${input.nodeId} not found` } }
    }
    graph.updateNode(input.nodeId, input.patch)
    return { ok: true }
  } catch (error) {
    return {
      ok: false,
      error: { code: 'update-node-failed', message: error instanceof Error ? error.message : String(error) },
    }
  }
}

export async function updateNode(input: UpdateNodeInput): Promise<OperationResult> {
  const doc = getCurrentDoc()
  if (!doc) return { ok: false, error: { code: 'no-doc', message: 'No active workspace document' } }
  return runWorkspaceAction(doc, 'Update node', () => _updateNode(input))
}
