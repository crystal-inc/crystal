import { describe, expect, it } from 'vitest';
import { setPlainTextOnYFragment, type BaseNode } from '@repo/engine/nodes';
import { materializePropertyOverrideOnNode } from '@repo/engine/scene';
import { createTestNode } from '@repo/engine/testing';
import {
  createInstanceTextLayoutProjection,
  projectInstanceLayoutNode,
} from '../../../src/systems/sceneGeometry/instanceTextLayoutProjection';
import type { TextLayoutMetricsProvider } from '../../../src/text-metrics';

function measured() {
  const requests: string[] = [];
  const provider: TextLayoutMetricsProvider = {
    internFont: () => 1,
    measureText: ({ nodeId, revision, boxWidth }) => {
      requests.push(nodeId);
      return {
        revision,
        logicalSize: { width: boxWidth, height: 4000 / boxWidth },
        firstLine: { blockSize: 20, baselineFromTop: 15 },
      };
    },
  };
  return {
    requests,
    provider,
    projection: createInstanceTextLayoutProjection(provider)!,
  };
}

function label(): BaseNode {
  const node = createTestNode('text', {
    transform: { width: 100, height: 20 },
  });
  node.components.text!.autoResize = 'auto-height';
  setPlainTextOnYFragment(node.components.text!.doc, 'Source');
  return node;
}

const overridden = (source: BaseNode, value: string): BaseNode =>
  materializePropertyOverrideOnNode(
    source,
    { kind: 'text-field', field: 'content' },
    { kind: 'value', value },
  );

const widened = (node: BaseNode, width: number): BaseNode => ({
  ...node,
  components: {
    ...node.components,
    transform: { ...node.components.transform, width },
  },
});

describe('instance text layout projection', () => {
  it('measures a text a nested instance overrides once for every placement with the same box', () => {
    const { requests, projection } = measured();
    const source = label();
    const heights = ['first', 'second', 'third'].map(
      (instanceId) =>
        projectInstanceLayoutNode(
          projection,
          instanceId,
          overridden(source, 'Nested'),
          7,
          source,
        ).components.transform.height,
    );
    expect(heights).toEqual([40, 40, 40]);
    expect(requests).toEqual(['instance-occurrence:first:7']);
  });

  it('measures each box and each text of its own', () => {
    const { requests, projection } = measured();
    const source = label();
    const height = (instanceId: string, node: BaseNode) =>
      projectInstanceLayoutNode(projection, instanceId, node, 7, source)
        .components.transform.height;
    expect([
      height('narrow', overridden(source, 'Nested')),
      height('wide', widened(overridden(source, 'Nested'), 200)),
      height('other', overridden(source, 'Another')),
      height('wide again', widened(overridden(source, 'Nested'), 200)),
    ]).toEqual([40, 20, 40, 20]);
    expect(requests).toEqual([
      'instance-occurrence:narrow:7',
      'instance-occurrence:wide:7',
      'instance-occurrence:other:7',
    ]);
  });

  it('settles more text than one budget holds, though every read rebuilds it', () => {
    const { requests, provider } = measured();
    const texts = Array.from({ length: 200 }, (_, index) => `Item ${index}`);
    const frame = () => {
      const projection = createInstanceTextLayoutProjection(provider)!;
      const before = requests.length;
      // A source read anew: nothing but its text says it was measured before.
      const source = label();
      const heights = texts.map(
        (text, index) =>
          projectInstanceLayoutNode(
            projection,
            `instance-${index}`,
            overridden(source, text),
            7,
            source,
          ).components.transform.height,
      );
      return {
        heights,
        measured: requests.length - before,
        deferred: projection.deferredInstanceIds.size,
      };
    };

    let last = frame();
    expect(last.deferred).toBeGreaterThan(0);
    for (let count = 1; last.deferred > 0 && count < 50; count += 1) {
      const next = frame();
      expect(next.deferred).toBeLessThan(last.deferred);
      last = next;
    }
    expect(last.heights).toEqual(texts.map(() => 40));
    expect(requests).toHaveLength(texts.length);
    expect(frame()).toMatchObject({ measured: 0, deferred: 0 });
  });
});
