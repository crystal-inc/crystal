import { afterEach, describe, expect, it } from 'vitest';
import { resolvePinnedTextRange } from '@repo/engine/nodes';
import { parseBindingTargetKey } from '@repo/engine/tokens';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import type { CrystalPatchOp } from '../../src/diff/patch';
import { diff } from '../../src/diff/diff';
import { parse } from '../../src/text/parse';
import { printSubtree } from '../../src/text/print';
import { applyPatch } from '../../src/scene/applyPatch';
import { fromWorkspace } from '../../src/scene/fromWorkspace';

let doc: WorkspaceDoc;
let sequence = 0;
afterEach(async () => {
  await doc?.destroy();
});

async function seed(
  tokens: string,
  nodes: string,
  themes = '',
  backend?: 'yjs' | 'compact',
) {
  doc = await WorkspaceTesting.open({
    workspaceId: `token-refresh-${sequence++}`,
    ...(backend ? { backend } : {}),
  });
  const parsed = parse(
    `<Crystal version="1">${tokens}${themes}<Page id="p" name="Page">${nodes}</Page></Crystal>`,
    { mode: 'strict' },
  );
  expect(parsed.diagnostics).toEqual([]);
  expect(
    (
      await applyPatch(doc, diff(fromWorkspace(doc), parsed.doc), {
        label: 'Seed',
      })
    ).rejected,
  ).toEqual([]);
}
const card = (id: string, path: string) =>
  `<Frame id="${id}" x={0} y={0} w={200} h={100} fill={[]} layout="column" gap={16} bind={{"layout:gap":{"source":"{${path}}"}}} />`;
const token = (setId: string, source: string): CrystalPatchOp => ({
  op: 'token',
  action: 'set',
  setId,
  token: {
    path: 'space.base',
    type: 'spacing',
    value: { type: 'spacing', source },
  },
});
const gap = (id: string) => fromWorkspace(doc).nodes.get(id)?.attrs.gap;

it('updates dependent expressions together with their token, including undo and redo', async () => {
  await seed(
    '<Tokens id="base" name="Base">space.base: spacing = "8"\nspace.section: spacing = "{space.base} * 2"</Tokens>',
    card('card', 'space.section'),
  );
  expect(gap('card')).toBe(16);
  expect(
    (await applyPatch(doc, [token('base', '16')], { label: 'Change spacing' }))
      .rejected,
  ).toEqual([]);
  expect(gap('card')).toBe(32);
  expect(doc.undo.peekUndoLabel()).toBe('Change spacing');
  doc.undo.undo();
  expect(gap('card')).toBe(16);
  expect(
    fromWorkspace(doc).tokenSets[0]?.tokens.find(
      (item) => item.path === 'space.base',
    )?.value,
  ).toEqual({ type: 'spacing', source: '8' });
  doc.undo.redo();
  expect(gap('card')).toBe(32);
});

it("keeps a bound height through an agent's echo, and resolves one on a new element", async () => {
  await seed(
    '<Tokens id="base" name="Base">size.row: sizing = "56"</Tokens>',
    `<Frame id="card" x={0} y={0} w={200} h={100}><Rect id="bar" x={0} y={0} w={10} h={56} bind={{"transform:height":{"source":"{size.row}"}}} /></Frame>`,
  );
  const before = fromWorkspace(doc);
  const shown = printSubtree(before, 'card', '', {
    agentSyntax: 'css',
    inlineReferences: true,
  });
  expect(shown).toContain("h='{size.row}'");
  const read = parse(
    `${shown.replace('</Frame>', '')}<Rect id="new" x={20} y={0} w={10} h="{size.row}" /></Frame>`,
    {
      mode: 'strict',
      dialect: 'agent',
      fragment: { pageId: 'p', parentId: null },
      sourceDocuments: [before],
    },
  );
  expect(read.diagnostics).toEqual([]);
  const patch = diff(before, {
    ...before,
    nodes: read.doc.nodes,
    childOrder: read.doc.childOrder,
  });
  // The echo of `card` and `bar` is no change: only the new element is written.
  expect(patch.map((op) => op.op)).toEqual(['add']);
  expect(
    (
      await applyPatch(doc, patch, {
        label: 'Echo',
        authority: { kind: 'agent' },
      })
    ).rejected,
  ).toEqual([]);
  const after = fromWorkspace(doc);
  for (const id of ['bar', 'new'])
    expect(after.nodes.get(id)?.attrs).toMatchObject({
      h: 56,
      bind: { 'transform:height': { source: '{size.row}' } },
    });
});

