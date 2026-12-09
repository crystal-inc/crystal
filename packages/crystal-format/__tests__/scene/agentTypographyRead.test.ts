import { parseRichText } from '../../src/text/richText';
import { textFragmentToPmJson } from '@repo/engine/nodes';
import { afterEach, expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import {
  applyPatch,
  diff,
  fromWorkspace,
  parse,
  print,
  readWindow,
  withNode,
} from '../../src';

let workspace: WorkspaceDoc;
let sequence = 0;
afterEach(async () => {
  await workspace?.destroy();
});

async function create(
  themed = false,
  content = 'Hello',
  backend?: 'yjs' | 'compact',
) {
  workspace = await WorkspaceTesting.open({
    workspaceId: `agent-typography-${sequence++}`,
    ...(backend ? { backend } : {}),
  });
  const source = `<Crystal version="1"><Tokens id="system" name="System">
    color forge.color { ink: #151816; accent: #D2F65A; marker: #FF0000; }
    fontFamily forge.font { body: "Inter"; }
    fontSize forge.size { body: 20; }
    fontWeight forge.weight { body: 500; strong: 700; }
    lineHeight forge.leading { body: 140%; }
    letterSpacing forge.tracking { body: 0%; }
    typography forge.type { body: {"parts":{"fontFamily":"{forge.font.body}","fontSize":"{forge.size.body}","fontWeight":"{forge.weight.body}","lineHeight":"{forge.leading.body}","letterSpacing":"{forge.tracking.body}"}}; }
  </Tokens>${
    themed
      ? `<Tokens id="alternate" name="Alternate" status="disabled">fontSize forge.size { body: 32; }</Tokens>
  <Themes><ThemeGroup id="mode" name="Mode"><Theme id="local" name="Local" sets={{"system":"enabled","alternate":"enabled"}}/></ThemeGroup></Themes>`
      : ''
  }
  <Page id="p" name="P"><Frame id="root" w={400} h={200} ${themed ? 'themes={{"mode":"local"}}' : ''}>
    <Text id="copy" w={300} h={40} typography="{forge.type.body}" fill="{forge.color.ink}">${content}</Text>
  </Frame></Page></Crystal>`;
  const parsed = parse(source, { mode: 'strict' });
  expect(parsed.diagnostics).toEqual([]);
  expect(
    (
      await applyPatch(workspace, diff(fromWorkspace(workspace), parsed.doc), {
        label: 'Create',
      })
    ).rejected,
  ).toEqual([]);
}

it('reads composite typography in authoring syntax and writes it back without changing sources or appearance', async () => {
  await create();
  const before = fromWorkspace(workspace);
  const text = readWindow(before, {
    pageId: 'p',
    focusIds: ['copy'],
    maxChars: 2000,
  }).text;
  expect(text).toContain('typography="{forge.type.body}"');
  expect(text).toMatch(/<Text[^>]+>Hello<\/Text>/);
  const parsed = parse(text, { mode: 'strict', sourceDocuments: [before] });
  expect(parsed.diagnostics).toEqual([]);
  expect(parsed.doc.nodes.get('copy')).toEqual(before.nodes.get('copy'));
  expect(
    (
      await applyPatch(workspace, diff(before, parsed.doc), {
        label: 'Read back',
      })
    ).rejected,
  ).toEqual([]);
  expect(fromWorkspace(workspace).nodes.get('copy')).toEqual(
    before.nodes.get('copy'),
  );
  expect(fromWorkspace(workspace).tokenSets).toEqual(before.tokenSets);
  expect(
    (
      await applyPatch(
        workspace,
        [
          {
            op: 'token',
            action: 'set',
            setId: 'system',
            token: {
              path: 'forge.size.body',
              type: 'fontSize',
              value: { type: 'fontSize', source: '28' },
            },
          },
        ],
        { label: 'Update size' },
      )
    ).rejected,
  ).toEqual([]);
  expect(
    JSON.stringify(fromWorkspace(workspace).nodes.get('copy')!.text),
  ).toContain('"value":28');
  const standalone = print(before);
  expect(standalone).toContain('"subField"');
  expect(parse(standalone, { mode: 'strict' }).doc.nodes.get('copy')).toEqual(
    before.nodes.get('copy'),
  );
});

it('uses inherited local theme values without losing the short style or node state', async () => {
  await create(true);
  const before = fromWorkspace(workspace);
  expect(JSON.stringify(before.nodes.get('copy')!.text)).toContain(
    '"value":32',
  );
  const text = readWindow(before, {
    pageId: 'p',
    focusIds: ['copy'],
    maxChars: 2000,
  }).text;
  expect(text).toContain('typography="{forge.type.body}"');
  const parsed = parse(text, { mode: 'strict', sourceDocuments: [before] });
  expect(parsed.diagnostics).toEqual([]);
  expect(parsed.doc.nodes.get('copy')).toEqual(before.nodes.get('copy'));
  expect(parsed.doc.nodes.get('root')).toEqual(before.nodes.get('root'));
});

it('keeps a separately overridden typography field instead of rebuilding the original composite', async () => {
  await create();
  const initial = fromWorkspace(workspace).nodes.get('copy')!.attrs.bind;
  if (!initial || typeof initial !== 'object' || Array.isArray(initial))
    throw new Error('Missing bindings');
  expect(
    (
      await applyPatch(
        workspace,
        [
          {
            op: 'set',
            id: 'copy',
            attrs: {
              bind: {
                ...initial,
                'text:fontWeight': { source: '{forge.weight.strong}' },
              },
            },
            unset: [],
          },
        ],
        { label: 'Override weight' },
      )
    ).rejected,
  ).toEqual([]);
  const before = fromWorkspace(workspace);
  const text = readWindow(before, {
    pageId: 'p',
    focusIds: ['copy'],
    maxChars: 2000,
  }).text;
  expect(text).not.toContain('typography="{forge.type.body}"');
  expect(text).toContain('weight="{forge.weight.strong}"');
  const parsed = parse(text, { mode: 'strict', sourceDocuments: [before] });
  expect(parsed.diagnostics).toEqual([]);
  expect(parsed.doc.nodes.get('copy')).toEqual(before.nodes.get('copy'));
});

it('retains concrete fallback styles after the composite token is removed', async () => {
  await create();
  expect(
    (
      await applyPatch(
        workspace,
        [
          {
            op: 'token',
            action: 'remove',
            setId: 'system',
            path: 'forge.type.body',
          },
        ],
        { label: 'Remove style' },
      )
    ).rejected,
  ).toEqual([]);
  const before = fromWorkspace(workspace);
  const text = readWindow(before, {
    pageId: 'p',
    focusIds: ['copy'],
    maxChars: 2000,
  }).text;
  expect(text).not.toContain('typography="{forge.type.body}"');
  const parsed = parse(text, { mode: 'strict', sourceDocuments: [before] });
  expect(parsed.diagnostics).toEqual([]);
  expect(parsed.doc.nodes.get('copy')).toEqual(before.nodes.get('copy'));
  expect(
    parse(print(before), { mode: 'strict' }).doc.nodes.get('copy'),
  ).toEqual(before.nodes.get('copy'));
});

it('keeps explicit span styles when the stored body differs from the composite', async () => {
  await create();
  const original = fromWorkspace(workspace);
  const node = original.nodes.get('copy')!;
  const changed = parseRichText(
    '<span size={20} family="Inter" weight={800} lineHeight={{"unit":"percent","value":140}} letterSpacing={{"unit":"percent","value":0}}>Hello</span>',
    false,
  );
  expect(changed.errors).toEqual([]);
  const before = withNode(original, { ...node, text: changed.doc });
  const text = readWindow(before, {
    pageId: 'p',
    focusIds: ['copy'],
    maxChars: 2000,
  }).text;
  expect(text).not.toContain('typography="{forge.type.body}"');
  const parsed = parse(text, { mode: 'strict', sourceDocuments: [before] });
  expect(parsed.diagnostics).toEqual([]);
  expect(parsed.doc.nodes.get('copy')).toEqual(before.nodes.get('copy'));
});

it('does not introduce newly added composite fields when the node has not bound them', async () => {
  await create();
  expect(
    (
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
                  fontFamily: '{forge.font.body}',
                  fontSize: '{forge.size.body}',
                  fontWeight: '{forge.weight.body}',
                  lineHeight: '{forge.leading.body}',
                  letterSpacing: '{forge.tracking.body}',
                  paragraphSpacing: '12',
                },
              },
            },
          },
        ],
        { label: 'Add style field' },
      )
    ).rejected,
  ).toEqual([]);
  const before = fromWorkspace(workspace);
  const text = readWindow(before, {
    pageId: 'p',
    focusIds: ['copy'],
    maxChars: 2000,
  }).text;
  const parsed = parse(text, { mode: 'strict', sourceDocuments: [before] });
  expect(parsed.diagnostics).toEqual([]);
  expect(parsed.doc.nodes.get('copy')).toEqual(before.nodes.get('copy'));
});

