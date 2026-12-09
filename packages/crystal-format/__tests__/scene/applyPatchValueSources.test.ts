import { afterEach, expect, it, vi } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import { parseTokenId, type TokenType } from '@repo/engine/tokens';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  WorkspaceActionRunner,
  setPropertySource,
  type WorkspaceDoc,
} from '@repo/workspace';
import { applyPatch } from '../../src/scene/applyPatch';
import { fromWorkspace } from '../../src/scene/fromWorkspace';

let doc: WorkspaceDoc;
afterEach(async () => {
  await doc?.destroy();
});

/** A rect whose width is bound to `size.box`: 40 under the Light theme, 120 under Dark. */
async function seed(): Promise<{ pageId: string }> {
  doc = await WorkspaceTesting.open({ workspaceId: 'patch-value-sources' });
  const page = doc.getPages()[0]!;
  const rect = createTestNode('rect');
  rect.id = 'box';
  page.sceneGraph.addNode(rect);
  const token = (setId: string, source: string) => {
    const id = parseTokenId(`${setId}-box`);
    const type: TokenType = 'sizing';
    doc.tokenStore.setToken(setId, id, {
      id,
      setId,
      path: 'size.box',
      name: 'size.box',
      type,
      value: { type, source } as never,
    });
  };
  doc.tokenStore.addSet({ id: 'light-set', name: 'Light', tokens: {} });
  doc.tokenStore.addSet({ id: 'dark-set', name: 'Dark', tokens: {} });
  token('light-set', '40');
  token('dark-set', '120');
  doc.tokenThemeStore.createGroup({ id: 'scheme', name: 'Scheme' });
  for (const [id, enabled, disabled] of [
    ['light', 'light-set', 'dark-set'],
    ['dark', 'dark-set', 'light-set'],
  ] as const)
    doc.tokenThemeStore.createTokenTheme({
      id,
      name: id,
      groupId: 'scheme',
      sets: [
        { setId: enabled, status: 'enabled' },
        { setId: disabled, status: 'disabled' },
      ],
    });
  doc.tokenThemeStore.selectTokenTheme('scheme', 'light');
  await new WorkspaceActionRunner(doc).run('Bind', (mutation) =>
    setPropertySource(doc, mutation, {
      pageId: page.id,
      sceneTarget: { kind: 'node', nodeId: 'box' },
      bindingTarget: { kind: 'transform', field: 'width' },
      authoredSource: '{size.box}',
    }),
  );
  return { pageId: page.id };
}

const width = (pageId: string) =>
  doc.getPage(pageId)!.sceneGraph.getNode('box')!.components.transform.width;

it("re-resolves a node's bound properties when a patch sets its Theme override, in one undo step", async () => {
  const { pageId } = await seed();
  expect(width(pageId)).toBe(40);
  const before = doc.undo.undoStackLength;
  const result = await applyPatch(
    doc,
    [
      {
        op: 'set',
        id: 'box',
        attrs: { themes: { scheme: 'dark' } },
        unset: [],
      },
    ],
    {
      label: 'Agent',
      authority: { kind: 'agent' },
    },
  );
  expect(result.rejected).toEqual([]);
  expect(width(pageId)).toBe(120);
  expect(doc.undo.undoStackLength).toBe(before + 1);
  await doc.undo.undoAsync();
  expect(width(pageId)).toBe(40);
});

it('re-resolves bound properties when a patch changes the Token they read', async () => {
  const { pageId } = await seed();
  const token = fromWorkspace(doc).tokenSets.find(
    (set) => set.id === 'light-set',
  )!.tokens[0]!;
  const result = await applyPatch(
    doc,
    [
      {
        op: 'token',
        action: 'set',
        setId: 'light-set',
        token: { ...token, value: { ...token.value, source: '64' } as never },
      },
    ],
    { label: 'Agent', authority: { kind: 'agent' } },
  );
  expect(result.rejected).toEqual([]);
  expect(width(pageId)).toBe(64);
});

it('resolves a newly added consumer once when its Token changes in the same patch', async () => {
  const { pageId } = await seed();
  const source = fromWorkspace(doc);
  const box = source.nodes.get('box')!;
  const token = source.tokenSets.find((set) => set.id === 'light-set')!
    .tokens[0]!;
  const resolved = vi.spyOn(doc.propertySourceDiagnostics, 'resolve');
  const result = await applyPatch(
    doc,
    [
      {
        op: 'token',
        action: 'set',
        setId: 'light-set',
        token: { ...token, value: { type: 'sizing', source: '64' } },
      },
      { op: 'add', node: { ...box, id: 'new-box' }, index: 1 },
    ],
    { label: 'Agent' },
  );
  expect(result.rejected).toEqual([]);
  expect(
    doc.getPage(pageId)!.sceneGraph.getNode('new-box')!.components.transform
      .width,
  ).toBe(64);
  expect(
    resolved.mock.calls.filter(
      ([address]) =>
        address.sceneTarget.kind === 'node' &&
        address.sceneTarget.nodeId === 'new-box',
    ),
  ).toHaveLength(1);
});
