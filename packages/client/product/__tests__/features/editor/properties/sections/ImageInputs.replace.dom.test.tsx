import { PropertyPanelSelectionHarness } from '@test/_sceneTargetTestUtils';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import { createNode } from '@repo/engine/nodes';
import { computeImageHash } from '@repo/shared';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { ImageInputs } from '@/features/editor/ui/properties/sections/ImageInputs';
import { pngHeader } from '@test/shared/images/_imageBytes';
import { pickFiles } from '../../../../_setup/clientHost';
import { renderWithDoc } from '../../../../_test-utils';

const mocks = vi.hoisted(() => ({ notifyFailure: vi.fn() }));
vi.mock('@/shared/notifyFailure', () => mocks);

afterEach(() => cleanup());

it.each([
  ['a PNG', 'photo.png', 'image/png', pngHeader(64, 48)],
  [
    'an SVG',
    'mark.svg',
    'image/svg+xml',
    new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'),
  ],
])(
  'replaces an image with %s kept beside the layers, in one undo step',
  async (_kind, name, type, bytes) => {
    const { doc, user, rerender } = await renderWithDoc(<div />);
    const graph = doc.getPages()[0]!.sceneGraph;
    attachSceneGraph(graph);
    graph.addNode({
      ...createNode('image', { image: { src: 'before', fit: 'cover' } }),
      id: 'photo',
    });
    doc.undo.stopCapturing();
    const steps = doc.undo.undoStackLength;
    rerender(
      <PropertyPanelSelectionHarness ids={['photo']} component={ImageInputs} />,
    );
    pickFiles.mockResolvedValueOnce({
      status: 'selected',
      files: [{ name, toFile: async () => new File([bytes], name, { type }) }],
    });

    await user.click(screen.getByRole('button', { name: 'Replace image' }));

    const image = () => graph.getNode('photo')!.components.image!;
    const key = computeImageHash(bytes);
    await waitFor(() => expect(image().src).toBe(key));
    expect(image().fit).toBe('cover');
    expect(Array.from(doc.getImage(key)!)).toEqual(Array.from(bytes));
    expect(doc.undo.undoStackLength).toBe(steps + 1);
    doc.undo.undo();
    expect(image().src).toBe('before');
  },
);

it('says why when the new image cannot be kept, and keeps the current one', async () => {
  const { doc, user, rerender } = await renderWithDoc(<div />);
  const graph = doc.getPages()[0]!.sceneGraph;
  attachSceneGraph(graph);
  graph.addNode({
    ...createNode('image', { image: { src: 'before', fit: 'cover' } }),
    id: 'photo',
  });
  rerender(
    <PropertyPanelSelectionHarness ids={['photo']} component={ImageInputs} />,
  );
  const full = new Error('disk full');
  vi.spyOn(doc, 'addImageWhenRoom').mockRejectedValue(full);
  pickFiles.mockResolvedValueOnce({
    status: 'selected',
    files: [
      { name: 'a.png', toFile: async () => new File([pngHeader(8, 8)], 'a') },
    ],
  });

  await user.click(screen.getByRole('button', { name: 'Replace image' }));

  await waitFor(() =>
    expect(mocks.notifyFailure).toHaveBeenCalledWith(
      full,
      'Could not open this image.',
    ),
  );
  expect(graph.getNode('photo')!.components.image!.src).toBe('before');
});
