import { expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createNode } from '@repo/engine/nodes';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
import { captureScenePresentation } from '@/features/agent/ui/scene-presentation/captureScenePresentation';
import { createAgentSceneAnimation } from '@/features/agent/ui/scene-presentation/AgentSceneAnimation';

async function fixture() {
  const doc = await WorkspaceTesting.open({
    workspaceId: 'insert-reveal-policy',
  });
  const page = doc.getPages()[0]!;
  const graph = page.sceneGraph;
  graph.addNode({ ...createNode('frame'), id: 'existing-frame' });
  graph.addNode(
    { ...createNode('group'), id: 'existing-child' },
    'existing-frame',
  );
  const view = createPageCanvasSession(
    doc,
    page,
    {
      viewId: 'reveal',
      paneId: 'main',
      resource: { kind: 'canvas', key: 'reveal' },
    },
    () => true,
  );
  const capture = captureScenePresentation(view.session);
  const animation = createAgentSceneAnimation();
  return {
    graph,
    animation,
    add(id: string, parentId = 'existing-frame') {
      graph.addNode(
        {
          ...createNode('group', {
            transform: { x: 320, y: 0, width: 100, height: 100 },
          }),
          id,
        },
        parentId,
      );
    },
    present(ids: readonly string[]) {
      animation.accept(capture(ids), 0);
    },
    ready(id: string) {
      return animation.contentReadyAt(
        [id, ...graph.getAncestors(id).map((node) => node.id)],
        0,
      );
    },
    async close() {
      animation.clear();
      view.close();
      await doc.destroy();
    },
  };
}

it('reveals three highest new elements in order inside an existing frame', async () => {
  const f = await fixture();
  try {
    f.add('a');
    f.add('b');
    f.add('c');
    f.present(['c', 'b', 'a']);
    expect(f.ready('a')).toBe(0);
    expect(f.ready('b')).toBe(2000);
    // Presentation never postpones or mutates the canonical content seen by the agent.
    expect(f.graph.getNode('b')!.components.transform.x).toBe(320);
    expect(
      f.animation.sample(500).find((item) => item.nodeId === 'b')?.opacity,
    ).toBe(0);
  } finally {
    await f.close();
  }
});

it.each([
  { count: 2, expected: [0, 0] },
  { count: 3, expected: [0, 2000, 4000] },
  { count: 4, expected: [0, 2000, 4000, 6000] },
  { count: 5, expected: [0, 0, 0, 0, 0] },
  { count: 6, expected: [0, 0, 0, 0, 0, 0] },
])(
  'reveals $count direct children according to their own threshold',
  async ({ count, expected }) => {
    const f = await fixture();
    try {
      f.add('section');
      for (let index = 0; index < count; index++)
        f.add(`child-${index}`, 'section');
      f.present(['section']);
      expect(
        Array.from({ length: count }, (_, index) => f.ready(`child-${index}`)),
      ).toEqual(expected);
    } finally {
      await f.close();
    }
  },
);

it.each([
  { depth: 2, expected: [2000, 4000, 6000] },
  { depth: 3, expected: [2000, 4000, 6000] },
  { depth: 4, expected: [0, 0, 0] },
])(
  'limits child staggering at depth $depth relative to the insertion',
  async ({ depth, expected }) => {
    const f = await fixture();
    try {
      f.add('section');
      let parent = 'section';
      for (let level = 1; level < depth; level++) {
        const id = `wrapper-${level}`;
        f.add(id, parent);
        parent = id;
      }
      for (const id of ['a', 'b', 'c']) f.add(id, parent);
      f.present(['section']);
      expect(['a', 'b', 'c'].map((id) => f.ready(id))).toEqual(expected);
    } finally {
      await f.close();
    }
  },
);

it('finishes section A and its direct children before section B and its direct children', async () => {
  const f = await fixture();
  try {
    for (const section of ['a', 'b', 'c']) {
      f.add(section);
      for (const child of section === 'c' ? [] : ['1', '2', '3'])
        f.add(`${section}-${child}`, section);
    }
    f.present(['c', 'b', 'a']);
    expect(
      ['a', 'a-1', 'a-2', 'a-3', 'b', 'b-1', 'b-2', 'b-3'].map((id) =>
        f.ready(id),
      ),
    ).toEqual([0, 2000, 4000, 6000, 8000, 10000, 12000, 14000]);
    expect(
      f.animation
        .sample(500)
        .filter((item) => item.opacity === 0)
        .map((item) => item.nodeId),
    ).toEqual(['a-1', 'a-2', 'a-3', 'b', 'b-1', 'b-2', 'b-3', 'c']);
  } finally {
    await f.close();
  }
});