describe('an agent binds w and h to a Token', () => {
  const at = (x: number, y: number) =>
    `{"x":${x},"y":${y},"handleIn":null,"handleOut":null,"vertexType":"straight"}`;
  const line = (id: string, size: string) =>
    `<Path id="${id}" x={0} y={0} ${size} subPaths={[{"closed":false,"vertices":[${at(2, 2)},${at(12, 12)}]}]} />`;
  const plain = (size: number) => `w={${size}} h={${size}}`;
  const bound = `w='{size.a}' h='{size.a}'`;

  /** What an agent's write of these elements' own attributes makes of the document. */
  async function write(text: string) {
    const before = fromWorkspace(doc);
    const read = parse(text, {
      mode: 'strict',
      dialect: 'agent',
      fragment: { pageId: 'p', parentId: null },
      sourceDocuments: [before],
    });
    expect(read.diagnostics).toEqual([]);
    const patch = diff(before, {
      ...before,
      nodes: new Map([...before.nodes, ...read.doc.nodes]),
    });
    const result = await applyPatch(doc, patch, {
      label: 'Agent',
      authority: { kind: 'agent' },
    });
    expect(result.rejected).toEqual([]);
    return patch;
  }
  const shown = (id: string) =>
    printSubtree(fromWorkspace(doc), id, '', {
      agentSyntax: 'css',
      inlineReferences: true,
    });
  const attrs = (id: string) => fromWorkspace(doc).nodes.get(id)!.attrs;
  const ends = (id: string) =>
    (
      attrs(id).subPaths as unknown as {
        vertices: { x: number; y: number }[];
      }[]
    )[0]!.vertices.map(({ x, y }) => [x, y]);

  it('scales a Path with its box, and back when a number replaces the Token', async () => {
    await seed(
      '<Tokens id="base" name="Base">size.a: sizing = "56"</Tokens>',
      line('glyph', plain(14)),
    );
    await write(shown('glyph').replace(plain(14), bound));
    expect(attrs('glyph')).toMatchObject({
      w: 56,
      h: 56,
      bind: {
        'transform:width': { source: '{size.a}' },
        'transform:height': { source: '{size.a}' },
      },
    });
    expect(ends('glyph')).toEqual([
      [8, 8],
      [48, 48],
    ]);
    expect(shown('glyph')).toContain(bound);
    expect(await write(shown('glyph'))).toEqual([]);
    await write(shown('glyph').replace(bound, plain(28)));
    expect(attrs('glyph')).not.toHaveProperty('bind');
    expect(ends('glyph')).toEqual([
      [4, 4],
      [24, 24],
    ]);
  });

  it('binds beside a Token whose value its type cannot read', async () => {
    await seed(
      '<Tokens id="base" name="Base">size.a: sizing = "56"\nsize.odd: sizing = "12pt"</Tokens>',
      line('glyph', plain(14)),
    );
    await write(shown('glyph').replace(plain(14), bound));
    expect(attrs('glyph')).toMatchObject({ w: 56, h: 56 });
    expect(shown('glyph')).toContain(bound);
  });

  it('scales what a Group holds with its box', async () => {
    await seed(
      '<Tokens id="base" name="Base">size.a: sizing = "56"</Tokens>',
      `<Group id="icon" x={5} y={5} ${plain(14)}>${line('stroke', plain(14))}<Rect id="dot" x={7} y={0} w={7} h={7} /></Group>`,
    );
    const icon = `<Group id="icon" x={5} y={5} ${bound} />`;
    await write(icon);
    expect(attrs('icon')).toMatchObject({ x: 5, y: 5, w: 56, h: 56 });
    expect(attrs('stroke')).toMatchObject({ x: 0, y: 0, w: 56, h: 56 });
    expect(ends('stroke')).toEqual([
      [8, 8],
      [48, 48],
    ]);
    expect(attrs('dot')).toMatchObject({ x: 28, y: 0, w: 28, h: 28 });
    expect(await write(shown('icon'))).toEqual([]);
  });
});

