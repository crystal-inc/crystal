import { afterEach, describe, it, expect } from 'vitest';
import {
  WorldTransformCache,
  nodeWorldAffine,
  mapAffinePoint,
} from '@repo/engine/geometry';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import type { RemoteCollaborator } from '../../../src/core/PresenceProvider';
import { createEffectiveTransformFrame } from '../../../src/core/effectiveTransform';
import { setActiveTextLayoutSource } from '../../../src/render-core/readback/activeTextLayoutSource';
import { collectRemoteTextChrome } from '../../../src/render-core/chrome/collectRemoteTextChrome';
import { layoutTextDoc } from '../../../src/shapes/text/layout';
import {
  NO_WRAP_OPTS,
  makeFragmentFromPlainText,
} from '../../shapes/text/_fixtures';

const peer: RemoteCollaborator = {
  id: 'view',
  connectionId: 'connection',
  viewId: 'view',
  userId: 'user',
  name: 'Peer',
  color: 0x112233ff,
  pageId: 'page',
  cursor: null,
  selectedNodeIds: [],
};
afterEach(() => setActiveTextLayoutSource(null));

function fixture() {
  const graph = createStandaloneSceneGraph();
  const parent = createTestNode('frame', {
    transform: {
      x: 100,
      y: 200,
      width: 300,
      height: 180,
      rotation: 30,
      skew: 20,
    },
  });
  const node = createTestNode('text', {
    transform: { x: 20, y: 30, width: 100, height: 40, rotation: 15 },
  });
  graph.addNode(parent);
  graph.addNode(node, parent.id);
  const layout = layoutTextDoc(makeFragmentFromPlainText('ABC'), NO_WRAP_OPTS);
  const run = layout.lines[0]!.runs[0]!;
  run.glyphAdvances = [12, 16, 24];
  run.inlineSize = 24;
  layout.lines[0]!.inlineSize = 24;
  return { graph, node, layout };
}

function endpoints(record: {
  x: number;
  y: number;
  w: number;
  rotation: number;
}) {
  const cx = record.x + record.w / 2;
  const dx = (Math.cos(record.rotation) * record.w) / 2;
  const dy = (Math.sin(record.rotation) * record.w) / 2;
  return [
    { x: cx - dx, y: record.y - dy },
    { x: cx + dx, y: record.y + dy },
  ];
}

describe('remote canonical text chrome', () => {
  it('waits for canonical layout and then maps caret and range through the same full affine', () => {
    const f = fixture();
    const cache = new WorldTransformCache();
    const frame = createEffectiveTransformFrame(null);
    expect(
      collectRemoteTextChrome(
        f.graph,
        cache,
        { ...peer, textSelection: { nodeId: f.node.id, from: 2, to: 2 } },
        frame,
      ),
    ).toEqual({ outlines: [], pendingNodeId: f.node.id });
    setActiveTextLayoutSource({ getLayoutSnapshot: () => f.layout });
    const result = collectRemoteTextChrome(
      f.graph,
      cache,
      { ...peer, textSelection: { nodeId: f.node.id, from: 2, to: 2 } },
      frame,
    );
    expect(result.outlines).toHaveLength(1);
    const line = f.layout.lines[0]!;
    const affine = nodeWorldAffine(f.graph, f.node.id);
    const expected = [
      mapAffinePoint(affine, { x: 12, y: line.blockStart }),
      mapAffinePoint(affine, { x: 12, y: line.blockStart + line.blockSize }),
    ];
    endpoints(result.outlines[0]!).forEach((point, i) => {
      expect(point.x).toBeCloseTo(expected[i]!.x, 8);
      expect(point.y).toBeCloseTo(expected[i]!.y, 8);
    });
    expect(result.outlines[0]!.color).toBe(peer.color);
    const selected = collectRemoteTextChrome(
      f.graph,
      cache,
      { ...peer, textSelection: { nodeId: f.node.id, from: 1, to: 3 } },
      frame,
    );
    expect(selected.outlines).toHaveLength(4);
    expect(
      selected.outlines.every((outline) => outline.color === peer.color),
    ).toBe(true);
    const first = endpoints(selected.outlines[0]!);
    expect(first[1]!.x).toBeCloseTo(
      mapAffinePoint(affine, { x: 16, y: f.layout.lines[0]!.blockStart }).x,
      8,
    );
  });
});