it('keeps existing content visible when it is moved into a newly inserted container', async () => {
  const f = await fixture();
  try {
    f.add('a');
    f.add('b');
    f.graph.moveNode('existing-child', 'b');
    for (const id of ['b-1', 'b-2', 'b-3']) f.add(id, 'b');
    f.present(['a', 'b']);
    expect(f.ready('existing-child')).toBe(0);
    expect(f.animation.sample(500).some((item) => item.nodeId === 'b')).toBe(
      false,
    );
    expect(f.ready('b-3')).toBe(6000);
  } finally {
    await f.close();
  }
});

it('finishes nested descendants of section A before starting section B', async () => {
  const f = await fixture();
  try {
    f.add('a');
    f.add('a-wrapper', 'a');
    f.add('a-inner', 'a-wrapper');
    for (const id of ['1', '2', '3']) f.add(`a-${id}`, 'a-inner');
    f.add('b');
    f.add('c');
    f.present(['c', 'b', 'a']);
    expect(
      ['a', 'a-wrapper', 'a-inner', 'a-1', 'a-2', 'a-3', 'b'].map((id) =>
        f.ready(id),
      ),
    ).toEqual([0, 0, 0, 2000, 4000, 6000, 8000]);
  } finally {
    await f.close();
  }
});

it.each([2, 3, 4, 5, 6])(
  'reveals %i inserted roots with only three or four staggered',
  async (count) => {
    const f = await fixture();
    try {
      const ids = Array.from({ length: count }, (_, index) => `root-${index}`);
      for (const id of ids) f.add(id);
      f.present(ids);
      expect(ids.map((id) => f.ready(id))).toEqual(
        ids.map((_, index) => (count === 3 || count === 4 ? index * 2000 : 0)),
      );
    } finally {
      await f.close();
    }
  },
);

it.each(['roots', 'children'])(
  'reveals oversized %s and their nested groups together',
  async (level) => {
    const f = await fixture();
    try {
      if (level === 'children') f.add('section');
      const ids = Array.from({ length: 5 }, (_, index) => `item-${index}`);
      for (const id of ids) {
        f.add(id, level === 'children' ? 'section' : 'existing-frame');
        for (const suffix of ['a', 'b', 'c']) f.add(`${id}-${suffix}`, id);
      }
      f.present(level === 'children' ? ['section'] : ids);
      expect(
        ids
          .flatMap((id) => [
            id,
            ...['a', 'b', 'c'].map((suffix) => `${id}-${suffix}`),
          ])
          .map((id) => f.ready(id)),
      ).toEqual(Array(20).fill(0));
    } finally {
      await f.close();
    }
  },
);

it('keeps existing content visible within an oversized inserted group', async () => {
  const f = await fixture();
  try {
    const ids = ['a', 'b', 'c', 'd', 'e'];
    for (const id of ids) f.add(id);
    f.graph.moveNode('existing-child', 'b');
    for (const id of ['b-1', 'b-2', 'b-3']) f.add(id, 'b');
    f.present(ids);
    expect(f.ready('existing-child')).toBe(0);
    expect(
      ['a', 'b-1', 'b-2', 'b-3', 'c', 'd', 'e'].map((id) => f.ready(id)),
    ).toEqual(Array(7).fill(0));
    expect(f.animation.sample(500).some((item) => item.nodeId === 'b')).toBe(
      false,
    );
  } finally {
    await f.close();
  }
});

it('reveals two roots together while retaining their nested three-child sequence', async () => {
  const f = await fixture();
  try {
    f.add('a');
    f.add('b');
    for (const id of ['a-1', 'a-2', 'a-3']) f.add(id, 'a');
    f.present(['a', 'b']);
    expect(['a', 'b', 'a-1', 'a-2', 'a-3'].map((id) => f.ready(id))).toEqual([
      0, 0, 2000, 4000, 6000,
    ]);
  } finally {
    await f.close();
  }
});