it('resolves the fallback set after a status change or set removal', async () => {
  await seed(
    '<Tokens id="base" name="Base">space.base: spacing = "8"</Tokens><Tokens id="brand" name="Brand">space.base: spacing = "24"</Tokens>',
    card('card', 'space.base'),
  );
  expect(gap('card')).toBe(24);
  await applyPatch(
    doc,
    [{ op: 'tokenSet', action: 'update', id: 'brand', status: 'disabled' }],
    { label: 'Disable' },
  );
  expect(gap('card')).toBe(8);
  await applyPatch(
    doc,
    [{ op: 'tokenSet', action: 'update', id: 'brand', status: 'enabled' }],
    { label: 'Enable' },
  );
  expect(gap('card')).toBe(24);
  await applyPatch(doc, [{ op: 'tokenSet', action: 'remove', id: 'brand' }], {
    label: 'Remove',
  });
  expect(gap('card')).toBe(8);
});

it('keeps the last valid value for a missing token and resolves it when restored', async () => {
  await seed(
    '<Tokens id="base" name="Base">space.base: spacing = "8"</Tokens>',
    card('card', 'space.base'),
  );
  await applyPatch(
    doc,
    [{ op: 'token', action: 'remove', setId: 'base', path: 'space.base' }],
    { label: 'Remove token' },
  );
  expect(gap('card')).toBe(8);
  expect(doc.propertySourceDiagnostics.getAll()).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ code: 'missing-reference' }),
    ]),
  );
  await applyPatch(doc, [token('base', '20')], { label: 'Restore token' });
  expect(gap('card')).toBe(20);
  expect(doc.propertySourceDiagnostics.getAll()).toEqual([]);
});

it('preserves local theme inheritance while updating shared paths', async () => {
  const sets =
    '<Tokens id="base" name="Base">space.base: spacing = "8"</Tokens><Tokens id="dark" name="Dark" status="disabled">space.base: spacing = "24"</Tokens>';
  const themes =
    '<Themes><ThemeGroup id="mode" name="Mode" active="light"><Theme id="light" name="Light" sets={{"base":"enabled"}} /><Theme id="dark-mode" name="Dark" sets={{"base":"enabled","dark":"enabled"}} /></ThemeGroup></Themes>';
  await seed(
    sets,
    card('light', 'space.base') +
      '<Frame id="local" x={0} y={200} w={200} h={100} themes={{"mode":"dark-mode"}}>' +
      card('dark-child', 'space.base') +
      '</Frame>',
    themes,
  );
  expect(gap('light')).toBe(8);
  expect(gap('dark-child')).toBe(24);
  await applyPatch(doc, [token('base', '12'), token('dark', '32')], {
    label: 'Update both palettes',
  });
  expect(gap('light')).toBe(12);
  expect(gap('dark-child')).toBe(32);
});

it('re-evaluates rem values when the base font size changes', async () => {
  await seed(
    '<Tokens id="base" name="Base">space.base: spacing = "1rem"</Tokens>',
    card('card', 'space.base'),
  );
  await applyPatch(doc, [{ op: 'baseFontSize', value: 32 }], {
    label: 'Base font size',
  });
  expect(gap('card')).toBe(32);
});

it('rejects only the op that declared an unsupported binding and applies the rest of the patch', async () => {
  doc = await WorkspaceTesting.open({
    workspaceId: `token-refresh-${sequence++}`,
  });
  const before = fromWorkspace(doc);
  const parsed = parse(
    '<Crystal version="1"><Tokens id="system" name="System">ink: color = "#111111"</Tokens><Page id="p" name="Page"><Text id="copy" x={0} y={0} w={200} h={24} fill="#111111" bind={{"fill:missing:paint":{"source":"{ink}"}}}><span family="Inter" size={16}>Navigation</span></Text><Rect id="plain" x={0} y={40} w={20} h={20} /></Page></Crystal>',
    { mode: 'strict' },
  );
  expect(parsed.diagnostics).toEqual([]);
  const patch = diff(before, parsed.doc);
  const result = await applyPatch(doc, patch, { label: 'Invalid binding' });
  expect(result.rejected).toEqual([
    expect.objectContaining({
      id: 'copy',
      reason: 'invalid-attrs',
      message: expect.stringContaining('unsupported'),
    }),
  ]);
  expect(result.createdRootIds).toEqual(['plain']);
  expect(doc.valueSourceIndex.getAllConsumers()).toEqual([]);
  const after = fromWorkspace(doc);
  expect(after.nodes.has('copy')).toBe(false);
  expect(after.nodes.has('plain')).toBe(true);
  expect(after.tokenSets.map((set) => set.id)).toEqual(['system']);
});

