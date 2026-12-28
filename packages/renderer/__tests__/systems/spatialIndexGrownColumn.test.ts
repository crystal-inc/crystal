import { afterEach, describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import { indexedGeometry } from './invariants/_indexedGeometry';

const hugging = (over: object = {}) => ({
  children: {
    clipContent: false,
    flexLayout: {
      ...DEFAULT_FLEX_LAYOUT,
      direction: 'vertical' as const,
      sizing: { horizontal: 'hug' as const, vertical: 'hug' as const },
      distribution: { mode: 'packed' as const, gap: 4 },
      ...over,
    },
  },
});

let scene: ReturnType<typeof indexedGeometry> | undefined;
afterEach(() => {
  scene?.close();
  scene = undefined;
});

function open(
  build: (
    add: (
      id: string,
      parent: string | null,
      transform: object,
      components?: object,
    ) => void,
  ) => void,
) {
  // An agent's edit is not this device's to finish: the size it derives stays private.
  const opened = (scene = indexedGeometry(false));
  const add = (
    id: string,
    parent: string | null,
    transform: object,
    components: object = {},
  ) =>
    opened.graph.addNode(
      { ...createNode('frame', { transform, ...components } as never), id },
      parent,
    );
  opened.graph.batchUpdate(() => build(add));
  opened.nextDirty();
  opened.frame(opened.allDirty());
  const settle = () => {
    for (let turn = 0; turn < 12; turn += 1) {
      const dirty = opened.nextDirty();
      if (dirty.isEmpty) return;
      opened.frame(dirty);
    }
  };
  settle();
  opened.takeWritten();
  return { ...opened, add, settle };
}

describe('the indexes when a container only grew', () => {
  it.each([20, 200])(
    'write what was added, not the %i cards already in the column',
    (cards) => {
      const { add, settle, takeWritten, held, rebuilt } = open((node) => {
        node('column', null, { x: 0, y: 0, width: 100, height: 10 }, hugging());
        for (let i = 0; i < cards; i += 1)
          node(`card-${i}`, 'column', { width: 80, height: 20 });
      });
      add('last', 'column', { width: 80, height: 20 });
      settle();
      expect(takeWritten()).toBeLessThan(10);
      expect(held()).toEqual(rebuilt());
    },
  );

  it('follow a container that grew in the frame that moved it to another board', () => {
    const { graph, add, settle, held, rebuilt } = open((node) => {
      node('a', null, { x: 0, y: 0, width: 400, height: 400 });
      node('b', null, { x: 700, y: 0, width: 400, height: 400 });
      node('column', 'a', { x: 0, y: 0, width: 10, height: 10 }, hugging());
      node('card', 'column', { width: 80, height: 20 });
    });
    graph.batchUpdate(() => {
      graph.moveNode('column', 'b');
      add('last', 'column', { width: 80, height: 20 });
    });
    settle();
    expect(held().spatial.card![0]).toBeGreaterThanOrEqual(700);
    expect(held()).toEqual(rebuilt());
  });

  it('follow a mirrored container that grew towards its origin', () => {
    const { graph, settle, held, rebuilt } = open((node) => {
      node(
        'board',
        null,
        { x: 0, y: 0, width: 300, height: 300 },
        hugging({
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
          alignment: { horizontal: 'end', vertical: 'start' },
        }),
      );
      node(
        'mirrored',
        'board',
        { width: 100, height: 20, flipHorizontal: true },
        hugging(),
      );
      node('first', 'mirrored', { width: 60, height: 20 });
      node('wide', 'mirrored', { width: 100, height: 20 });
    });
    graph.updateComponent('wide', 'transform', { width: 140 });
    settle();
    expect(held()).toEqual(rebuilt());
  });
});
