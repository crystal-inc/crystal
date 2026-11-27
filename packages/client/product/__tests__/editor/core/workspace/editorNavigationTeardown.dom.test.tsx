import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useMountEffect } from '@repo/shared/react';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { SelectionHandler } from '@repo/renderer';
import { WorldTransformCache } from '@repo/engine/geometry';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';
import { useBootstrapWorkspace } from '@/features/editor/core/workspace/useBootstrapWorkspace';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { interactionContext } from '../engine/_stateProviderInteractionDomFixtures';

// Keep document/bootstrap/state/interaction lifecycles real; no font loading in jsdom.
vi.mock('@/features/editor/core/fonts/bootstrapBundledFonts', () => ({
  bootstrapBundledFonts: async () => {},
}));
vi.mock('@/features/editor/core/fonts/bootstrapWebFonts', () => ({
  startDocumentFontLoad: () => ({
    local: Promise.resolve(),
    done: Promise.resolve({ scanned: [], failed: [] }),
  }),
  createDocObserverHandle: () => ({
    rewireForScene: () => {},
    dispose: () => {},
  }),
}));

afterEach(cleanup);

function CanvasInteractions({ doc }: { doc: WorkspaceDoc }) {
  useMountEffect(() => {
    const context = interactionContext(
      createStateProvider(),
      doc.getPages()[0]!.sceneGraph,
      new WorldTransformCache(),
    );
    const handler = new SelectionHandler();
    handler.init(context);
    return () => handler.destroy();
  });
  return <div>Canvas ready</div>;
}

function Editor({ doc, back }: { doc: WorkspaceDoc; back: () => void }) {
  const boot = useBootstrapWorkspace(doc.id, doc);
  if (boot.state !== 'ready') return <div>Loading canvas</div>;
  return (
    <>
      <button onClick={back}>Go back</button>
      <CanvasInteractions doc={doc} />
    </>
  );
}

function NavigationHarness({ doc }: { doc: WorkspaceDoc }) {
  const [editorOpen, setEditorOpen] = useState(true);
  return editorOpen ? (
    <Editor doc={doc} back={() => setEditorOpen(false)} />
  ) : (
    <h1>Workspace dashboard</h1>
  );
}

it('keeps the dashboard visible when Go back detaches the scene before canvas child cleanup', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: 'back-navigation' });
  try {
    render(<NavigationHarness doc={doc} />);
    await screen.findByText('Canvas ready');
    await userEvent.click(screen.getByRole('button', { name: 'Go back' }));
    expect(
      screen.getByRole('heading', { name: 'Workspace dashboard' }),
    ).toBeTruthy();
    expect(useSceneStore.getState().graph).toBeNull();
  } finally {
    cleanup();
    await doc.destroy();
  }
});