it.each([
  ['yjs', false],
  ['yjs', true],
  ['compact', false],
  ['compact', true],
] as const)(
  'writes a binding declared on a locked layer: a lock protects the canvas, not the document (%s, sliced %s)',
  async (backend, sliced) => {
    await seed(
      '<Tokens id="base" name="Base">space.base: spacing = "8"\nspace.wide: spacing = "24"</Tokens>',
      '<Frame id="locked" x={0} y={0} w={200} h={100} fill={[]} layout="column" gap={4} locked={true} /><Frame id="open" x={0} y={200} w={200} h={100} fill={[]} layout="column" gap={4} />',
      '',
      backend,
    );
    const bind = (id: string, path: string): CrystalPatchOp => ({
      op: 'set',
      id,
      attrs: { bind: { 'layout:gap': { source: `{${path}}` } } },
      unset: [],
    });
    const result = await applyPatch(
      doc,
      [
        bind('locked', 'space.base'),
        bind('open', 'space.wide'),
        token('base', '12'),
      ],
      {
        label: 'Bind gaps',
        authority: { kind: 'agent' },
        ...(sliced ? { slices: { budgetMs: 0, async yield() {} } } : {}),
      },
    );
    expect(result.rejected).toEqual([]);
    expect(result.applied).toBe(3);
    expect(gap('locked')).toBe(12);
    expect(fromWorkspace(doc).nodes.get('locked')?.attrs.bind).toBeDefined();
    expect(gap('open')).toBe(24);
    expect(
      fromWorkspace(doc).tokenSets[0]?.tokens.find(
        (item) => item.path === 'space.base',
      )?.value,
    ).toEqual({ type: 'spacing', source: '12' });
    expect(doc.undo.peekUndoLabel()).toBe('Bind gaps');
    doc.undo.undo();
    expect(fromWorkspace(doc).nodes.get('open')?.attrs.bind).toBeUndefined();
  },
);

it('rejects only the op that wrote a refused binding when another op binds the same node', async () => {
  await seed(
    '<Tokens id="base" name="Base">space.base: spacing = "8"</Tokens>',
    '<Frame id="f" x={0} y={0} w={200} h={100} fill={[]} layout="column" gap={4} />',
  );
  const gapBind = { 'layout:gap': { source: '{space.base}' } };
  const bad: CrystalPatchOp = {
    op: 'set',
    id: 'f',
    attrs: {
      bind: { ...gapBind, 'fill:missing:paint': { source: '{space.base}' } },
    },
    unset: [],
  };
  const result = await applyPatch(
    doc,
    [{ op: 'set', id: 'f', attrs: { bind: gapBind }, unset: [] }, bad],
    { label: 'Bind', authority: { kind: 'agent' } },
  );
  expect(result.rejected).toEqual([
    expect.objectContaining({ op: bad, reason: 'invalid-attrs' }),
  ]);
  expect(gap('f')).toBe(8);
});

it.each(['yjs', 'compact'] as const)(
  'keeps a new frame when a later op declares a refused binding (%s)',
  async (backend) => {
    await seed(
      '<Tokens id="base" name="Base">space.base: spacing = "8"</Tokens>',
      card('template', 'space.base'),
      '',
      backend,
    );
    const template = fromWorkspace(doc).nodes.get('template')!;
    const add: CrystalPatchOp = {
      op: 'add',
      node: { ...template, id: 'f' },
      index: 1,
    };
    const bad: CrystalPatchOp = {
      op: 'set',
      id: 'f',
      unset: [],
      attrs: {
        bind: {
          'layout:gap': { source: '{space.base}' },
          'fill:missing:paint': { source: '{space.base}' },
        },
      },
    };

    const result = await applyPatch(doc, [add, bad], {
      label: 'Add and bind',
      authority: { kind: 'agent' },
    });

    expect(result.rejected).toEqual([
      expect.objectContaining({ op: bad, reason: 'invalid-attrs' }),
    ]);
    expect(result.createdRootIds).toEqual(['f']);
    expect(gap('f')).toBe(8);
  },
);

