import { expect, it, vi } from 'vitest';
import * as format from '@repo/crystal-format';
import { createRetainedGeometryScene } from '@/features/agent/local/editor-requests/retainedGeometryScene';
import {
  buildRasterScene,
  prepareRasterSceneScope,
} from '@repo/design-render/rasterScene';
import { WorkspaceDoc } from '@repo/workspace';
import {
  createIsolatedGeometrySession,
  measureIsolatedGeometry,
  type LocalGeometryRequest,
} from '@/features/agent/local/editor-requests/measureIsolatedGeometry';
import { crystalPage, fixedGlyphProvider } from './_fixtures';

const fontContext = {
  provider: fixedGlyphProvider,
  fonts: { faces: [], missing: [] },
};
const deps = { loadFonts: async () => fontContext };
const request = (crystal: string): LocalGeometryRequest => ({
  op: 'geometry',
  documentId: 'one',
  rootIds: ['root'],
  crystal,
});

/** Use a helper-exported scope, including the importer's default attributes. */
async function exported(body: string, rootIds = ['root']) {
  const input = { ...request(crystalPage(body)), rootIds };
  const built = await buildRasterScene(
    format.parse(input.crystal, { mode: 'strict' }).doc,
    {
      rootIds: input.rootIds,
      maxNodes: 20,
    },
  );
  if (!built.ok) throw new Error('Invalid fixture scene');
  try {
    return format.print(
      format.fromWorkspaceRenderScope(built.scene.workspace, input),
    );
  } finally {
    await built.scene.dispose();
  }
}

it('updates unique sparse edits in one workspace and rebinds fonts on identical input', async () => {
  const initial = await exported(
    '<Frame id="root" w={90} h={70}><Rect id="shape" w={31} h={23}/><Text id="label" autoResize="auto-width">A</Text></Frame>',
  );
  const inputs = [31, 35, 46].map((w) =>
    request(initial.replace('w={31}', 'w={' + w + '}')),
  );
  const expected = await Promise.all(
    inputs.map((input) => measureIsolatedGeometry(input, deps)),
  );
  const create = vi.spyOn(WorkspaceDoc, 'createEphemeral');
  const session = createIsolatedGeometrySession();
  try {
    for (const [index, input] of inputs.entries()) {
      expect(await session.measure(input, deps)).toEqual(expected[index]);
      expect(new Map(expected[index].boxes).get('shape')?.width).toBe(
        [31, 35, 46][index],
      );
    }
    const other = await session.measure(inputs[2], {
      loadFonts: async () => ({
        fonts: fontContext.fonts,
        provider: {
          ...fixedGlyphProvider,
          measureText: (request) => ({
            ...fixedGlyphProvider.measureText(request),
            logicalSize: { width: 77, height: 35 },
          }),
        },
      }),
    });
    expect(other.textExtents).toEqual([['label', { width: 77, height: 35 }]]);
    expect(create).toHaveBeenCalledOnce();
  } finally {
    await session.dispose();
    create.mockRestore();
  }
});

it('keeps independent boards across alternating inserts and measures exactly the requested fonts and paint order', async () => {
  const sequence = [
    { rootIds: ['poster', 'root'], inserts: 0 },
    { rootIds: ['poster'], inserts: 1 },
    { rootIds: ['root'], inserts: 2 },
    { rootIds: ['poster'], inserts: 2 },
    { rootIds: ['root', 'poster'], inserts: 2 },
  ];
  const inputs = await Promise.all(
    sequence.map(async ({ rootIds, inserts }) => {
      const body =
        '<Frame id="root"><Text id="label"><span family="One">Q</span></Text><Text id="subtitle"><span family="Two">P</span></Text>' +
        (inserts > 1 ? '<Rect id="b"/>' : '') +
        '</Frame><Frame id="poster">' +
        (inserts > 0 ? '<Rect id="a"/>' : '') +
        '</Frame>';
      return { ...request(await exported(body, rootIds)), rootIds };
    }),
  );
  const loadFonts = vi.fn(
    async (_usages: readonly { family: string }[]) => fontContext,
  );
  const fresh = await Promise.all(
    inputs.map((input) => measureIsolatedGeometry(input, deps)),
  );
  const session = createIsolatedGeometrySession();
  const create = vi.spyOn(WorkspaceDoc, 'createEphemeral');
  try {
    for (const [i, input] of inputs.entries()) {
      loadFonts.mockClear();
      expect(await session.measure(input, { loadFonts })).toEqual(fresh[i]);
      expect(loadFonts).toHaveBeenCalledTimes(
        input.rootIds.includes('root') ? 1 : 0,
      );
      if (input.rootIds.includes('root')) {
        expect(loadFonts.mock.calls[0][0].map((usage) => usage.family)).toEqual(
          ['One', 'Two'],
        );
      }
    }
    expect(create).toHaveBeenCalledOnce();
  } finally {
    await session.dispose();
    create.mockRestore();
  }
});

