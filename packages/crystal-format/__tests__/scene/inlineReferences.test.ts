import type { BuiltinEffect } from '@repo/paint';
import { afterEach, expect, it } from 'vitest';
import { readTextFillRuns } from '@repo/engine/nodes';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import {
  parse,
  print,
  diff,
  fromWorkspace,
  applyPatch,
  readWindow,
  withNode,
} from '../../src';

let workspace: WorkspaceDoc;
let sequence = 0;
afterEach(async () => {
  await workspace?.destroy();
});

async function create() {
  workspace = await WorkspaceTesting.open({
    workspaceId: `inline-refs-${sequence++}`,
  });
  const input = `<Crystal version="1"><Tokens id="system" name="System">
    color forge.color { bg: #151816; accent: #D2F65A; }
    spacing forge.space { md: 24; lg: 40; }
    borderRadius forge.radius { card: 12; }
    fontSize forge.type { body: 18; heading: 30; }
    fontFamily forge.font { body: "Inter"; }
  </Tokens><Page id="p" name="Page">
    <Frame id="card" w={300} h={200} fill="{forge.color.bg}" radius="{forge.radius.card}" layout="column" gap="{forge.space.md}" padding="{forge.space.md}">
      <Text id="copy" w={200} h={30} fill="{forge.color.accent}" size="{forge.type.body}" family="{forge.font.body}">Hello</Text>
    </Frame>
  </Page></Crystal>`;
  const parsed = parse(input, { mode: 'strict' });
  expect(parsed.diagnostics).toEqual([]);
  expect(
    (
      await applyPatch(workspace, diff(fromWorkspace(workspace), parsed.doc), {
        label: 'Create',
      })
    ).rejected,
  ).toEqual([]);
}

it('creates real bindings from inline references and updates all consumers on token edits', async () => {
  await create();
  const card = workspace.getPage('p')!.sceneGraph.getNode('card')!;
  expect(card.components.children?.flexLayout?.distribution.gap).toBe(24);
  expect(card.components.cornerRadius?.cornerRadius).toEqual({
    kind: 'uniform',
    value: 12,
  });
  expect(card.components.valueSources?.sources['layout:gap']).toEqual({
    source: '{forge.space.md}',
  });
  const copy = fromWorkspace(workspace).nodes.get('copy')!;
  expect(JSON.stringify(copy.text)).toContain('18');
  await applyPatch(
    workspace,
    [
      {
        op: 'token',
        action: 'set',
        setId: 'system',
        token: {
          path: 'forge.space.md',
          type: 'spacing',
          value: { type: 'spacing', source: '40' },
        },
      },
    ],
    { label: 'Spacing' },
  );
  expect(fromWorkspace(workspace).nodes.get('card')?.attrs.gap).toBe(40);
});

it('uses short agent reads and preserves collection identity and fallbacks when writing them back', async () => {
  await create();
  const before = fromWorkspace(workspace);
  const window = readWindow(before, {
    pageId: 'p',
    focusIds: ['card'],
    maxChars: 20000,
  });
  expect(window.text).toContain('fill="{forge.color.bg}"');
  expect(window.text).toContain('gap="{forge.space.md}"');
  const parsed = parse(window.text, {
    mode: 'strict',
    sourceDocuments: [before],
  });
  expect(parsed.diagnostics).toEqual([]);
  expect(parsed.doc.nodes.get('card')?.attrs.bind).toEqual(
    before.nodes.get('card')?.attrs.bind,
  );
  expect(parsed.doc.nodes.get('card')?.attrs.fill).toEqual(
    before.nodes.get('card')?.attrs.fill,
  );
  expect(
    (
      await applyPatch(workspace, diff(before, parsed.doc), {
        label: 'Read back',
      })
    ).rejected,
  ).toEqual([]);
  expect(fromWorkspace(workspace).nodes.get('card')?.attrs.fill).toEqual(
    before.nodes.get('card')?.attrs.fill,
  );
});

it('keeps standalone files lossless after a referenced token disappears', async () => {
  await create();
  await applyPatch(
    workspace,
    [
      {
        op: 'token',
        action: 'remove',
        setId: 'system',
        path: 'forge.color.bg',
      },
    ],
    { label: 'Remove token' },
  );
  const before = fromWorkspace(workspace);
  const parsed = parse(print(before), { mode: 'strict' });
  expect(parsed.diagnostics).toEqual([]);
  expect(parsed.doc.nodes.get('card')?.attrs.fill).toEqual(
    before.nodes.get('card')?.attrs.fill,
  );
  expect(parsed.doc.nodes.get('card')?.attrs.bind).toEqual(
    before.nodes.get('card')?.attrs.bind,
  );
});