it('rejects a binding declared on an instance layer the instance does not let it override, and keeps the other ops', async () => {
  await seed(
    '<Tokens id="base" name="Base">space.base: spacing = "8"</Tokens>',
    '<ComponentSet id="button" axes={[]} defaultVariant="variant"><Variant id="variant" variant={{}}><Rect id="master-child" layer="child-layer" w={8} h={20}/></Variant></ComponentSet><Instance id="instance" of="variant" ofSet="button" /><Frame id="open" x={0} y={200} w={200} h={100} fill={[]} layout="column" gap={4} />',
  );
  const overrides = [
    {
      layerPath: ['child-layer'],
      property: {
        kind: 'component-field',
        component: 'transform',
        path: ['width'],
      },
      value: {
        kind: 'value',
        value: 8,
        valueSource: { source: '{space.base}' },
      },
    },
  ];
  const result = await applyPatch(
    doc,
    [
      { op: 'set', id: 'instance', attrs: { overrides }, unset: [] },
      {
        op: 'set',
        id: 'open',
        attrs: { bind: { 'layout:gap': { source: '{space.base}' } } },
        unset: [],
      },
    ],
    { label: 'Bind instance layer', authority: { kind: 'agent' } },
  );
  expect(result.rejected).toEqual([
    expect.objectContaining({
      id: 'instance',
      reason: 'not-allowed',
      message: expect.stringContaining('instance'),
    }),
  ]);
  expect(result.applied).toBe(1);
  expect(
    fromWorkspace(doc).nodes.get('instance')?.attrs.overrides,
  ).toBeUndefined();
  expect(gap('open')).toBe(8);
});

it('settles descendant bindings when a local theme is set or removed in the same undo action', async () => {
  const sets =
    '<Tokens id="base" name="Base">space.base: spacing = "8"</Tokens><Tokens id="dark" name="Dark" status="disabled">space.base: spacing = "32"</Tokens>';
  const themes =
    '<Themes><ThemeGroup id="mode" name="Mode" active="light"><Theme id="light" name="Light" sets={{"base":"enabled"}}/><Theme id="dark-mode" name="Dark" sets={{"base":"enabled","dark":"enabled"}}/></ThemeGroup></Themes>';
  await seed(
    sets,
    '<Frame id="root" w={400} h={300}>' +
      card('child', 'space.base') +
      '<Frame id="nested" w={200} h={100} themes={{"mode":"light"}}>' +
      card('nested-child', 'space.base') +
      '</Frame></Frame>' +
      card('outside', 'space.base'),
    themes,
  );
  expect(gap('child')).toBe(8);
  expect(
    (
      await applyPatch(
        doc,
        [
          {
            op: 'set',
            id: 'root',
            attrs: { themes: { mode: 'dark-mode' } },
            unset: [],
          },
        ],
        { label: 'Local dark theme' },
      )
    ).rejected,
  ).toEqual([]);
  expect(gap('child')).toBe(32);
  expect(gap('nested-child')).toBe(8);
  expect(gap('outside')).toBe(8);
  doc.undo.undo();
  expect(gap('child')).toBe(8);
  doc.undo.redo();
  expect(gap('child')).toBe(32);
  expect(
    (
      await applyPatch(
        doc,
        [{ op: 'set', id: 'root', attrs: {}, unset: ['themes'] }],
        { label: 'Remove local theme' },
      )
    ).rejected,
  ).toEqual([]);
  expect(gap('child')).toBe(8);
});