it('preserves range colour references and italic text alongside the shared typography', async () => {
  await create(
    false,
    'Hello <i><span fill="{forge.color.marker}">world</span></i>',
  );
  const before = fromWorkspace(workspace);
  const text = readWindow(before, {
    pageId: 'p',
    focusIds: ['copy'],
    maxChars: 2000,
  }).text;
  expect(text).toContain('typography="{forge.type.body}"');
  expect(text).toContain('{forge.color.marker}');
  expect(text).toContain('<i>');
  const parsed = parse(text, { mode: 'strict', sourceDocuments: [before] });
  expect(parsed.diagnostics).toEqual([]);
  expect(parsed.doc.nodes.get('copy')).toEqual(before.nodes.get('copy'));
  expect(
    (
      await applyPatch(workspace, diff(before, parsed.doc), {
        label: 'Read mixed text back',
      })
    ).rejected,
  ).toEqual([]);
  expect(fromWorkspace(workspace).nodes.get('copy')).toEqual(
    before.nodes.get('copy'),
  );
});

it.each(['yjs', 'compact'] as const)(
  'writes a short read back without changing a precise bound range paint on %s',
  async (backend) => {
    await create(
      false,
      'Hello <span fill="{forge.color.accent}">world</span>',
      backend,
    );
    const liveText = () =>
      textFragmentToPmJson(
        workspace.getPage('p')!.sceneGraph.getNode('copy')!.components.text!
          .doc,
      );
    const liveBefore = liveText();
    const before = fromWorkspace(workspace);
    const text = readWindow(before, {
      pageId: 'p',
      focusIds: ['copy'],
      maxChars: 2000,
    }).text;
    expect(text).toContain('typography="{forge.type.body}"');
    const parsed = parse(text, { mode: 'strict', sourceDocuments: [before] });
    expect(parsed.diagnostics).toEqual([]);
    expect(diff(before, parsed.doc)).toEqual([]);
    expect(
      (
        await applyPatch(workspace, diff(before, parsed.doc), {
          label: 'Read precise paint back',
        })
      ).rejected,
    ).toEqual([]);
    expect(liveText()).toEqual(liveBefore);
    expect(fromWorkspace(workspace).nodes.get('copy')).toEqual(
      before.nodes.get('copy'),
    );
  },
);
