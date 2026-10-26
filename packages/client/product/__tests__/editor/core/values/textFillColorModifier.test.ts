import { afterEach, expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  buildTextDocFragment,
  captureTextRange,
  createNode,
  readTextFillRuns,
  textFragmentToPmJson,
} from '@repo/engine/nodes';
import { solidFill } from '@repo/paint';
import type { WorkspaceDoc } from '@repo/workspace';
import { releaseWorkspaceCollaboration } from '@/features/editor/core/workspace/collaboration/documentPresence';
import {
  setColorBase,
  setColorModifier,
} from '@/features/editor/core/operations/values/setColorModifier';
const docs: WorkspaceDoc[] = [];
afterEach(async () => {
  for (const doc of docs.splice(0)) {
    releaseWorkspaceCollaboration(doc);
    await doc.destroy();
  }
});
const target = {
  kind: 'fill',
  fillKey: 'run',
  field: 'paint',
  itemIndex: 0,
} as const;
const modifier = { type: 'alpha', value: '0.4', space: 'srgb' } as const;
async function fixture() {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  docs.push(doc);
  const page = doc.getPages()[0]!;
  const node = createNode('text');
  const fill = { ...solidFill({ r: 1, g: 0, b: 0, a: 1 }), referenceId: 'run' };
  node.components.text!.doc = buildTextDocFragment([
    {
      runs: [
        { text: 'hello', marks: [{ type: 'fills', attrs: { value: [fill] } }] },
      ],
    },
  ]);
  page.sceneGraph.addNode(node);
  doc.undo.clear();
  const read = () => page.sceneGraph.getNode(node.id)!;
  const colors = () =>
    readTextFillRuns(
      read().components.text!.doc,
      read().components.fills!.fills,
    ).map((run) => run.fills[0]!.paint);
  return {
    doc,
    page,
    nodeId: node.id,
    read,
    colors,
    scene: { doc, page, graph: page.sceneGraph },
  };
}
it('applies a modifier to the displayed whole text Fill and undoes in one step', async () => {
  const { doc, nodeId, read, colors, scene } = await fixture();
  const before = textFragmentToPmJson(read().components.text!.doc);
  expect(
    await setColorModifier(
      { nodeId, target, modifier, baseSource: '#ff0000' },
      scene,
    ),
  ).toEqual({ ok: true });
  expect(colors()).toEqual([
    { type: 'solid', color: { r: 1, g: 0, b: 0, a: 0.4 } },
  ]);
  expect(await setColorModifier({ nodeId, target, modifier }, scene)).toEqual({
    ok: true,
  });
  expect(doc.undo.undoStackLength).toBe(1);
  doc.undo.undo();
  expect(textFragmentToPmJson(read().components.text!.doc)).toEqual(before);
});
it('reads a recaptured range source for base edits and removes a literal modifier', async () => {
  const { nodeId, read, colors, scene } = await fixture();
  const range = captureTextRange(read().components.text!.doc, {
    from: 2,
    to: 5,
  });
  expect(
    (
      await setColorModifier(
        {
          nodeId,
          target: { ...target, range },
          modifier,
          baseSource: '#ff0000',
        },
        scene,
      )
    ).ok,
  ).toBe(true);
  // Portable range handles address the same scope after a snapshot is restored.
  const recaptured = { ...target, range: { from: 2, to: 5 } };
  expect(
    await setColorBase(
      { nodeId, target: recaptured, source: '#0000ff' },
      scene,
    ),
  ).toEqual({ ok: true });
  expect(colors()).toEqual([
    { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
    { type: 'solid', color: { r: 0, g: 0, b: 1, a: 0.4 } },
    { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
  ]);
  expect(
    await setColorModifier(
      { nodeId, target: recaptured, modifier: null },
      scene,
    ),
  ).toEqual({ ok: true });
  expect(colors()[1]).toEqual({
    type: 'solid',
    color: { r: 0, g: 0, b: 1, a: 1 },
  });
  expect(read().components.valueSources?.sources ?? {}).toEqual({});
});
it('rejects invalid modifiers without changing visible text, bindings, or undo', async () => {
  const { doc, nodeId, read, scene } = await fixture();
  const before = textFragmentToPmJson(read().components.text!.doc);
  expect(
    (
      await setColorModifier(
        {
          nodeId,
          target,
          modifier: { ...modifier, value: '{missing}' },
          baseSource: '#ff0000',
        },
        scene,
      )
    ).ok,
  ).toBe(false);
  expect(textFragmentToPmJson(read().components.text!.doc)).toEqual(before);
  expect(read().components.valueSources).toBeUndefined();
  expect(doc.undo.undoStackLength).toBe(0);
});

it('removes a literal source whose paint already equals its unmodified base', async () => {
  const { nodeId, page, read, scene } = await fixture();
  const sourceTarget = {
    ...target,
    range: captureTextRange(read().components.text!.doc, { from: 1, to: 6 }),
  };
  const { bindingTargetKey } = await import('@repo/engine/tokens');
  page.sceneGraph.updateComponent(nodeId, 'valueSources', {
    sources: { [bindingTargetKey(sourceTarget)]: { source: '#ff0000' } },
  });
  expect(
    await setColorModifier(
      { nodeId, target: sourceTarget, modifier: null },
      scene,
    ),
  ).toEqual({ ok: true });
  expect(read().components.valueSources?.sources ?? {}).toEqual({});
});

it('keeps the Token binding when its modifier is removed', async () => {
  const { doc, nodeId, read, colors, scene } = await fixture();
  const { parseTokenId } = await import('@repo/engine/tokens');
  const id = parseTokenId('red');
  doc.tokenStore.addSet({
    id: 'colors',
    name: 'Colors',
    tokens: {
      [id]: {
        id,
        name: 'red',
        path: 'red',
        type: 'color',
        setId: 'colors',
        value: { type: 'color', source: '#ff0000' },
      },
    },
  });
  const { setNumericPropertySource } =
    await import('@/features/editor/core/operations/values/setValueSource');
  expect(
    (
      await setNumericPropertySource({
        doc,
        pageId: scene.page.id,
        sceneTarget: { kind: 'node', nodeId },
        target,
        text: '{red}',
      })
    ).ok,
  ).toBe(true);
  expect(await setColorModifier({ nodeId, target, modifier }, scene)).toEqual({
    ok: true,
  });
  expect(
    await setColorModifier({ nodeId, target, modifier: null }, scene),
  ).toEqual({ ok: true });
  expect(colors()).toEqual([
    { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
  ]);
  expect(Object.values(read().components.valueSources!.sources)).toEqual([
    { source: '{red}' },
  ]);
});
