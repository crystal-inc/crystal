import type { WorkspaceSceneContext } from '../../workspace/workspaceSceneContext';
import type {
  OperationResult,
  SetInstancePropertyInput,
} from '@repo/workspace/operations';
import { resolveSetInstancePropertyIntent } from '@repo/workspace';
import { hasComponent } from '@repo/engine/nodes';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { findScenePage } from '@/features/editor/core/engine/scenePage';
import { commitEditIntents } from '@/features/editor/core/workspace/semanticEdits';

export async function setInstanceProperty(
  input: SetInstancePropertyInput,
  context?: WorkspaceSceneContext,
): Promise<OperationResult> {
  const doc = context?.doc ?? getCurrentDoc();
  if (!doc) {
    return {
      ok: false,
      error: { code: 'no-doc', message: 'No active workspace document' },
    };
  }
  try {
    const graph = context?.graph ?? requireGraph();
    const instance = graph.getNode(input.instanceId);
    if (!instance || !hasComponent(instance, 'instance')) {
      return {
        ok: false,
        error: { code: 'not-instance', message: 'node is not an instance' },
      };
    }
    const page = findScenePage(doc, graph);
    if (!page) throw new Error('Active scene does not belong to this document');
    const intent = resolveSetInstancePropertyIntent(
      graph,
      doc.componentRegistry,
      page.id,
      input,
    );
    await commitEditIntents(
      'Set component property',
      [intent],
      graph,
      doc,
      context?.captureSelection,
      false,
      context,
    );
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error: {
        code: 'set-instance-property-failed',
        message: error instanceof Error ? error.message : String(error),
        cause: error,
      },
    };
  }
}
