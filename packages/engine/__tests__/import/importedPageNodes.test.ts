import { expect, it } from 'vitest';
import { importedPageNodes } from '../../src/import/importedPageNodes';
import { createNode } from '../../src/nodes';

it('reuses the page node list when names and image bindings are already valid', () => {
  const image = createNode('image', {
    image: { src: 'asset-key', fit: 'fill' },
  });
  const nodes = [createNode('frame'), image];

  const result = importedPageNodes({
    nodes,
    imageNodeAssets: new Map([[image.id, 'asset-key']]),
  });

  expect(result.nodes).toBe(nodes);
  expect(result.cutNameIds).toEqual([]);
});
