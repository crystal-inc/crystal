import { describe, expect, it, vi } from 'vitest';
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

  it('finds the text again for a placement another one was measured for', () => {
    const { requests, provider, projection } = measured();
    const source = label();
    const nested = overridden(source, 'Nested');
    const heightIn = (
      pass: typeof projection,
      instanceId: string,
      node: BaseNode,
    ) =>
      projectInstanceLayoutNode(pass, instanceId, node, 7, source).components
        .transform.height;
    heightIn(projection, 'first', nested);
    heightIn(projection, 'second', nested);
    projection.project.adopt!('adopted', 'first');
    requests.length = 0;
    const instanceIds = ['second', 'adopted', 'first'];
    for (const instanceId of instanceIds)
      // A reader of its own, which resolved a node of its own.
      expect(
        heightIn(
          createInstanceTextLayoutProjection(provider)!,
          instanceId,
          overridden(source, 'Nested'),
        ),
      ).toBe(40);
    expect(requests).toEqual([]);
  });

  it('measures a placement again once its own text or box differs', () => {
    const { requests, provider, projection } = measured();
    const source = label();
    const show = (instanceId: string, node: BaseNode) => {
      projectInstanceLayoutNode(
        createInstanceTextLayoutProjection(provider),
        instanceId,
        node,
        7,
        source,
      );
      return requests.splice(0);
    };
    const nested = overridden(source, 'Nested');
    projectInstanceLayoutNode(projection, 'first', nested, 7, source);
    projection.project.adopt!('second', 'first');
    requests.length = 0;
    expect(show('second', overridden(source, 'Mine'))).toHaveLength(1);
    expect(show('second', overridden(source, 'Mine'))).toEqual([]);
    expect(show('first', nested)).toEqual([]);
    expect(show('first', widened(nested, 200))).toHaveLength(1);
    expect(show('second', overridden(source, 'Mine'))).toEqual([]);
    // Back among the copies that show one text: not by its own older answers.
    show('second', widened(overridden(source, 'Mine'), 200));
    const later = createInstanceTextLayoutProjection(provider)!;
    projectInstanceLayoutNode(later, 'third', nested, 7, source);
    later.project.adopt!('second', 'third');
    requests.length = 0;
    expect(show('second', overridden(source, 'Nested'))).toEqual([]);
    expect(show('second', widened(nested, 200))).toHaveLength(1);
  });

  it('remembers every placement in the two boxes one pass lays it out in', () => {
    const { requests, provider } = measured();
    const source = label();
    const before = overridden(source, 'Nested');
    const after = widened(before, 200);
    const frame = (order: readonly string[]) => {
      for (const node of [before, after]) {
        const pass = createInstanceTextLayoutProjection(provider)!;
        const [first, ...others] = order;
        projectInstanceLayoutNode(pass, first!, node, 7, source);
        for (const id of others) pass.project.adopt!(id, first!);
      }
      return requests.splice(0).length;
    };
    expect(frame(['first', 'second', 'third'])).toBe(2);
    // Whichever placement comes first, and after one was read by itself.
    expect(frame(['second', 'third', 'first'])).toBe(0);
    expect(frame(['third', 'first', 'second'])).toBe(0);
    // Two that were measured apart, each in one of the boxes.
    const { requests: apart, provider: other } = measured();
    const show = (instanceId: string, node: BaseNode) => {
      const pass = createInstanceTextLayoutProjection(other)!;
      projectInstanceLayoutNode(pass, instanceId, node, 7, source);
      return pass;
    };
    show('first', before);
    show('second', after).project.adopt!('first', 'second');
    expect(apart.splice(0)).toHaveLength(2);
    show('first', before).project.adopt!('second', 'first');
    for (const id of ['first', 'second'])
      for (const node of [before, after]) show(id, node);
    expect(apart).toEqual([]);
  });

  it('finds the text of every placement under the body it has now', () => {
    const { provider } = measured();
    const instanceIds = ['first', 'second', 'third'];
    // Two of these are more than one reader may measure.
    const words = 'Nested '.repeat(300);
    for (const sourceWords of ['Source', 'Edited source']) {
      const source = label();
      setPlainTextOnYFragment(source.components.text!.doc, sourceWords);
      const pass = () => createInstanceTextLayoutProjection(provider)!;
      const heightIn = (reader: ReturnType<typeof pass>, id: string) => {
        const shown = overridden(source, words);
        // A second change of the text gives every placement a value of its own.
        const text = { ...shown.components.text!, verticalAlign: 'bottom' };
        const node = { ...shown, components: { ...shown.components, text } };
        return projectInstanceLayoutNode(
          reader,
          id,
          node as BaseNode,
          7,
          source,
        ).components.transform.height;
      };
      const wire = pass();
      heightIn(wire, 'first');
      for (const id of instanceIds.slice(1)) wire.project.adopt!(id, 'first');
      const reader = pass();
      expect(instanceIds.map((id) => heightIn(reader, id))).toEqual([
        40, 40, 40,
      ]);
    }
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

  it('stops flattening changed labels when the measuring pass runs out', () => {
    const { provider, requests } = measured();
    const bodies = Array.from({ length: 5 }, () => label());
    for (const body of bodies) {
      setPlainTextOnYFragment(body.components.text!.doc, 'a'.repeat(3000));
      projectInstanceLayoutNode(
        createInstanceTextLayoutProjection(provider),
        body.id,
        body,
        7,
        body,
      );
      setPlainTextOnYFragment(body.components.text!.doc, 'b'.repeat(3000));
    }
    const intern = vi.spyOn(provider, 'internFont');
    requests.length = 0;
    const pass = createInstanceTextLayoutProjection(provider)!;
    for (const body of bodies)
      projectInstanceLayoutNode(pass, body.id, body, 7, body);
    expect(requests).toHaveLength(1);
    expect(pass.deferredInstanceIds.size).toBe(4);
    // The first fits. The second establishes that the pass is full.
    expect(intern).toHaveBeenCalledTimes(2);
  });

  it('remeasures a rebuilt label when its marks or its body have changed', () => {
    const { provider, requests } = measured();
    const show = (source: BaseNode, effective: BaseNode) =>
      projectInstanceLayoutNode(
        createInstanceTextLayoutProjection(provider),
        'root',
        effective,
        7,
        source,
      );
    const first = label();
    show(first, overridden(first, 'Nested'));
    const next = materializePropertyOverrideOnNode(
      label(),
      { kind: 'text-field', field: 'fontSize' },
      { kind: 'value', value: 32 },
    );
    const text = overridden(next, 'Nested');
    show(next, text);
    setPlainTextOnYFragment(text.components.text!.doc, 'Different');
    show(next, text);
    expect(requests).toHaveLength(3);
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