it('lifts uniform span typography and distinct fill ranges into reactive engine sources', async () => {
  await create();
  const before = fromWorkspace(workspace);
  const parsed = parse(
    '<Text id="mixed" w={200} h={30}><span size="{forge.type.body}" fill="{forge.color.accent}">Hello</span><span size="{forge.type.body}" fill="{forge.color.bg}"> world</span></Text>',
    {
      mode: 'strict',
      fragment: { pageId: 'p', parentId: null },
      sourceDocuments: [before],
    },
  );
  expect(parsed.diagnostics).toEqual([]);
  const node = parsed.doc.nodes.get('mixed')!;
  expect(Object.keys(node.attrs.bind!)).toHaveLength(3);
  expect(
    (
      await applyPatch(workspace, [{ op: 'add', node, index: 1 }], {
        label: 'Mixed text',
      })
    ).rejected,
  ).toEqual([]);
  expect(workspace.propertySourceDiagnostics.getAll()).toEqual([]);
  const updated = await applyPatch(
    workspace,
    [
      {
        op: 'token',
        action: 'set',
        setId: 'system',
        token: {
          path: 'forge.type.body',
          type: 'fontSize',
          value: { type: 'fontSize', source: '26' },
        },
      },
    ],
    { label: 'Type size' },
  );
  expect(updated.rejected).toEqual([]);
  expect(
    JSON.stringify(fromWorkspace(workspace).nodes.get('mixed')!.text),
  ).toContain('26');
});

it('rejects contradictory shorthand and unsupported independent scalar span bindings', () => {
  const options = {
    mode: 'strict' as const,
    fragment: { pageId: 'p', parentId: null },
  };
  expect(
    parse(
      '<Frame id="bad" layout="column" gap="{space.a}" bind={{"layout:gap":{"source":"{space.b}"}}} />',
      options,
    ).diagnostics,
  ).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ code: 'syntax', attr: 'gap' }),
    ]),
  );
  expect(
    parse(
      '<Text id="mixed"><span size="{type.a}">One</span><span size="{type.b}">Two</span></Text>',
      options,
    ).diagnostics,
  ).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        code: 'syntax',
        message: expect.stringContaining('whole Text'),
      }),
    ]),
  );
});

it('retains inherited text paint as the fallback of a new unresolved range source', () => {
  const options = {
    mode: 'strict' as const,
    fragment: { pageId: 'p', parentId: null },
  };
  const before = parse('<Text id="t" fill="#FFFFFF">Hello</Text>', options).doc;
  const after = parse(
    '<Text id="t" fill="#FFFFFF"><span fill="{missing.color}">Hello</span></Text>',
    { ...options, sourceDocuments: [before] },
  );
  expect(after.diagnostics).toEqual([]);
  expect(
    after.doc.nodes.get('t')?.text?.content?.[0]?.content?.[0]?.marks,
  ).toMatchObject([
    {
      type: 'fills',
      attrs: {
        value: [
          { paint: { type: 'solid', color: { r: 1, g: 1, b: 1, a: 1 } } },
        ],
      },
    },
  ]);
});

it('treats prototype attribute names as unknown rather than token targets', () => {
  const parsed = parse('<Text id="t" toString="{token}">Hello</Text>', {
    mode: 'strict',
    fragment: { pageId: 'p', parentId: null },
  });
  expect(parsed.diagnostics).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ code: 'unknown-attr', attr: 'toString' }),
    ]),
  );
  expect(parsed.doc.nodes.get('t')?.attrs.bind).toBeUndefined();
});

