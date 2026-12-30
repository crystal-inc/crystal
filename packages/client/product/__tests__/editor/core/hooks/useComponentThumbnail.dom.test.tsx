import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createInstanceNode, createNode } from '@repo/engine/nodes';
import { componentLayerId, type SceneGraph } from '@repo/engine/scene';
import { listDocumentComponents } from '@/features/editor/core/components/documentComponents';
import { useComponentThumbnail } from '@/features/editor/core/queries/useComponentThumbnail';
import { wrapVariantInComponentSet } from '@/features/editor/core/operations/component-nodes/wrapVariantInComponentSet';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { openEditorDoc } from '../../../_editorDoc';

function addComponent(graph: SceneGraph) {
  const variant = createNode('frame');
  const set = wrapVariantInComponentSet(variant);
  graph.addNode(set);
  graph.addNode(variant, set.id);
  return { variant, set };
}

const dispose: Array<() => void> = [];
afterEach(() => {
  cleanup();
  for (const stop of dispose.splice(0)) stop();
  vi.restoreAllMocks();
});

it('refreshes just the affected foreign thumbnail, including while loading and while unmounted', async () => {
  const {
    doc,
    graph,
    cleanup: close,
  } = await openEditorDoc('foreign-thumbnails');
  const client = new QueryClient();
  dispose.push(() => client.clear(), close);
  const library = doc.getPage(doc.addPage('Library'))!.sceneGraph;
  function consumer(sourceId: string) {
    const source = addComponent(library);
    const image = createNode('image', {
      image: { src: sourceId, fit: 'fill' },
      componentLayer: { id: componentLayerId('photo') },
    });
    library.addNode(image, source.variant.id);
    const owner = addComponent(graph);
    graph.addNode(
      createInstanceNode({
        componentSetId: source.set.id,
        variantId: source.variant.id,
        transform: source.variant.components.transform,
      }),
      owner.variant.id,
    );
    return { image, owner };
  }
  const first = consumer('slow');
  const second = consumer('unchanged');
  const entries = listDocumentComponents(doc);
  const entry = (id: string) => entries.find((e) => e.componentSetId === id)!;
  let finishSlow!: (bytes: Uint8Array) => void;
  const slow = new Promise<Uint8Array>((resolve) => {
    finishSlow = resolve;
  });
  const loads = vi.spyOn(doc, 'loadImage').mockImplementation(async (key) => {
    if (key === 'slow') return slow;
    return Uint8Array.of(
      0x47,
      0x49,
      0x46,
      key === 'updated' ? 1 : key === 'offline' ? 2 : 3,
    );
  });
  function wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>
        <WorkspaceDocProvider value={doc}>{children}</WorkspaceDocProvider>
      </QueryClientProvider>
    );
  }
  const mount = (id: string) => {
    const { pageId, defaultVariantId: variantId } = entry(id);
    return renderHook(
      () => useComponentThumbnail({ pageId, variantId, revision: 0 }, true),
      { wrapper },
    );
  };
  const card = mount(first.owner.set.id);
  const other = mount(second.owner.set.id);
  await waitFor(() => expect(other.result.current).toBeTruthy());
  expect(loads).toHaveBeenCalledWith('slow');

  function change(src: string) {
    act(() => {
      library.updateComponent(first.image.id, 'image', { src });
    });
  }
  change('updated');
  await waitFor(() =>
    expect(decodeURIComponent(card.result.current ?? '')).toContain('R0lGAQ=='),
  );
  await act(async () => {
    finishSlow(Uint8Array.of(0x47, 0x49, 0x46, 0));
    await slow;
  });
  expect(decodeURIComponent(card.result.current!)).toContain('R0lGAQ==');
  card.unmount();
  change('offline');
  const resumed = mount(first.owner.set.id);
  await waitFor(() =>
    expect(decodeURIComponent(resumed.result.current ?? '')).toContain(
      'R0lGAg==',
    ),
  );
  expect(loads.mock.calls.filter(([key]) => key === 'unchanged')).toHaveLength(
    1,
  );
  resumed.unmount();
  other.unmount();
  client.clear();
  const invalidations = vi.spyOn(client, 'invalidateQueries');
  change('after-removal');
  await act(async () => {});
  expect(invalidations).not.toHaveBeenCalled();
});
