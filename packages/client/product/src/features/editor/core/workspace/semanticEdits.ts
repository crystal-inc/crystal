import {
  EditIntentRejectedError,
  planEditIntents,
  type EditIntent,
} from '@repo/engine/operations';
import type { SceneGraphLike } from '@repo/engine/scene';
import { applyEditIntents } from '@repo/workspace';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { findScenePage } from '@/features/editor/core/engine/scenePage';
import { captureCanvasTextCreationProperties } from '@/features/editor/core/text-creation-properties/captureCurrentTextCreationProperties';
import { runWorkspaceAction } from './workspaceActions';

/** Commit exact editor intents against the workspace page owning `graph`. */
export async function commitEditIntents(
  label: string,
  intents: readonly EditIntent[],
  graph: SceneGraphLike = requireGraph(),
): Promise<void> {
  if (intents.length === 0) return;
  const doc = getCurrentDoc();
  if (!doc) throw new Error('Cannot edit without an active workspace document');
  const page = findScenePage(doc, graph);
  if (!page) {
    throw new Error(
      'Edit target scene does not belong to the current workspace document',
    );
  }

  const planned = planEditIntents(
    {
      pageId: page.id,
      graph,
      components: doc.componentIndex,
    },
    intents,
  );
  if (!planned.ok) {
    throw new EditIntentRejectedError(planned.intent, planned.decision);
  }
  if (planned.plans.length === 0) return;

  await runWorkspaceAction(doc, label, (mutation) =>
    applyEditIntents(doc, mutation, { pageId: page.id, intents }),
  );
  captureCanvasTextCreationProperties(intents.map((intent) => intent.target));
}