it('expands typography, border and effect references through the canonical composite pipeline', async () => {
  workspace = await WorkspaceTesting.open({
    workspaceId: `inline-refs-${sequence++}`,
  });
  const parsed = parse(
    `<Crystal version="1"><Page id="p" name="P"><Frame id="card" w={300} h={200} stroke="{forge.border.card}" effects="{forge.effect.card}"><Text id="label" typography="{forge.type.body}">Hello</Text></Frame></Page><Tokens id="system" name="System">
    typography forge.type { body: {"parts":{"fontFamily":"Inter","fontSize":"20","fontWeight":"500","lineHeight":"140%","letterSpacing":"0"}}; }
    stroke forge.border { card: {"parts":{"color":"#D2F65A","width":"2","style":"solid"}}; }
    effect forge.effect { card: {"parts":{"type":"dropShadow","color":"#00000040","x":"0","y":"4","radius":"12","spread":"0"}}; }
  </Tokens></Crystal>`,
    { mode: 'strict' },
  );
  expect(parsed.diagnostics).toEqual([]);
  expect(
    (
      await applyPatch(workspace, diff(fromWorkspace(workspace), parsed.doc), {
        label: 'Composite references',
      })
    ).rejected,
  ).toEqual([]);
  expect(workspace.propertySourceDiagnostics.getAll()).toEqual([]);
  const node = workspace.getPage('p')!.sceneGraph.getNode('card')!;
  expect(node.components.strokes?.strokes[0]?.weight).toEqual({
    kind: 'uniform',
    value: 2,
  });
  expect(
    (node.components.effects?.effects[0] as BuiltinEffect | undefined)?.radius,
  ).toBe(12);
  expect(
    JSON.stringify(fromWorkspace(workspace).nodes.get('label')?.text),
  ).toContain('20');
  await applyPatch(
    workspace,
    [
      {
        op: 'token',
        action: 'set',
        setId: 'system',
        token: {
          path: 'forge.type.body',
          type: 'typography',
          value: {
            type: 'typography',
            parts: {
              fontFamily: 'Inter',
              fontSize: '28',
              fontWeight: '600',
              lineHeight: '150%',
              letterSpacing: '0',
            },
          },
        },
      },
    ],
    { label: 'Update typography' },
  );
  expect(
    JSON.stringify(fromWorkspace(workspace).nodes.get('label')?.text),
  ).toContain('28');
});

it('resolves composite references with inherited local themes in a fragment', () => {
  const base = parse(
    `<Crystal version="1"><Tokens id="light" name="Light">
    typography type { body: {"parts":{"fontFamily":"Inter","fontSize":"16","fontWeight":"400","lineHeight":"120%","letterSpacing":"0"}}; }
  </Tokens><Tokens id="dark" name="Dark" status="disabled">
    typography type { body: {"parts":{"fontFamily":"Inter","fontSize":"32","fontWeight":"600","lineHeight":"120%","letterSpacing":"0"}}; }
  </Tokens><Themes><ThemeGroup id="mode" name="Mode" active="light-mode"><Theme id="light-mode" name="Light" sets={{"light":"enabled"}}/><Theme id="dark-mode" name="Dark" sets={{"dark":"enabled"}}/></ThemeGroup></Themes><Page id="p" name="P"><Frame id="root" themes={{"mode":"dark-mode"}}/></Page></Crystal>`,
    { mode: 'strict' },
  );
  expect(base.diagnostics).toEqual([]);
  const fragment = parse(
    '<Text id="copy" typography="{type.body}">Hello</Text>',
    {
      mode: 'strict',
      fragment: { pageId: 'p', parentId: 'root' },
      sourceDocuments: [base.doc],
    },
  );
  expect(fragment.diagnostics).toEqual([]);
  expect(fragment.doc.tokenSets).toEqual([]);
  expect(JSON.stringify(fragment.doc.nodes.get('copy')?.text)).toContain('32');
});

it('reports a literal typography value at parse time', () => {
  const parsed = parse(
    `<Text id="t" typography="not-a-reference">Hello</Text>`,
    {
      mode: 'strict',
      fragment: { pageId: 'p', parentId: null },
    },
  );
  expect(parsed.diagnostics).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        code: 'syntax',
        message: expect.stringContaining('expected a Token reference'),
      }),
    ]),
  );
});

it.each([
  ['size={16}', 'fontSize', 16],
  ['family="Inter"', 'fontFamily', 'Inter'],
])('puts a plain value on a Text on every run: %s', (attr, mark, value) => {
  const parsed = parse(`<Text id="t" ${attr}>Hello <b>there</b></Text>`, {
    mode: 'strict',
    fragment: { pageId: 'p', parentId: null },
  });
  expect(parsed.diagnostics).toEqual([]);
  expect(parsed.detached).toBeUndefined();
  const text = JSON.stringify(parsed.doc.nodes.get('t')?.text);
  expect(text).toContain(
    `{"type":"${mark}","attrs":{"value":${JSON.stringify(value)}`,
  );
  // The run's own weight stays.
  expect(text).toContain('{"type":"fontWeight","attrs":{"value":700');
});