it('settles inherited bindings when a subtree moves between themed parents or pages', async () => {
  const sets =
    '<Tokens id="base" name="Base">space.base: spacing = "8"</Tokens><Tokens id="dark" name="Dark" status="disabled">space.base: spacing = "32"</Tokens>';
  const themes =
    '<Themes><ThemeGroup id="mode" name="Mode" active="light"><Theme id="light" name="Light" sets={{"base":"enabled"}}/><Theme id="dark-mode" name="Dark" sets={{"base":"enabled","dark":"enabled"}}/></ThemeGroup></Themes>';
  await seed(
    sets,
    '<Frame id="light-parent" w={400} h={300}><Frame id="moving" w={250} h={150}>' +
      card('moving-child', 'space.base') +
      '</Frame></Frame><Frame id="dark-parent" w={400} h={300} themes={{"mode":"dark-mode"}}/>',
    themes,
  );
  expect(gap('moving-child')).toBe(8);
  expect(
    (
      await applyPatch(
        doc,
        [
          {
            op: 'move',
            id: 'moving',
            pageId: 'p',
            parentId: 'dark-parent',
            index: 0,
          },
        ],
        { label: 'Move into dark frame' },
      )
    ).rejected,
  ).toEqual([]);
  expect(gap('moving-child')).toBe(32);
  doc.undo.undo();
  expect(gap('moving-child')).toBe(8);
  doc.undo.redo();
  expect(gap('moving-child')).toBe(32);
  expect(
    (
      await applyPatch(
        doc,
        [{ op: 'page', action: 'add', id: 'q', name: 'Other page', index: 1 }],
        { label: 'Add page' },
      )
    ).rejected,
  ).toEqual([]);
  expect(
    (
      await applyPatch(
        doc,
        [{ op: 'move', id: 'moving', pageId: 'q', parentId: null, index: 0 }],
        { label: 'Move to other page' },
      )
    ).rejected,
  ).toEqual([]);
  expect(gap('moving-child')).toBe(8);
  expect(fromWorkspace(doc).nodes.get('moving-child')?.pageId).toBe('q');
  doc.undo.undo();
  expect(gap('moving-child')).toBe(32);
  expect(fromWorkspace(doc).nodes.get('moving-child')?.pageId).toBe('p');
});

it.each(['yjs', 'compact'] as const)(
  'settles virtual instance-layer bindings inside a changed local theme (%s)',
  async (backend) => {
    const sets =
      '<Tokens id="base" name="Base">fade.base: opacity = "0.25"</Tokens><Tokens id="dark" name="Dark" status="disabled">fade.base: opacity = "0.75"</Tokens>';
    const themes =
      '<Themes><ThemeGroup id="mode" name="Mode" active="light"><Theme id="light" name="Light" sets={{"base":"enabled"}}/><Theme id="dark-mode" name="Dark" sets={{"base":"enabled","dark":"enabled"}}/></ThemeGroup></Themes>';
    const override = [
      {
        layerPath: ['child-layer'],
        property: {
          kind: 'component-field',
          component: 'appearance',
          path: ['opacity'],
        },
        value: {
          kind: 'value',
          value: 0.25,
          valueSource: { source: '{fade.base}' },
        },
      },
    ];
    await seed(
      sets,
      '<ComponentSet id="button" axes={[]} defaultVariant="variant"><Variant id="variant" variant={{}}><Rect id="master-child" layer="child-layer" w={8} h={20}/></Variant></ComponentSet><Frame id="root" w={400} h={300}><Instance id="instance" of="variant" ofSet="button" overrides={' +
        JSON.stringify(override) +
        '}/></Frame>',
      themes,
      backend,
    );
    expect(
      (
        await applyPatch(
          doc,
          [
            {
              op: 'set',
              id: 'root',
              attrs: { themes: { mode: 'dark-mode' } },
              unset: [],
            },
          ],
          { label: 'Local instance theme' },
        )
      ).rejected,
    ).toEqual([]);
    expect(fromWorkspace(doc).nodes.get('instance')?.attrs.overrides).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          layerPath: ['child-layer'],
          value: expect.objectContaining({
            kind: 'value',
            value: 0.75,
            valueSource: { source: '{fade.base}' },
          }),
        }),
      ]),
    );
  },
);

