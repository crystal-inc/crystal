import { beforeEach, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { notify } from '@repo/ui-kit/feedback/notify';
import { pasteDesign } from '@/features/editor/core/operations/pasteDesign';
import { pendingImports } from '@/features/editor/core/operations/landing/pendingImports';
import { recognizeDesign } from '@/features/html-import/core/recognizeDesign';

vi.mock('@repo/ui-kit/feedback/notify', () => ({ notify: vi.fn() }));

const box = (label: string) => ({
  label,
  labelIsModified: true,
  component: 'Frame',
  styles: { width: '200px', height: '100px', backgroundColor: 't:ink' },
});
const shader = {
  label: 'Sky',
  component: 'ShaderMeshGradient',
  styles: { width: '80px', height: '40px' },
  props: { speed: 0, distortion: 0.4 },
  propMeta: { colors: [{ color: '#ff0000' }, { color: '#0000ff' }] },
};
const paper = (nodes: Record<string, object>, more: object = {}) =>
  `<!--<paper-paste-start data-embed="${JSON.stringify({
    topLevelNodeIds: Object.keys(nodes),
    nodes,
    tokens: { 't:ink': { name: 'ink', type: 'color', value: '#112233' } },
    ...more,
  })}"></paper-paste-start>-->`;

beforeEach(() => vi.mocked(notify).mockClear());

async function open() {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  const page = doc.getPages()[0]!;
  const gone = new AbortController();
  const paste = async (html: string, plain = '') =>
    pasteDesign(doc, (await recognizeDesign({ html, plain }))!, {
      pageId: page.id,
      center: { x: 500, y: 400 },
      signal: gone.signal,
    });
  return { doc, graph: page.sceneGraph, gone, paste };
}

it('lands layers from Paper around the middle, with their tokens, as one undo step', async () => {
  const { doc, graph, paste } = await open();
  const ids = await paste(
    paper(
      { a: box('Home'), b: box('About') },
      { positions: { a: [0, 0], b: [300, 0] } },
    ),
  );
  expect(
    ids.map((id) => {
      const { name, components } = graph.getNode(id)!;
      const { x, y } = components.transform;
      return [name, x, y];
    }),
  ).toEqual([
    ['Home', 250, 350],
    ['About', 550, 350],
  ]);
  expect(graph.getRootIds()).toEqual(ids);
  expect(doc.tokenStore.getSets().size).toBe(1);
  expect(
    Object.values(graph.getNode(ids[0]!)!.components.valueSources!.sources),
  ).toMatchObject([{ source: '{ink}' }]);

  // The same again uses the same tokens.
  await paste(paper({ a: box('Home') }));
  const [set] = doc.tokenStore.getSets().values();
  expect([doc.tokenStore.getSets().size, set!.tokens.size]).toEqual([1, 1]);
  doc.undo.undo();
  doc.undo.undo();
  expect(graph.getAllNodes().size).toBe(0);
  expect(doc.tokenStore.getSets().size).toBe(0);
  await doc.destroy();
});

it('lands a shader from Paper as a shader', async () => {
  const { doc, paste } = await open();
  await paste(
    paper(
      {
        a: { ...box('Hero'), styles: { width: '80px', height: '40px' } },
        b: shader,
      },
      { topLevelNodeIds: ['a'], parentToChildrenIndex: { a: ['b'] } },
    ),
  );
  expect(notify).not.toHaveBeenCalled();
  expect(doc.programs.list()).toHaveLength(1);
  await doc.destroy();
});

it('lands HTML code', async () => {
  const { doc, graph, paste } = await open();
  const [id] = await paste('', '<div style="width:80px"><p>Hello</p></div>');
  expect(graph.getNode(id!)).toMatchObject({ name: 'HTML' });
  expect(
    [...graph.getAllNodes().values()].some(({ type }) => type === 'text'),
  ).toBe(true);
  await doc.destroy();
});

it('leaves nothing when its frame is deleted or the canvas goes', async () => {
  for (const how of ['delete', 'close'] as const) {
    const { doc, graph, gone, paste } = await open();
    const done = paste(paper({ a: box('Home') }));
    await vi.waitFor(() => expect(graph.getRootIds()).toHaveLength(1));
    if (how === 'close') gone.abort();
    else
      await doc.atomic('Delete', () => {
        graph.removeNode(graph.getRootIds()[0]!);
      });
    expect(await done).toEqual([]);
    expect(graph.getAllNodes().size).toBe(0);
    expect(doc.tokenStore.getSets().size).toBe(0);
    expect(pendingImports.placeholderIds()).toEqual([]);
    await doc.destroy();
  }
  expect(notify).not.toHaveBeenCalled();
});

it('says why a design cannot be pasted, and leaves nothing', async () => {
  const { doc, graph, paste } = await open();
  expect(
    await paste('<!--<paper-paste-start {oops</paper-paste-start-->'),
  ).toEqual([]);
  expect(notify).toHaveBeenCalledExactlyOnceWith(
    expect.stringContaining('This is not a design copied from Paper'),
    { severity: 'error' },
  );
  expect(graph.getAllNodes().size).toBe(0);
  await doc.destroy();
});