it('materializes existing tokens on a later insert in the same undo step', async () => {
  await create();
  const before = fromWorkspace(workspace);
  const parsed = parse(
    '<Frame id="later" w={300} h={200} fill="{forge.color.accent}" radius="{forge.radius.card}" layout="column" gap="{forge.space.md}"><Text id="later-copy" w={200} h={30} size="{forge.type.body}" fill="{forge.color.accent}">Later</Text></Frame>',
    {
      mode: 'strict',
      fragment: { pageId: 'p', parentId: null },
      sourceDocuments: [before],
    },
  );
  expect(parsed.diagnostics).toEqual([]);
  let candidate = before;
  for (const node of parsed.doc.nodes.values())
    candidate = withNode(candidate, node);
  expect(
    (
      await applyPatch(workspace, diff(before, candidate), {
        label: 'Later section',
      })
    ).rejected,
  ).toEqual([]);
  const later = () => workspace.getPage('p')!.sceneGraph.getNode('later');
  expect(fromWorkspace(workspace).nodes.get('later')?.attrs.gap).toBe(24);
  expect(later()?.components.cornerRadius?.cornerRadius).toEqual({
    kind: 'uniform',
    value: 12,
  });
  expect(later()?.components.fills?.fills[0]?.paint).toMatchObject({
    type: 'solid',
    color: { r: 210 / 255, g: 246 / 255, b: 90 / 255 },
  });
  expect(
    JSON.stringify(fromWorkspace(workspace).nodes.get('later-copy')?.text),
  ).toContain('18');
  workspace.undo.undo();
  expect(later()).toBeUndefined();
  expect(fromWorkspace(workspace).tokenSets).toEqual(before.tokenSets);
  workspace.undo.redo();
  expect(fromWorkspace(workspace).nodes.get('later')?.attrs.gap).toBe(24);
  expect(workspace.propertySourceDiagnostics.getAll()).toEqual([]);
});

it('settles changed sources on existing nodes without changing their Tokens', async () => {
  await create();
  const before = fromWorkspace(workspace);
  const parsed = parse(
    '<Frame id="card" w={300} h={200} fill="{forge.color.accent}" layout="column" gap="{forge.space.lg}"><Text id="copy" w={200} h={30} size="{forge.type.heading}">Updated</Text></Frame>',
    {
      mode: 'strict',
      fragment: { pageId: 'p', parentId: null },
      sourceDocuments: [before],
    },
  );
  expect(parsed.diagnostics).toEqual([]);
  let candidate = before;
  for (const node of parsed.doc.nodes.values())
    candidate = withNode(candidate, node);
  expect(
    (
      await applyPatch(workspace, diff(before, candidate), {
        label: 'Change sources',
      })
    ).rejected,
  ).toEqual([]);
  expect(fromWorkspace(workspace).nodes.get('card')?.attrs.gap).toBe(40);
  expect(
    JSON.stringify(fromWorkspace(workspace).nodes.get('copy')?.text),
  ).toContain('30');
  expect(fromWorkspace(workspace).tokenSets).toEqual(before.tokenSets);
  workspace.undo.undo();
  expect(fromWorkspace(workspace).nodes.get('card')?.attrs.gap).toBe(24);
  workspace.undo.redo();
  expect(fromWorkspace(workspace).nodes.get('card')?.attrs.gap).toBe(40);
});

