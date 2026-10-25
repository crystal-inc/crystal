import { afterEach, describe, expect, it } from 'vitest';
import { cleanup } from '@testing-library/react';
import { solidFill, type Fill } from '@repo/paint';
import {
  buildTextDocFragment,
  readTextFillRuns,
  textFragmentToPmJson,
} from '@repo/engine/nodes';
import { createTestNode } from '@repo/engine/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import {
  attachLiveTestScene,
  clearLiveTestScene,
} from '@test/_sceneTargetTestUtils';
import { renderWithDoc } from '../../../_test-utils';
import { addTestSet } from '../../../_tokenTestUtils';
import { applyToken } from '@/features/editor/core/operations/values/applyToken';

const red: Fill = {
  ...solidFill({ r: 1, g: 0, b: 0, a: 1 }),
  referenceId: 'red',
};
const blue: Fill = {
  ...solidFill({ r: 0, g: 0, b: 1, a: 1 }),
  referenceId: 'blue',
};
afterEach(() => {
  cleanup();
  clearLiveTestScene();
});
function seed(doc: WorkspaceDoc, fills: readonly Fill[]) {
  const graph = attachLiveTestScene(doc).sceneGraph;
  const node = createTestNode('text', { fills: { fills: [] } });
  node.id = 'text';
  node.components.text!.doc = buildTextDocFragment([
    {
      runs: [
        {
          text: 'imported',
          marks: [{ type: 'fills', attrs: { value: fills } }],
        },
      ],
    },
  ]);
  graph.addNode(node);
  addTestSet(doc.tokenStore, {
    id: 'colors',
    name: 'Colors',
    tokens: {
      green: {
        name: 'green',
        type: 'color',
        value: { type: 'color', source: '#00ff00' },
      },
    },
  });
}
function effective(doc: WorkspaceDoc) {
  const node = doc.getPages()[0]!.sceneGraph.getNode('text')!;
  return readTextFillRuns(
    node.components.text!.doc,
    node.components.fills!.fills,
  )[0]!.fills;
}
const input = { nodeId: 'text', tokenSetId: 'colors', tokenPath: 'green' };

describe('Tokens Apply — displayed text Fill', () => {
  it('binds an imported marked text Fill with no node defaults, preserving other paints and undo', async () => {
    const image: Fill = {
      ...blue,
      paint: { type: 'image', imageHash: 'asset', scaleMode: 'fill' },
    };
    const { doc } = await renderWithDoc(<div />, {
      setup: (doc) => seed(doc, [red, image]),
    });
    const graph = doc.getPages()[0]!.sceneGraph;
    const before = textFragmentToPmJson(
      graph.getNode('text')!.components.text!.doc,
    );
    doc.undo.clear();
    expect((await applyToken(input)).ok).toBe(true);
    expect(effective(doc)).toMatchObject([
      { paint: { color: { g: 1 } } },
      image,
    ]);
    expect(doc.undo.undoStackLength).toBe(1);
    doc.undo.undo();
    expect(
      textFragmentToPmJson(graph.getNode('text')!.components.text!.doc),
    ).toEqual(before);
  });

  it('honors an explicit second displayed Fill slot', async () => {
    const { doc } = await renderWithDoc(<div />, {
      setup: (doc) => seed(doc, [red, blue]),
    });
    const target = {
      kind: 'fill',
      field: 'paint',
      fillKey: 'blue',
      itemIndex: 1,
    } as const;
    expect((await applyToken({ ...input, target })).ok).toBe(true);
    expect(effective(doc)).toMatchObject([
      red,
      { referenceId: 'blue', paint: { color: { g: 1 } } },
    ]);
  });

  it('refuses an image paint target without writing a binding or changing history', async () => {
    const image: Fill = {
      ...red,
      paint: { type: 'image', imageHash: 'asset', scaleMode: 'fill' },
    };
    const { doc } = await renderWithDoc(<div />, {
      setup: (doc) => seed(doc, [image]),
    });
    doc.undo.clear();
    const target = {
      kind: 'fill',
      field: 'paint',
      fillKey: 'red',
      itemIndex: 0,
    } as const;
    expect((await applyToken({ ...input, target })).ok).toBe(false);
    expect(effective(doc)).toEqual([image]);
    expect(doc.undo.undoStackLength).toBe(0);
    expect(
      doc.getPages()[0]!.sceneGraph.getNode('text')!.components.valueSources,
    ).toBeUndefined();
  });
});