it('bounds all resident islands even when the requested board fits the node limit', async () => {
  const before = '<Frame id="root"/><Frame id="poster"/>';
  const after =
    '<Frame id="root"/><Frame id="poster"><Rect id="accent"/></Frame>';
  const prepare = async (body: string, rootIds: string[]) =>
    prepareRasterSceneScope(
      format.parse(await exported(body, rootIds), { mode: 'strict' }).doc,
      { rootIds },
    );
  const inputs = [
    await prepare(before, ['root', 'poster']),
    await prepare(after, ['poster']),
  ];
  const scenes = createRetainedGeometryScene();
  const create = vi.spyOn(WorkspaceDoc, 'createEphemeral');
  try {
    for (const input of inputs) {
      const size = await scenes.read(
        'file',
        input,
        2,
        format.print(input.document).length,
        async (result) => result.ok && result.scene.graph.getAllNodes().size,
      );
      expect(size).toBe(2);
    }
    expect(create).toHaveBeenCalledTimes(2);
  } finally {
    await scenes.dispose();
    create.mockRestore();
  }
});

it('releases accumulated source payloads even below the node and write limits', async () => {
  const crystal = await exported(
    '<Frame id="root"><Rect id="shape" w={31}/></Frame>',
  );
  const scenes = createRetainedGeometryScene(crystal.length * 2);
  const create = vi.spyOn(WorkspaceDoc, 'createEphemeral');
  try {
    for (const [i, width] of [31, 32, 32, 33].entries()) {
      const text = crystal.replace('w={31}', 'w={' + width + '}');
      const scope = prepareRasterSceneScope(
        format.parse(text, { mode: 'strict' }).doc,
        { rootIds: ['root'] },
      );
      expect(
        await scenes.read(
          'file',
          scope,
          2000,
          text.length,
          async (result) =>
            result.ok &&
            result.scene.graph.getNode('shape')?.components.transform.width,
        ),
      ).toBe(width);
      expect(create).toHaveBeenCalledTimes(i === 3 ? 2 : 1);
    }
  } finally {
    await scenes.dispose();
    create.mockRestore();
  }
});

it('rebuilds for changes to source text, Token context, master geometry, order, and document identity', async () => {
  const source = (step: number) => {
    const shape = '<Rect id="shape" w={' + (30 + step) + '} h={12}/>';
    const label =
      '<Text id="label" autoResize="auto-width">' +
      (step ? 'New' : 'Old') +
      '</Text>';
    return (
      '<Crystal><Tokens id="tokens" name="Tokens">space.base: spacing = "' +
      (step >= 2 ? 30 : 8) +
      '"</Tokens><Page id="p" name="Home">' +
      '<ComponentSet id="set" axes={[]} defaultVariant="v"><Variant id="v" variant={{}}><Rect id="child" w={' +
      (step >= 3 ? 11 : 10) +
      '} h={7}/></Variant></ComponentSet>' +
      '<Frame id="root" layout="row" gap={8} bind={{"layout:gap":{"source":"{space.base}"}}}>' +
      (step >= 4 ? label + shape : shape + label) +
      '<Instance id="instance" of="v" ofSet="set"/></Frame></Page></Crystal>'
    );
  };
  const inputs = [0, 1, 2, 3, 4].map((step) => request(source(step)));
  inputs.push({ ...inputs[4], documentId: 'other' });
  const expected = await Promise.all(
    inputs.map((input) => measureIsolatedGeometry(input, deps)),
  );
  const create = vi.spyOn(WorkspaceDoc, 'createEphemeral');
  const session = createIsolatedGeometrySession();
  try {
    for (const [index, input] of inputs.entries()) {
      expect(await session.measure(input, deps)).toEqual(expected[index]);
      expect(create).toHaveBeenCalledTimes(index + 1);
    }
  } finally {
    await session.dispose();
    create.mockRestore();
  }
});

