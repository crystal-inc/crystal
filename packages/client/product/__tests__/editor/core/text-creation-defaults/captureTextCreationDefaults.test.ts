import { describe, expect, it, vi } from 'vitest';
import {
  buildTextDocFragment,
  createNode,
  type BaseNode,
  type TextCreationDefaults,
} from '@repo/engine/nodes';
import {
  captureTextCreationDefaults,
  type TextCreationDefaultsCaptureTarget,
} from '@/features/editor/core/text-creation-defaults/captureTextCreationDefaults';

function textNode(
  id: string,
  firstSize: number,
  secondSize = firstSize,
): BaseNode {
  const node = createNode('text', {
    transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
  });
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

function target(): {
  readonly port: TextCreationDefaultsCaptureTarget;
  readonly capture: ReturnType<typeof vi.fn<(value: TextCreationDefaults) => boolean>>;
} {
  const capture = vi.fn<(value: TextCreationDefaults) => boolean>(() => true);
  return { port: { capture }, capture };
}

describe('captureTextCreationDefaults', () => {
  it('stores one complete snapshot only when resolution succeeds', () => {
    const captureTarget = target();

    const result = captureTextCreationDefaults(
      { nodes: [textNode('text', 30)] },
      captureTarget.port,
    );

    expect(result).toEqual({
      status: 'resolved',
      value: expect.objectContaining({ fontSize: 30 }),
    });
    expect(captureTarget.capture).toHaveBeenCalledOnce();
    expect(captureTarget.capture).toHaveBeenCalledWith(
      expect.objectContaining({ fontSize: 30 }),
    );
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
          ...createNode('rect', {
            transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
          }),
          id: 'rectangle',
        },
      ],
      status: 'not-text',
    },
  ])('keeps the previous snapshot for $name', ({ nodes, status }) => {
    const captureTarget = target();

    const result = captureTextCreationDefaults(
      { nodes },
      captureTarget.port,
    );

    expect(result.status).toBe(status);
    expect(captureTarget.capture).not.toHaveBeenCalled();
  });
});
