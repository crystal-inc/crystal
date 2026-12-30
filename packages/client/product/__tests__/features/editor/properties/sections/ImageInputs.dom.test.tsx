import { PropertyPanelSelectionHarness } from '@test/_sceneTargetTestUtils';
import { createTestNode } from '@repo/engine/testing';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { renderWithDoc } from '../../../../_test-utils';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { ImageInputs } from '@/features/editor/ui/properties/sections/ImageInputs';

const PNG_HEADER = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

afterEach(cleanup);

const renderImages = (sources: readonly string[]) =>
  renderWithDoc(
    <PropertyPanelSelectionHarness
      ids={sources.map((_, index) => `image-${index}`)}
      component={ImageInputs}
    />,
    {
      setup(doc) {
        const graph = doc.getPages()[0]!.sceneGraph;
        attachSceneGraph(graph);
        doc.addImage('stored', PNG_HEADER);
        sources.forEach((src, index) =>
          graph.addNode({
            ...createTestNode('image', { image: { src, fit: 'fill' } }),
            id: `image-${index}`,
          }),
        );
      },
    },
  );

const thumbnail = () =>
  within(screen.getByRole('button', { name: 'Replace image' }))
    .queryByRole('img')
    ?.getAttribute('src');

describe('ImageInputs source row', () => {
  it('shows an inline picture and clears it from the gutter', async () => {
    const { doc, user } = await renderImages(['data:image/png;base64,AA==']);
    expect(thumbnail()).toBe('data:image/png;base64,AA==');

    await user.click(screen.getByRole('button', { name: 'Remove image' }));

    await waitFor(() =>
      expect(
        doc.getPages()[0]!.sceneGraph.getNode('image-0')?.components.image?.src,
      ).toBe(''),
    );
    screen.getByRole('button', { name: 'Upload image' });
    expect(screen.queryByRole('button', { name: 'Remove image' })).toBeNull();
  });

  it('shows the bytes the document stores for the layer', async () => {
    await renderImages(['stored']);
    expect(thumbnail()).toMatch(/^data:image\/png;base64,/);
  });

  it('does not load a linked original for the thumbnail', async () => {
    await renderImages(['https://example.com/a.png']);
    expect(thumbnail()).toBeUndefined();
  });

  it('offers replacing but not clearing when the pictures differ', async () => {
    await renderImages(['data:image/png;base64,AA==', 'stored']);
    screen.getByRole('button', { name: 'Replace image' });
    expect(screen.queryByRole('button', { name: 'Remove image' })).toBeNull();
  });
});
