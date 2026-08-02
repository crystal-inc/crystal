import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_TEXT_CREATION_PROPERTIES,
  buildTextDocFragment,
  type BaseNode,
  type TextCreationProperties,
} from '@repo/engine/nodes';
import { createTestNode } from '@repo/engine/testing';
import {
  captureTextCreationProperties,
  type TextCreationPropertiesCaptureTarget,
} from '@/features/editor/core/text-creation-properties/captureTextCreationProperties';

function textNode(
  id: string,
  firstSize: number,
  secondSize = firstSize,
): BaseNode {
  const node = createTestNode('text');
  const text = node.components.text;
  if (!text) throw new Error('text component missing');

  const run = (value: string, fontSize: number) => ({
    text: value,
    marks: [
      {
        type: 'fontSize',
        attrs: { value: fontSize, variableRef: null },
      },
    ],
  });

  return {
    ...node,
    id,
    components: {
      ...node.components,
      text: {
        ...text,
        doc: buildTextDocFragment([
          { runs: [run('a', firstSize), run('b', secondSize)] },
        ]),
      },
    },
  };
}

function unresolvableTextNode(id: string): BaseNode {
  const node = createTestNode('text');
  const text = node.components.text;
  if (!text) throw new Error('text component missing');

  return {
    ...node,
    id,
    components: {
      ...node.components,
      text: {
        ...text,
        doc: buildTextDocFragment([
          {
            runs: [
              {
                text: 'invalid',
                marks: [
                  {
                    type: 'lineHeight',
                    attrs: {
                      value: { unit: 'px', value: -1 },
                      variableRef: null,
                    },
                  },
                ],
              },
            ],
          },
        ]),
      },
    },
  };
}

function target(): {
  readonly port: TextCreationPropertiesCaptureTarget;
  readonly capture: ReturnType<
    typeof vi.fn<(type: 'text', value: TextCreationProperties) => boolean>
  >;
} {
  const capture = vi.fn<
    (type: 'text', value: TextCreationProperties) => boolean
  >(() => true);
  return { port: { capture }, capture };
}

describe('captureTextCreationProperties', () => {
  it('stores one complete snapshot only when resolution succeeds', () => {
    const captureTarget = target();

    const result = captureTextCreationProperties(
      { nodes: [textNode('text', 30)] },
      captureTarget.port,
    );

    const expected = {
      ...DEFAULT_TEXT_CREATION_PROPERTIES,
      fontSize: 30,
    };
    expect(result).toEqual({
      status: 'resolved',
      value: expected,
    });
    expect(captureTarget.capture).toHaveBeenCalledOnce();
    expect(captureTarget.capture).toHaveBeenCalledWith('text', expected);
  });

  it.each([
    {
      name: 'mixed text',
      nodes: [textNode('mixed', 30, 12)],
      status: 'mixed',
    },
    {
      name: 'non-text selection',
      nodes: [
        {
          ...createTestNode('rect'),
          id: 'rectangle',
        },
      ],
      status: 'unsupported',
    },
    {
      name: 'unresolvable text',
      nodes: [unresolvableTextNode('invalid')],
      status: 'unresolvable',
    },
  ])('keeps the previous snapshot for $name', ({ nodes, status }) => {
    const captureTarget = target();

    const result = captureTextCreationProperties({ nodes }, captureTarget.port);

    expect(result.status).toBe(status);
    expect(captureTarget.capture).not.toHaveBeenCalled();
  });
});