function barrier() {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

it('isolates requests awaiting fonts and releases superseded or disposed scenes after their readers finish', async () => {
  const session = createIsolatedGeometrySession();
  const first = request(
    crystalPage('<Text id="root" autoResize="auto-width">First</Text>'),
  );
  const next = request(crystalPage('<Rect id="root" w={40} h={13}/>'));
  const waiting = barrier(),
    release = barrier();
  const destroy = vi.spyOn(WorkspaceDoc.prototype, 'destroy');
  try {
    const old = session.measure(first, {
      loadFonts: async () => {
        waiting.open();
        await release.promise;
        return fontContext;
      },
    });
    await waiting.promise;
    const latest = await session.measure(next, deps);
    expect(latest.boxes[0][1].width).toBe(40);
    expect(destroy).not.toHaveBeenCalled();
    await session.dispose();
    expect(destroy).toHaveBeenCalledTimes(1);
    release.open();
    expect((await old).textExtents).toEqual([
      ['root', { width: 50, height: 20 }],
    ]);
    expect(destroy).toHaveBeenCalledTimes(2);
    await expect(session.measure(next, deps)).rejects.toThrow('disposed');
  } finally {
    release.open();
    await session.dispose();
    destroy.mockRestore();
  }
});

it('discards the borrowed scene on a failed font load and preserves empty and oversized outcomes', async () => {
  const session = createIsolatedGeometrySession();
  const input = request(crystalPage('<Text id="root">Sample</Text>'));
  const create = vi.spyOn(WorkspaceDoc, 'createEphemeral');
  const destroy = vi.spyOn(WorkspaceDoc.prototype, 'destroy');
  try {
    await session.measure(input, deps);
    const error = new Error('font unavailable');
    await expect(
      session.measure(input, {
        loadFonts: async () => {
          throw error;
        },
      }),
    ).rejects.toBe(error);
    expect(destroy).toHaveBeenCalledOnce();
    await session.measure(input, deps);
    expect(create).toHaveBeenCalledTimes(2);
    expect(
      (await session.measure({ ...input, rootIds: ['missing'] }, deps))
        .diagnostics,
    ).toEqual(['empty-scope']);
    const children = Array.from(
      { length: 2000 },
      (_, i) => '<Rect id="s' + i + '"/>',
    ).join('');
    await expect(
      session.measure(
        request(crystalPage('<Frame id="root">' + children + '</Frame>')),
        deps,
      ),
    ).rejects.toMatchObject({ code: 'too-large' });
    expect(destroy).toHaveBeenCalledTimes(2);
  } finally {
    await session.dispose();
    create.mockRestore();
    destroy.mockRestore();
  }
});

it('bounds accumulated scratch edits and drops a failed incremental patch before rebuilding', async () => {
  const source = await exported('<Rect id="root" w={31} h={23}/>');
  const scenes = createRetainedGeometryScene();
  const create = vi.spyOn(WorkspaceDoc, 'createEphemeral');
  const apply = vi.spyOn(format, 'applyPatch');
  const read = (width: number) => {
    const input = request(source.replace('w={31}', 'w={' + width + '}'));
    const scope = prepareRasterSceneScope(
      format.parse(input.crystal, { mode: 'strict' }).doc,
      input,
    );
    return scenes.read(
      input.documentId,
      scope,
      2,
      input.crystal.length,
      async (built) => {
        if (!built.ok) throw new Error(built.reason);
        return built.scene.graph.getNode('root')?.components.transform.width;
      },
    );
  };
  try {
    for (const width of [31, 32, 33]) expect(await read(width)).toBe(width);
    expect(create).toHaveBeenCalledOnce();
    expect(await read(34)).toBe(34);
    expect(create).toHaveBeenCalledTimes(2);
    apply.mockRejectedValueOnce(
      new Error('failed to update scratch workspace'),
    );
    expect(await read(35)).toBe(35);
    expect(create).toHaveBeenCalledTimes(3);
  } finally {
    await scenes.dispose();
    apply.mockRestore();
    create.mockRestore();
  }
});

it('certifies an ordinary text edit from the nodes it touched, without re-projecting the scope', async () => {
  const initial = await exported(
    '<Frame id="root" w={90} h={70}><Rect id="shape" w={31} h={23}/><Text id="label" autoResize="auto-width">Before</Text></Frame>',
  );
  const inputs = [initial, initial.replace('>Before<', '>After edit<')].map(
    request,
  );
  const expected = await Promise.all(
    inputs.map((input) => measureIsolatedGeometry(input, deps)),
  );
  const session = createIsolatedGeometrySession();
  const create = vi.spyOn(WorkspaceDoc, 'createEphemeral');
  const project = vi.spyOn(format, 'fromUnambiguousWorkspaceRenderScope');
  try {
    expect(await session.measure(inputs[0], deps)).toEqual(expected[0]);
    project.mockClear();
    expect(await session.measure(inputs[1], deps)).toEqual(expected[1]);
    expect(project).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledOnce();
  } finally {
    await session.dispose();
    create.mockRestore();
    project.mockRestore();
  }
});

it('re-measures retained text only when the measuring provider changes', async () => {
  const input = request(
    await exported(
      '<Frame id="root"><Text id="label" autoResize="auto-width">Kept</Text></Frame>',
    ),
  );
  const measureText = vi.fn(fixedGlyphProvider.measureText);
  const provider = { ...fixedGlyphProvider, measureText };
  const loadFonts = async () => ({ provider, fonts: fontContext.fonts });
  const session = createIsolatedGeometrySession();
  try {
    await session.measure(input, { loadFonts });
    const first = measureText.mock.calls.length;
    expect(first).toBeGreaterThan(0);
    await session.measure(input, { loadFonts });
    expect(measureText).toHaveBeenCalledTimes(first);
    await session.measure(input, {
      loadFonts: async () => ({
        provider: { ...provider },
        fonts: fontContext.fonts,
      }),
    });
    expect(measureText).toHaveBeenCalledTimes(first * 2);
  } finally {
    await session.dispose();
  }
});

it.each([
  {
    rootIds: [],
    before: '<Frame id="a"><Rect id="b"/></Frame>',
    after: '<Frame id="a"/><Rect id="b"/>',
  },
  {
    rootIds: ['a', 'b'],
    before: '<Frame id="a"/><Frame id="b"/>',
    after: '<Frame id="b"/><Frame id="a"/>',
  },
  {
    rootIds: ['a', 'b'],
    before: '<Frame id="root"><Rect id="a"/><Rect id="b"/></Frame>',
    after: '<Frame id="root"><Rect id="b"/><Rect id="a"/></Frame>',
  },
])(
  'measures current page membership and paint order after editing $before',
  async ({ rootIds, before, after }) => {
    const session = createIsolatedGeometrySession();
    try {
      for (const body of [before, after]) {
        const input = { ...request(await exported(body, rootIds)), rootIds };
        expect(await session.measure(input, deps)).toEqual(
          await measureIsolatedGeometry(input, deps),
        );
      }
    } finally {
      await session.dispose();
    }
  },
);