it.each([false, true])(
  'accepts identical Text and span references and keeps them reactive (explicit bind: %s)',
  async (explicit) => {
    await create();
    const before = fromWorkspace(workspace);
    const bind = explicit
      ? 'bind={{"text:fontFamily":{"source":"{forge.font.body}"},"text:fontSize":{"source":"{forge.type.body}"}}}'
      : '';
    const parsed = parse(
      `<Text id="shared" family="{forge.font.body}" size="{forge.type.body}" ${bind}><span family="{forge.font.body}" size="{forge.type.body}">Hello</span></Text>`,
      {
        mode: 'strict',
        fragment: { pageId: 'p', parentId: null },
        sourceDocuments: [before],
      },
    );
    expect(parsed.diagnostics).toEqual([]);
    const node = parsed.doc.nodes.get('shared')!;
    expect(node.attrs.bind).toEqual({
      'text:fontFamily': { source: '{forge.font.body}' },
      'text:fontSize': { source: '{forge.type.body}' },
    });
    expect(
      (
        await applyPatch(workspace, [{ op: 'add', node, index: 1 }], {
          label: 'Shared typography',
        })
      ).rejected,
    ).toEqual([]);
    expect(
      JSON.stringify(fromWorkspace(workspace).nodes.get('shared')?.text),
    ).toContain('18');
    await applyPatch(
      workspace,
      [
        {
          op: 'token',
          action: 'set',
          setId: 'system',
          token: {
            path: 'forge.type.body',
            type: 'fontSize',
            value: { type: 'fontSize', source: '26' },
          },
        },
      ],
      { label: 'Update inherited size' },
    );
    expect(
      JSON.stringify(fromWorkspace(workspace).nodes.get('shared')?.text),
    ).toContain('26');
  },
);

it('materializes parent Text typography into spans that omit it', async () => {
  await create();
  const parsed = parse(
    '<Text id="inherited" family="{forge.font.body}" size="{forge.type.body}"><span>Hello</span><b> world</b></Text>',
    {
      mode: 'strict',
      fragment: { pageId: 'p', parentId: null },
      sourceDocuments: [fromWorkspace(workspace)],
    },
  );
  expect(parsed.diagnostics).toEqual([]);
  expect(
    (
      await applyPatch(
        workspace,
        [{ op: 'add', node: parsed.doc.nodes.get('inherited')!, index: 1 }],
        { label: 'Inherited typography' },
      )
    ).rejected,
  ).toEqual([]);
  const text = JSON.stringify(
    fromWorkspace(workspace).nodes.get('inherited')?.text,
  );
  expect(text).toContain('Inter');
  expect(text).toContain('18');
  expect(text).toContain('700');
});

it('keeps contradictory parent and span references invalid', () => {
  const parsed = parse(
    '<Text id="conflict" family="{font.body}"><span family="{font.display}">Hello</span></Text>',
    {
      mode: 'strict',
      fragment: { pageId: 'p', parentId: null },
    },
  );
  expect(parsed.diagnostics).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        code: 'syntax',
        attr: 'family',
        message: expect.stringContaining('conflicts'),
      }),
    ]),
  );
});

it.each([false, true])(
  'binds inherited and span colours when creating Tokens and text together (typography: %s)',
  async (typography) => {
    workspace = await WorkspaceTesting.open({
      workspaceId: `inline-refs-${sequence++}`,
    });
    const before = fromWorkspace(workspace);
    const parsed = parse(
      `<Crystal version="1"><Tokens id="system" name="System">
    color forge.color { bg: #151816; accent: #D2F65A; }
    fontFamily forge.font { body: "Inter"; }
    fontSize forge.size { logo: 30; }
  </Tokens><Page id="p" name="Page"><Text id="logo" w={200} h={40} fill="{forge.color.bg}" ${typography ? 'family="{forge.font.body}" size="{forge.size.logo}"' : ''}>FORMA<span fill="{forge.color.accent}">/</span></Text></Page></Crystal>`,
      { mode: 'strict' },
    );
    expect(parsed.diagnostics).toEqual([]);
    expect(
      (await applyPatch(workspace, diff(before, parsed.doc), { label: 'Logo' }))
        .rejected,
    ).toEqual([]);
    expect(workspace.propertySourceDiagnostics.getAll()).toEqual([]);
    const runs = () => {
      const logo = workspace.getPage('p')!.sceneGraph.getNode('logo')!;
      return readTextFillRuns(
        logo.components.text!.doc,
        logo.components.fills!.fills,
      );
    };
    expect(runs()).toMatchObject([
      {
        from: 1,
        to: 6,
        inherited: true,
        fills: [
          {
            paint: {
              type: 'solid',
              color: { r: 21 / 255, g: 24 / 255, b: 22 / 255, a: 1 },
            },
          },
        ],
      },
      {
        from: 6,
        to: 7,
        inherited: false,
        fills: [
          {
            paint: {
              type: 'solid',
              color: { r: 210 / 255, g: 246 / 255, b: 90 / 255, a: 1 },
            },
          },
        ],
      },
    ]);
    const update = await applyPatch(
      workspace,
      [
        {
          op: 'token',
          action: 'set',
          setId: 'system',
          token: {
            path: 'forge.size.logo',
            type: 'fontSize',
            value: { type: 'fontSize', source: '26' },
          },
        },
        {
          op: 'token',
          action: 'set',
          setId: 'system',
          token: {
            path: 'forge.color.bg',
            type: 'color',
            value: { type: 'color', source: '#FF0000' },
          },
        },
        {
          op: 'token',
          action: 'set',
          setId: 'system',
          token: {
            path: 'forge.color.accent',
            type: 'color',
            value: { type: 'color', source: '#0000FF' },
          },
        },
      ],
      { label: 'Change logo styles' },
    );
    expect(update.rejected).toEqual([]);
    expect(runs()).toMatchObject([
      {
        from: 1,
        to: 6,
        fills: [
          { paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } } },
        ],
      },
      {
        from: 6,
        to: 7,
        fills: [
          { paint: { type: 'solid', color: { r: 0, g: 0, b: 1, a: 1 } } },
        ],
      },
    ]);
    expect(workspace.propertySourceDiagnostics.getAll()).toEqual([]);
  },
);