// The compact store updates its component index only after the patch commits, so an
// instance, set or swap the patch itself writes is not yet indexed while it settles.
// Each such relation is held by a node the patch wrote, and that node is settled
// directly; these pin that on both stores.
it.each(['yjs', 'compact'] as const)(
  'settles theme scope over component relations the same patch creates (%s)',
  async (backend) => {
    const sets =
      '<Tokens id="base" name="Base">fade.base: opacity = "0.25"</Tokens><Tokens id="dark" name="Dark" status="disabled">fade.base: opacity = "0.75"</Tokens>';
    const themes =
      '<Themes><ThemeGroup id="mode" name="Mode" active="light"><Theme id="light" name="Light" sets={{"base":"enabled"}}/><Theme id="dark-mode" name="Dark" sets={{"base":"enabled","dark":"enabled"}}/></ThemeGroup></Themes>';
    const override = [
      {
        layerPath: ['child-layer'],
        property: {
          kind: 'component-field',
          component: 'appearance',
          path: ['opacity'],
        },
        value: {
          kind: 'value',
          value: 0.25,
          valueSource: { source: '{fade.base}' },
        },
      },
    ];
    await seed(sets, '<Frame id="root" w={400} h={300}/>', themes, backend);
    const parsed = parse(
      `<Crystal version="1"><Tokens id="base" name="Base">fade.base: opacity = "0.25"</Tokens><Tokens id="dark" name="Dark" status="disabled">fade.base: opacity = "0.75"</Tokens>${themes}<Page id="p" name="Page"><ComponentSet id="button" axes={[]} defaultVariant="variant" themes={{"mode":"dark-mode"}}><Variant id="variant" variant={{}}><Rect id="master-child" layer="child-layer" w={8} h={20} opacity={0.75} bind={{"appearance:opacity":{"source":"{fade.base}"}}}/></Variant></ComponentSet><Frame id="root" w={400} h={300} themes={{"mode":"dark-mode"}}><Instance id="fresh" of="variant" ofSet="button" overrides={${JSON.stringify(override)}}/></Frame></Page></Crystal>`,
      { mode: 'strict' },
    );
    expect(parsed.diagnostics).toEqual([]);
    expect(
      (
        await applyPatch(doc, diff(fromWorkspace(doc), parsed.doc), {
          label: 'Themed component',
        })
      ).rejected,
    ).toEqual([]);
    const nodes = fromWorkspace(doc).nodes;
    expect(nodes.get('fresh')?.attrs.overrides).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          layerPath: ['child-layer'],
          value: expect.objectContaining({ kind: 'value', value: 0.75 }),
        }),
      ]),
    );
    expect(nodes.get('master-child')?.attrs.opacity).toBe(0.75);
    // Taking the theme off the new set re-settles what the set holds, now indexed.
    expect(
      (
        await applyPatch(
          doc,
          [{ op: 'set', id: 'button', attrs: {}, unset: ['themes'] }],
          { label: 'Light set' },
        )
      ).rejected,
    ).toEqual([]);
    expect(fromWorkspace(doc).nodes.get('master-child')?.attrs.opacity).toBe(
      0.25,
    );
    expect(fromWorkspace(doc).nodes.get('fresh')?.attrs.overrides).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          layerPath: ['child-layer'],
          value: expect.objectContaining({ kind: 'value', value: 0.75 }),
        }),
      ]),
    );
    doc.undo.undo();
    expect(fromWorkspace(doc).nodes.get('master-child')?.attrs.opacity).toBe(
      0.75,
    );
  },
);

it.each(['yjs', 'compact'] as const)(
  'keeps a range token anchored to its original text across a %s page transfer',
  async (backend) => {
    await seed(
      '<Tokens id="colors" name="Colors">color.accent: color = "#FF0000"</Tokens>',
      '<Frame id="moving"><Text id="copy" fill="#000000">Hello <span fill="{color.accent}">world</span></Text></Frame>',
      '',
      backend,
    );
    const source = doc.getPage('p')!.sceneGraph;
    const rangeSource = () => {
      const entry = Object.entries(
        fromWorkspace(doc).nodes.get('copy')!.attrs.bind ?? {},
      ).find(
        ([, value]) =>
          typeof value === 'object' &&
          value !== null &&
          'source' in value &&
          value.source === '{color.accent}',
      );
      if (!entry) throw new Error('Missing colour source');
      const target = parseBindingTargetKey(entry[0]);
      if (target.kind !== 'fill' || !target.range)
        throw new Error('Missing colour range');
      return target.range;
    };
    const range = rangeSource();
    const before = source.readTextBody('copy')!;
    before.content[0].content[0].text =
      'Before ' + before.content[0].content[0].text;
    await doc.atomic('Prefix before moving', () =>
      source.editTextBody('copy', (body) => body.replaceContent(before)),
    );
    expect(
      resolvePinnedTextRange(source.textBodyFragment('copy')!, range),
    ).toEqual({ from: 14, to: 19 });
    expect(
      (
        await applyPatch(
          doc,
          [
            { op: 'page', action: 'add', id: 'q', name: 'Other', index: 1 },
            { op: 'move', id: 'moving', pageId: 'q', parentId: null, index: 0 },
          ],
          { label: 'Transfer text' },
        )
      ).rejected,
    ).toEqual([]);
    const target = doc.getPage('q')!.sceneGraph;
    expect(
      resolvePinnedTextRange(target.textBodyFragment('copy')!, range),
    ).toEqual({ from: 14, to: 19 });
    expect(rangeSource().id).toBe(range.id);
    expect(
      resolvePinnedTextRange(target.textBodyFragment('copy')!, rangeSource()),
    ).toEqual({ from: 14, to: 19 });
    const after = target.readTextBody('copy')!;
    after.content[0].content[0].text =
      'Again ' + after.content[0].content[0].text;
    await doc.atomic('Prefix after moving', () =>
      target.editTextBody('copy', (body) => body.replaceContent(after)),
    );
    expect(
      resolvePinnedTextRange(target.textBodyFragment('copy')!, rangeSource()),
    ).toEqual({ from: 20, to: 25 });
    expect(
      (
        await applyPatch(
          doc,
          [
            {
              op: 'token',
              action: 'set',
              setId: 'colors',
              token: {
                path: 'color.accent',
                type: 'color',
                value: { type: 'color', source: '#0000FF' },
              },
            },
          ],
          { label: 'Update moved colour' },
        )
      ).rejected,
    ).toEqual([]);
    expect(
      resolvePinnedTextRange(target.textBodyFragment('copy')!, rangeSource()),
    ).toEqual({ from: 20, to: 25 });
  },
);

