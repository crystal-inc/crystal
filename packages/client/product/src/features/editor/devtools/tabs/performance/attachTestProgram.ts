/**
 * DEV-ONLY: give the selected layers a live program fill, for measuring
 * programs in the real editor (Performance tab). Reuses the perf bench's
 * time-reading definition so the editor and the headless harness measure the
 * same shader.
 */
import type { Fill } from '@repo/paint';
import { planEditIntents, type EditIntent } from '@repo/engine/operations';
import { hasComponent } from '@repo/engine/nodes';
import { nodeSceneTarget, type SceneGraphLike } from '@repo/engine/scene';
import { applyEditIntents, type WorkspaceDoc } from '@repo/workspace';
import { TIME_FILL_PROGRAM } from '@/features/editor/bench/buildProgramBenchScene';
import { findScenePage } from '@/features/editor/core/engine/scenePage';
import { submitWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { sceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection';
import { focusedCanvasSession } from '../focusedCanvasSession';

export const ATTACH_TEST_PROGRAM_LABEL = 'Attach test program';

export type AttachTestProgramResult =
  | { readonly ok: true; readonly attached: number }
  | { readonly ok: false; readonly message: string };

const PROGRAM_FILL: Fill = {
  paint: { type: 'program', programId: TIME_FILL_PROGRAM.id, inputs: {} },
  opacity: 1,
  visible: true,
};

/**
 * Upsert {@link TIME_FILL_PROGRAM} into `doc.programs` and replace the fills
 * of every layer in `nodeIds` whose fills the engine lets this edit set, in ONE
 * workspace action (one undo step). Text layers and layers the engine refuses
 * — a slice, an instance layer, a locked node — are skipped; nothing is
 * written when none is left.
 */
export async function attachTestProgram(input: {
  readonly doc: WorkspaceDoc;
  readonly graph: SceneGraphLike;
  readonly nodeIds: readonly string[];
}): Promise<AttachTestProgramResult> {
  const { doc, graph } = input;
  const page = findScenePage(doc, graph);
  if (!page) return { ok: false, message: 'The canvas has no page.' };
  const context = { pageId: page.id, graph, components: doc.componentIndex };
  const intents: EditIntent[] = [];
  for (const id of input.nodeIds) {
    // A text layer's paint lives in its marks; a node-level fills replace is
    // not what its fill UI writes, so it is skipped like a refused layer.
    const node = graph.getNode(id);
    if (!node || hasComponent(node, 'text')) continue;
    const intent: EditIntent = {
      kind: 'replace-collection',
      target: nodeSceneTarget(id),
      collection: 'fills',
      items: [PROGRAM_FILL],
    };
    if (planEditIntents(context, [intent]).ok) intents.push(intent);
  }
  if (intents.length === 0)
    return { ok: false, message: 'Select a layer that can take a fill.' };
  await submitWorkspaceAction(doc, ATTACH_TEST_PROGRAM_LABEL, (mutation) => {
    doc.programs.upsert(TIME_FILL_PROGRAM);
    applyEditIntents(doc, mutation, { pageId: page.id, intents });
  });
  return { ok: true, attached: intents.length };
}

/** {@link attachTestProgram} on the focused canvas's selection. */
export function attachTestProgramToSelection(): Promise<AttachTestProgramResult> {
  const session = focusedCanvasSession();
  const graph = session?.binding.state.scene.getState().graph;
  if (!session || !graph)
    return Promise.resolve({ ok: false, message: 'No canvas is open.' });
  return attachTestProgram({
    doc: session.document,
    graph,
    nodeIds: [
      ...sceneSelectionNodeIds(
        session.binding.state.selection.getState().selection,
      ),
    ],
  });
}
