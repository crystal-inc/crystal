import { afterEach, describe, expect, it, vi } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { RealtimeAuthor } from '@repo/api-contracts';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
import { revealAgentFirstContent } from '@/features/editor/core/workspace/revealAgentFirstContent';
import { observeWorkspaceCanonicalApply } from '@/features/editor/core/workspace/workspaceCanonicalActivity';

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const AGENT: RealtimeAuthor = {
  kind: 'agent',
  runId: 'turn',
  onBehalfOf: 'user',
};

async function openCanvas() {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  const page = doc.getPages()[0]!;
  const owned = createPageCanvasSession(
    doc,
    page,
    {
      viewId: 'detail',
      paneId: 'side',
      resource: { kind: 'canvas', key: doc.id },
    },
    () => true,
  );
  cleanups.push(
    () => doc.destroy(),
    () => owned.close(),
  );
  const ports = owned.session.binding.state;
  ports.page.getState().setActivePageId(page.id);
  ports.viewportSize.getState().setSize(1000, 800);
  const visible = { x: 0, y: 0, width: 1000, height: 800 };
  ports.viewportSize.getState().setVisible(visible, visible);
  const animateTo = vi
    .spyOn(ports.viewport.getState(), 'animateTo')
    .mockImplementation(() => {});
  cleanups.push(revealAgentFirstContent(doc, ports));
  let generation = 0;
  /** One canonical commit adding a frame to the page. */
  const write = (author: RealtimeAuthor | undefined = AGENT) =>
    observeWorkspaceCanonicalApply(
      doc,
      {
        generation: generation++,
        serverSequence: generation,
        stateHash: 'sha256:' + '0'.repeat(64),
        ...(author ? { author } : {}),
      },
      () =>
        doc.ydoc.transact(() =>
          page.sceneGraph.addNode(
            createNode('frame', {
              transform: { x: 0, y: 0, width: 200, height: 100 },
            }),
          ),
        ),
    );
  return { write, animateTo };
}

describe('revealAgentFirstContent', () => {
  it("frames the agent's first content on an empty page, and only that once", async () => {
    const { write, animateTo } = await openCanvas();
    write();
    expect(animateTo).toHaveBeenCalledTimes(1);
    write();
    expect(animateTo).toHaveBeenCalledTimes(1);
  });

  it('leaves the camera alone when the page already held something, or the writer was not the agent', async () => {
    const { write, animateTo } = await openCanvas();
    write({ kind: 'user' });
    write();
    expect(animateTo).not.toHaveBeenCalled();
  });
});
