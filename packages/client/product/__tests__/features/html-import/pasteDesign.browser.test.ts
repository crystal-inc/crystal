import { beforeEach, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { notify } from '@repo/ui-kit/feedback/notify';
import { pasteDesign } from '@/features/editor/core/operations/pasteDesign';
import { pendingImports } from '@/features/editor/core/operations/landing/pendingImports';
import { recognizePastedDesign } from '@/features/editor/core/operations/recognizePastedDesign';
import type { DesignLead } from '@/features/import-jobs/core/pastedDesign';
import { currentLayoutFigArchive } from '../figma-import/_currentLayoutFigFile';

vi.mock('@repo/ui-kit/feedback/notify', () => ({ notify: vi.fn() }));
const observed = vi.hoisted(() => vi.fn());
vi.mock('@/features/product-analytics/core/observe', () => ({
  observeProduct: observed,
}));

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

/** Layers copied in Figma. */
const copied = (archive: Uint8Array) =>
  `<span data-buffer="<!--(figma)${btoa(String.fromCharCode(...archive))}(/figma)-->"></span>`;

beforeEach(() => vi.mocked(notify).mockClear());

async function open() {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  const page = doc.getPages()[0]!;
  const gone = new AbortController();
  const paste = async (html: string, plain = '') =>
    pasteDesign(doc, (await recognizePastedDesign({ html, plain }))!, {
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

it('counts what it left out, and why nothing came', async () => {
  const { doc, paste } = await open();
  const strange = { ...shader, label: 'New', component: 'ShaderFromTheFuture' };
  expect(await paste(paper({ a: box('Home'), b: strange }))).not.toEqual([]);
  expect(observed.mock.calls.map(([event]) => event)).toContainEqual(
    expect.objectContaining({ type: 'import.warning', source: 'paper' }),
  );
  expect(notify).not.toHaveBeenCalled();
  observed.mockClear();
  await paste('<!--<paper-paste-start data-embed="{}"></paper-paste-start>-->');
  expect(observed.mock.calls.map(([event]) => event)).toEqual([
    { type: 'import.failed', source: 'paper', code: 'invalid-page' },
  ]);
  await doc.destroy();
});

it('lands layers from Figma as themselves, as one undo step', async () => {
  const { doc, graph, paste } = await open();
  const [id, ...others] = await paste(copied(currentLayoutFigArchive()));
  expect(others).toEqual([]);
  const frame = graph.getNode(id!)!;
  expect(frame.name).toBe('Wrapped frame');
  expect(frame.components.transform).toMatchObject({
    x: 450,
    y: 360,
    width: 100,
    height: 80,
  });
  expect(graph.getChildIds(id!)).toHaveLength(3);
  expect(notify).not.toHaveBeenCalled();
  doc.undo.undo();
  expect(graph.getAllNodes().size).toBe(0);

  expect(await paste(copied(new Uint8Array([1, 2, 3])))).toEqual([]);
  expect(notify).toHaveBeenCalledTimes(1);
  expect(graph.getAllNodes().size).toBe(0);
  await doc.destroy();
});

it('holds the place of a design that is slow to read, then names and sizes it', async () => {
  const { doc, graph } = await open();
  const figma = (await recognizePastedDesign({
    html: copied(currentLayoutFigArchive()),
    plain: '',
  }))!;
  let read!: (lead: DesignLead | null) => void;
  let convert!: () => void;
  const done = pasteDesign(
    doc,
    {
      ...figma,
      lead: new Promise((resolve) => (read = resolve)),
      convert: async (signal) => {
        await new Promise<void>((resolve) => (convert = resolve));
        return figma.convert(signal);
      },
    },
    {
      pageId: doc.getPages()[0]!.id,
      center: { x: 500, y: 400 },
      signal: new AbortController().signal,
    },
  );
  const held = () => graph.getNode(graph.getRootIds()[0]!);
  await vi.waitFor(() => expect(held()?.name).toBe('Figma design'));
  read({ name: 'Card', size: { width: 300, height: 200 } });
  await vi.waitFor(() => expect(held()?.name).toBe('Card'));
  expect(held()!.components.transform).toMatchObject({
    x: 350,
    y: 300,
    width: 300,
    height: 200,
  });
  // A copy too large to read twice says it only once converted.
  read(null);
  convert();
  const [id] = await done;
  expect(graph.getNode(id!)).toMatchObject({
    name: 'Wrapped frame',
    components: { transform: { x: 450, y: 360, width: 100, height: 80 } },
  });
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

it('lands a piece of HTML as itself, with no page around it', async () => {
  const { doc, graph, paste } = await open();
  const land = async (code: string) => {
    const [id] = await paste('', code);
    const { name, components } = graph.getNode(id!)!;
    const { width, height } = components.transform;
    return { id: id!, name, width, height };
  };
  const card = await land(
    '<style>.card{width:80px;height:40px;background:#f00}</style><div class="card"><p>Hello</p></div>',
  );
  expect(card).toMatchObject({ name: 'HTML', width: 80, height: 40 });
  expect(graph.getNode(card.id)!.components.fills!.fills).toHaveLength(1);
  const tile = await land(
    '<style>body > .tile{width:60px;height:30px;background:#f00}</style><div class="tile"></div>',
  );
  expect(tile).toMatchObject({ width: 60, height: 30 });
  // Several side by side come in one frame.
  const two = await land(
    '<div style="height:30px;background:#f00"></div><div style="height:20px;background:#0f0"></div>',
  );
  expect(two.height).toBe(50);
  expect(graph.getChildIds(two.id)).toHaveLength(2);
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
