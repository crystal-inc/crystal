import { WorkspaceTesting } from '@repo/workspace/testing';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';

/**
 * A booted editor for one test: a fresh in-memory `WorkspaceDoc`, registered as
 * the CURRENT one, with the scene-store shim attached to its first page.
 *
 * That wiring is what the surface operations need — they resolve the document
 * through `getCurrentDoc` and write through the store — and every test of one
 * of them was writing the same four lines out again. The `prefix` only names
 * the IndexedDB scope; a random suffix keeps concurrent tests isolated.
 *
 * At the test root, beside `_instanceScene` — which builds on it — rather than
 * inside the component-node operations folder it started in. Shared support
 * reaching down into one feature's folder points the wrong way.
 *
 * `cleanup` MUST run in `afterEach`: a leaked current-doc registration poisons
 * the next test in the file.
 */
export async function openEditorDoc(prefix: string) {
  const doc = await WorkspaceTesting.open({
    workspaceId: `${prefix}-${Math.random().toString(36).slice(2)}`,
  });
  setCurrentDoc(doc);
  const graph = doc.getPages()[0]!.sceneGraph;
  const detach = attachSceneGraph(graph);

  return {
    doc,
    graph,
    cleanup: () => {
      detach();
      setCurrentDoc(null);
    },
  };
}
