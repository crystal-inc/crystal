import type { BaseNode } from '@repo/engine/nodes';
import * as Y from 'yjs';
import { describe, expect, it } from 'vitest';
import {
  hashPostInsertEditPrivacyProjection,
  postInsertEditTextLengthBucket,
  projectPostInsertEditNode,
  projectPostInsertEditPrivacy,
  summarizePostInsertEditNodeChanges,
} from '../../../src/operations/candidate/postInsertEditPrivacyProjection';

function rect(id: string, overrides: Partial<BaseNode> = {}): BaseNode {
  return {
    id,
    type: 'rect',
    name: 'raw-name-sentinel',
    parentId: null,
    components: {
      transform: { x: 1, y: 2, width: 100, height: 80, rotation: 0 },
      appearance: {
        opacity: 1,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
    },
    ...overrides,
  };
}

function textNode(id: string, text: string): BaseNode {
  const doc = new Y.Doc();
  const fragment = doc.getXmlFragment(`text-${id}`);
  fragment.insert(0, [new Y.XmlText(text)]);
  return {
    ...rect(id),
    type: 'text',
    components: {
      ...rect(id).components,
      text: {
        autoResize: 'fixed',
        verticalAlign: 'top',
        textTruncation: 'none',
        maxLines: null,
        leadingTrim: 'none',
        hangingPunctuation: false,
        hangingList: false,
        doc: fragment,
      },
    },
  };
}

describe('post-insert edit privacy projection', () => {
  it.each([
    [0, '0'],
    [1, '1-16'],
    [16, '1-16'],
    [17, '17-64'],
    [64, '17-64'],
    [65, '65-256'],
    [256, '65-256'],
    [257, '257+'],
  ] as const)(
    'maps text length %i to the closed %s bucket',
    (length, bucket) => {
      expect(postInsertEditTextLengthBucket(length)).toBe(bucket);
    },
  );

  it('projects only identity, relation, component presence, finite geometry, and text bucket', () => {
    const node = textNode('text-1', 'raw-text-sentinel');
    node.components.fills = {
      fills: [
        {
          paint: {
            type: 'solid',
            color: { r: 0.123, g: 0.456, b: 0.789, a: 1 },
          },
          opacity: 1,
          visible: true,
        },
      ],
    };
    (node.components as unknown as Record<string, unknown>)['prompt-sentinel'] =
      {
        value: 'raw-unknown-component-sentinel',
      };
    const projection = projectPostInsertEditNode(node);
    const serialized = JSON.stringify(projection);

    expect(Object.getPrototypeOf(projection)).toBe(null);
    expect(projection).toEqual({
      id: 'text-1',
      type: 'text',
      parentId: null,
      componentKeys: ['appearance', 'fills', 'text', 'transform'],
      geometry: {
        x: 1,
        y: 2,
        width: 100,
        height: 80,
        rotation: 0,
        flipHorizontal: false,
      },
      textLengthBucket: '17-64',
    });
    for (const sentinel of [
      'raw-name-sentinel',
      'raw-text-sentinel',
      '0.123',
      '0.456',
      '0.789',
      'imageHash',
      'pluginData',
      'variableValue',
      'prompt-sentinel',
      'raw-unknown-component-sentinel',
    ]) {
      expect(serialized).not.toContain(sentinel);
    }
  });

  it('produces identical hashes for different raw text and paint values in the same closed markers', () => {
    const first = textNode('text-1', 'first secret');
    const second = textNode('text-1', 'other secret');
    first.components.fills = { fills: [{ type: 'solid' } as never] };
    second.components.fills = { fills: [{ type: 'solid' } as never] };

    expect(
      hashPostInsertEditPrivacyProjection(new Map([['text-1', first]])),
    ).toBe(hashPostInsertEditPrivacyProjection(new Map([['text-1', second]])));
  });

  it('sorts nodes by stable id and returns frozen detached null-prototype records', () => {
    const input = new Map([
      ['z', rect('z')],
      ['a', rect('a')],
    ]);
    const projection = projectPostInsertEditPrivacy(input);

    expect(projection.map(({ id }) => id)).toEqual(['a', 'z']);
    expect(Object.isFrozen(projection)).toBe(true);
    expect(Object.isFrozen(projection[0])).toBe(true);
  });

  it('fails closed on non-finite geometry without including the hostile value in the error', () => {
    const node = rect('node-secret', {
      components: {
        ...rect('node-secret').components,
        transform: { x: Number.NaN, y: 0, width: 10, height: 10, rotation: 0 },
      },
    });
    let error: unknown;
    try {
      projectPostInsertEditNode(node);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe(
      'Invalid post-insert edit privacy projection',
    );
    expect((error as Error).message).not.toContain('node-secret');
  });

  it('counts exact changed families once while permitting one node to increment multiple categories', () => {
    const beforeNode = rect('root');
    const afterNode: BaseNode = {
      ...beforeNode,
      name: 'renamed',
      parentId: 'new-parent',
      components: {
        ...beforeNode.components,
        transform: { ...beforeNode.components.transform, x: 20 },
        fills: { fills: [{ type: 'solid' } as never] },
        componentProperties: {
          values: { title: 'raw-node-value-sentinel' },
        } as never,
        valueSources: {
          sources: { fills: { source: 'raw-variable-sentinel' } },
        },
      },
    };
    const result = summarizePostInsertEditNodeChanges(
      new Map([['root', beforeNode]]),
      new Map([['root', afterNode]]),
      new Set(['root']),
    );

    expect(result.nodeCounts).toEqual({
      added: 0,
      removed: 0,
      movedOrReparented: 1,
      changed: 1,
    });
    expect(result.categoryCounts).toEqual({
      content: 0,
      geometry: 1,
      layout: 1,
      style: 1,
      component: 1,
      variable: 1,
      metadata: 1,
    });
  });

  it('counts additions and removals without inventing arbitrary categories', () => {
    const before = new Map<string, BaseNode>([['removed', rect('removed')]]);
    const after = new Map<string, BaseNode>([['added', rect('added')]]);
    const result = summarizePostInsertEditNodeChanges(
      before,
      after,
      new Set(['removed', 'added']),
    );

    expect(result.nodeCounts).toEqual({
      added: 1,
      removed: 1,
      movedOrReparented: 0,
      changed: 0,
    });
    expect(Object.keys(result.categoryCounts)).toEqual([
      'content',
      'geometry',
      'layout',
      'style',
      'component',
      'variable',
      'metadata',
    ]);
  });
});
