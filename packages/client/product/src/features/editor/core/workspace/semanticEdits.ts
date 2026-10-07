import {
  EditIntentRejectedError,
  planEditIntents,
  type EditIntent,
} from '@repo/engine/operations';
import type { SceneGraphLike } from '@repo/engine/scene';
import { applyEditIntents, type WorkspaceDoc } from '@repo/workspace';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { findScenePage } from '@/features/editor/core/engine/scenePage';
import { captureCreationProperties } from '@/features/editor/core/creation-property-memory/captureCurrentCreationProperties';
import { createCreationPropertyCaptureContext } from '@/features/editor/core/creation-property-memory/currentCreationPropertyContext';
import { runWorkspaceAction } from './workspaceActions';

/** Commit exact editor intents against the workspace page owning `graph`. */
export async function commitEditIntents(
  label: string,
  intents: readonly EditIntent[],
  graph: SceneGraphLike = requireGraph(),
  document?: WorkspaceDoc,
): Promise<void> {
  if (intents.length === 0) return;
  const doc = document ?? getCurrentDoc();
  if (!doc) throw new Error('Cannot edit without an active workspace document');
  const page = findScenePage(doc, graph);
  if (!page) {
    throw new Error(
      'Edit target scene does not belong to the current workspace document',
    );
  }
  const captureContext = createCreationPropertyCaptureContext(doc, page, graph);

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
  captureCreationProperties(
    intents.map((intent) => intent.target),
    captureContext,
  );
}