it.each(['yjs', 'compact'] as const)(
  'updates a range colour after a prefix insertion on %s without a page transfer',
  async (backend) => {
    await seed(
      '<Tokens id="colors" name="Colors">color.accent: color = "#FF0000"</Tokens>',
      '<Text id="copy" fill="#000000">Hello <span fill="{color.accent}">world</span></Text>',
      '',
      backend,
    );
    const graph = doc.getPage('p')!.sceneGraph;
    const before = graph.readTextBody('copy')!;
    before.content[0].content[0].text =
      'Before ' + before.content[0].content[0].text;
    await doc.atomic('Insert prefix', () =>
      graph.editTextBody('copy', (body) => body.replaceContent(before)),
    );
    expect(
      (
        await applyPatch(
          doc,
          [
            {
              op: 'token',
              action: 'set',
              setId: 'colors',
              token: {
                path: 'color.accent',
                type: 'color',
                value: { type: 'color', source: '#0000FF' },
              },
            },
          ],
          { label: 'Update range colour' },
        )
      ).rejected,
    ).toEqual([]);
  },
);

it('yields between token binding writes and restores the whole patch in one undo', async () => {
  const ids = ['one', 'two', 'three', 'four'];
  await seed(
    '<Tokens id="base" name="Base">space.base: spacing = "8"</Tokens>',
    ids.map((id) => card(id, 'space.base')).join(''),
  );

  const seen: number[] = [];
  const result = await applyPatch(doc, [token('base', '24')], {
    label: 'Sliced spacing',
    slices: {
      budgetMs: 0,
      async yield() {
        seen.push(ids.filter((id) => gap(id) === 24).length);
      },
    },
  });

  expect(result.rejected).toEqual([]);
  expect(seen).toContain(1);
  expect(ids.map(gap)).toEqual([24, 24, 24, 24]);
  expect(doc.undo.peekUndoLabel()).toBe('Sliced spacing');
  doc.undo.undo();
  expect(ids.map(gap)).toEqual([8, 8, 8, 8]);
  doc.undo.redo();
  expect(ids.map(gap)).toEqual([24, 24, 24, 24]);
});

it('rolls back the token and already resolved bindings if a later slice is cancelled', async () => {
  const ids = ['one', 'two', 'three'];
  await seed(
    '<Tokens id="base" name="Base">space.base: spacing = "8"</Tokens>',
    ids.map((id) => card(id, 'space.base')).join(''),
  );
  const before = fromWorkspace(doc);
  let interrupted = false;

  await expect(
    applyPatch(doc, [token('base', '24')], {
      label: 'Interrupted spacing',
      slices: {
        budgetMs: 0,
        async yield() {
          if (ids.some((id) => gap(id) === 24)) {
            interrupted = true;
            throw new DOMException('Cancelled', 'AbortError');
          }
        },
      },
    }),
  ).rejects.toThrow();

  expect(interrupted).toBe(true);
  expect(fromWorkspace(doc)).toEqual(before);
  expect(doc.undo.peekUndoLabel()).toBe('Seed');
});
