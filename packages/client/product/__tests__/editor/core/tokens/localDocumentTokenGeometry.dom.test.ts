import { expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { parseTokenId } from '@repo/engine/tokens';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { mainCanvasViewState } from '@/features/editor/core/engine/canvasStateBinding';
import { LocalPresenceProvider } from '@/features/editor/core/engine/localPresence';
import { createCanvasSession } from '@/features/editor/core/workspace/canvasSession';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { createWorkspaceDocumentService } from '@/features/workspace-runtime/workspaceDocumentService';
import { localLibraryFixture } from '../../../features/workspace-runtime/_library';

it('classifies a staged Token edit after reopening a local library document through the editor provider', async () => {
  const library = localLibraryFixture();
  const documents = createWorkspaceDocumentService({ localLibrary: library.host });
  const first = await documents.open(library.ref, new AbortController().signal);
  const old = createNode('rect');
  try {
    first.doc.tokenStore.addSet({ id: 'set', name: 'Set', tokens: {} });
    first.doc.getUserPages()[0]!.sceneGraph.addNode(old);
  } finally {
    await first.close();
  }
  const opened = await documents.open(library.ref, new AbortController().signal);
  const graph = opened.doc.getUserPages()[0]!.sceneGraph;
  const detach = attachSceneGraph(graph);
  const view = new AbortController();
  setCurrentDoc(opened.doc, view.signal);
  const session = createCanvasSession({
    descriptor: { viewId: 'main', paneId: 'main', resource: { kind: 'canvas', key: opened.doc.id } },
    main: true,
    document: opened.doc,
    signal: view.signal,
    state: mainCanvasViewState,
    presence: new LocalPresenceProvider(),
  });
  const reader = session.state.createGeometryTokenChangeReader?.(session.binding.getGraph());
  try {
    expect(session.binding.isCurrent()).toBe(true);
    expect(opened.ref.origin.kind).toBe('local');
    expect(graph.getNode(old.id)).toBeDefined();
    expect(reader).toBeDefined();
    const text = createNode('text', { valueSources: { sources: { 'text:fontSize': { source: '{size}' } } } });
    await opened.doc.atomic('Insert text and its font size', () => {
      const id = parseTokenId('size');
      opened.doc.tokenStore.setToken('set', id, {
        id, setId: 'set', name: 'Size', path: 'size', type: 'fontSize',
        value: { type: 'fontSize', source: '24px' },
      });
      graph.addNode(text);
    });
    expect(reader?.consume(new Set([text.id]))).toBe(true);
  } finally {
    reader?.dispose();
    view.abort();
    detach();
    setCurrentDoc(null);
    await opened.close();
    await documents.flush();
  }
});
