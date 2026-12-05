import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import type { ProgramDefinition } from '@repo/paint';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useBootstrapWorkspace } from '@/features/editor/core/workspace/useBootstrapWorkspace';
import { useSceneStore } from '@/features/editor/core/stores/scene';

// Keep document/bootstrap/state lifecycles real; no font loading in jsdom.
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

function wave(source: string): ProgramDefinition {
  return { id: 'wave', name: 'Wave', role: 'fill', source, inputs: [] };
}

function Editor({ doc }: { doc: WorkspaceDoc }) {
  const boot = useBootstrapWorkspace(doc.id, doc);
  return <div>{boot.state === 'ready' ? `Editing ${doc.id}` : 'Loading'}</div>;
}

function Switcher({ a, b }: { a: WorkspaceDoc; b: WorkspaceDoc }) {
  const [doc, setDoc] = useState(a);
  return (
    <>
      <button onClick={() => setDoc(b)}>Open B</button>
      <Editor key={doc.id} doc={doc} />
    </>
  );
}

it('a document switch makes the new document current before its page graph is bound', async () => {
  // The canvas binds the attached graph lazily, and its program channel then
  // reads the definitions of whatever document the state provider answers
  // for. So whenever a graph is attached, the provider must already answer
  // with the document that graph belongs to.
  const a = await WorkspaceTesting.open({ workspaceId: 'switch-a' });
  const b = await WorkspaceTesting.open({ workspaceId: 'switch-b' });
  a.programs.upsert(wave('half4 main(float2 p) { return half4(1, 0, 0, 1); }'));
  b.programs.upsert(wave('half4 main(float2 p) { return half4(0, 0, 1, 1); }'));
  const provider = createStateProvider();
  const seen: Array<{ graph: unknown; doc: unknown; source: unknown }> = [];
  const unsubscribe = useSceneStore.subscribe((state, prev) => {
    if (state.graph === prev.graph || state.graph === null) return;
    seen.push({
      graph: state.graph,
      doc: getCurrentDoc(),
      source: provider.getProgramDefinitions?.()?.get('wave')?.source,
    });
  });
  try {
    render(<Switcher a={a} b={b} />);
    await screen.findByText('Editing switch-a');
    await userEvent.click(screen.getByRole('button', { name: 'Open B' }));
    await screen.findByText('Editing switch-b');
    await act(async () => {});

    expect(seen.map((entry) => entry.doc)).toEqual([a, b]);
    expect(seen[0]!.graph).toBe(a.getPages()[0]!.sceneGraph);
    expect(seen[0]!.source).toBe(a.programs.get('wave')!.source);
    expect(seen[1]!.graph).toBe(b.getPages()[0]!.sceneGraph);
    expect(seen[1]!.source).toBe(b.programs.get('wave')!.source);
  } finally {
    unsubscribe();
    cleanup();
    await a.destroy();
    await b.destroy();
  }
});