it('persists line-height tokens and refreshes direct and composed text references without changing legacy dimensions', async () => {
  workspace = await WorkspaceTesting.open({
    workspaceId: `line-height-${sequence++}`,
  });
  const source = `<Crystal version="1"><Tokens id="system" name="System">
    lineHeight leading { body: 150%; }
    dimension legacy { leading: 24px; }
    typography type { body: {"parts":{"fontFamily":"Inter","fontSize":"16","fontWeight":"400","lineHeight":"{leading.body}","letterSpacing":"0"}}; }
    typography oldType { body: {"parts":{"fontFamily":"Inter","fontSize":"16","fontWeight":"400","lineHeight":"{legacy.leading}","letterSpacing":"0"}}; }
  </Tokens><Page id="p" name="P">
    <Text id="direct" name="Direct" lineHeight="{leading.body}">Direct</Text>
    <Text id="composed" name="Composed" typography="{type.body}">Composed</Text>
    <Text id="legacy" name="Legacy" lineHeight="{legacy.leading}">Legacy</Text>
    <Text id="legacy-composed" name="Legacy composed" typography="{oldType.body}">Legacy composed</Text>
  </Page></Crystal>`;
  const parsed = parse(source, { mode: 'strict' });
  expect(parsed.diagnostics).toEqual([]);
  expect(
    (
      await applyPatch(workspace, diff(fromWorkspace(workspace), parsed.doc), {
        label: 'Leading',
      })
    ).rejected,
  ).toEqual([]);
  const mark = (id: string) =>
    fromWorkspace(workspace)
      .nodes.get(id)
      ?.text?.content?.[0]?.content?.[0]?.marks?.find(
        (entry: { readonly type: string; readonly attrs?: unknown }) =>
          entry.type === 'lineHeight',
      )?.attrs;
  expect(mark('direct')).toMatchObject({
    value: { unit: 'percent', value: 150 },
  });
  expect(mark('composed')).toMatchObject({
    value: { unit: 'percent', value: 150 },
  });
  expect(mark('legacy')).toMatchObject({ value: { unit: 'px', value: 24 } });
  expect(mark('legacy-composed')).toMatchObject({
    value: { unit: 'px', value: 24 },
  });
  const serialized = print(fromWorkspace(workspace));
  expect(
    parse(serialized, { mode: 'strict' }).doc.tokenSets[0]?.tokens.find(
      (token) => token.path === 'leading.body',
    ),
  ).toMatchObject({
    type: 'lineHeight',
    value: { type: 'lineHeight', source: '150%' },
  });
  const updated = parse(source.replace('body: 150%;', 'body: 180%;'), {
    mode: 'strict',
  });
  expect(updated.diagnostics).toEqual([]);
  expect(
    (
      await applyPatch(workspace, diff(fromWorkspace(workspace), updated.doc), {
        label: 'Update leading',
      })
    ).rejected,
  ).toEqual([]);
  expect(mark('direct')).toMatchObject({
    value: { unit: 'percent', value: 180 },
  });
  expect(mark('composed')).toMatchObject({
    value: { unit: 'percent', value: 180 },
  });
  expect(mark('legacy')).toMatchObject({ value: { unit: 'px', value: 24 } });
  expect(mark('legacy-composed')).toMatchObject({
    value: { unit: 'px', value: 24 },
  });
});
