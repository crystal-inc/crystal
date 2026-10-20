import { cleanup } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { uniformValue } from '@repo/shared';
import {
  attachLiveTestScene,
  clearLiveTestScene,
} from '@test/_sceneTargetTestUtils';
import { renderWithDoc } from '../../../_test-utils';
import { addTestSet } from '../../../_tokenTestUtils';
import { sampledColorSource } from '@/features/editor/core/eyedropper/sampledColorSource';

afterEach(() => {
  cleanup();
  clearLiveTestScene();
});

it('attributes a rectangular outline to the top stroke and its interior to the top fill', async () => {
  const red = { r: 1, g: 0, b: 0, a: 1 };
  const blue = { r: 0, g: 0, b: 1, a: 1 };
  const { doc } = await renderWithDoc(<div />, {
    setup: (doc) => {
      const graph = attachLiveTestScene(doc).sceneGraph;
      const node = createNode('rect', {
        transform: { width: 100, height: 100, x: 0, y: 0, rotation: 0 },
        fills: {
          fills: [
            {
              referenceId: 'bottom',
              paint: { type: 'solid', color: blue },
              visible: true,
              opacity: 1,
            },
            {
              referenceId: 'top',
              paint: { type: 'solid', color: red },
              visible: true,
              opacity: 1,
            },
          ],
        },
        strokes: {
          strokes: [
            {
              referenceId: 'outline',
              paint: { type: 'solid', color: blue },
              visible: true,
              opacity: 1,
              position: 'inside',
              weight: uniformValue(10),
            },
          ],
        },
        valueSources: {
          sources: {
            'fill:bottom:paint': { source: '{brand.blue}' },
            'fill:top:paint': { source: '{brand.red}' },
            'stroke:outline:paint': { source: '{brand.blue}' },
          },
        },
      });
      node.id = 'source';
      graph.addNode(node);
      addTestSet(doc.tokenStore, {
        id: 'brand',
        name: 'Brand',
        tokens: {
          'brand.red': {
            name: 'brand.red',
            type: 'color',
            value: { type: 'color', source: '#ff0000' },
          },
          'brand.blue': {
            name: 'brand.blue',
            type: 'color',
            value: { type: 'color', source: '#0000ff' },
          },
        },
      });
    },
  });
  const sample = (x: number) =>
    sampledColorSource({
      color: x < 10 ? blue : red,
      clientX: x,
      clientY: 50,
      shiftKey: true,
      sourceTarget: { kind: 'node', nodeId: 'source' },
      sourceLocalPoint: { x, y: 50 },
    });
  expect(sample(5)?.path).toBe('brand.blue');
  expect(sample(50)?.path).toBe('brand.red');
  doc.getPages()[0]!.sceneGraph.updateComponent('source', 'valueSources', {
    sources: { 'fill:bottom:paint': { source: '{brand.blue}' } },
  });
  expect(sample(50)).toBeNull();
  expect(sample(5)).toBeNull();
  const graph = doc.getPages()[0]!.sceneGraph;
  graph.updateComponent('source', 'valueSources', {
    sources: {
      'fill:top:paint': { source: '{brand.red}' },
      'stroke:outline:paint': { source: '{brand.blue}' },
    },
  });
  graph.updateCollectionItem(
    'source',
    'strokes',
    graph.getNode('source')!.components.strokes!.strokes[0]!.referenceId!,
    { dashPattern: [2, 2] },
  );
  expect(sample(5)).toBeNull();
  expect(sample(50)?.path).toBe('brand.red');
});
