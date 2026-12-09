import type { LocalAgentEditorWorkObserver } from '@repo/api-contracts/local-ai/helper';
import { expect, it, vi } from 'vitest';
import {
  fromWorkspace,
  print,
  restrictToRenderScope,
} from '@repo/crystal-format';
import { createInstanceNode, createNode } from '@repo/engine/nodes';
import { WorkspaceDoc } from '@repo/workspace';
import { LocalAgentEditorRequestError } from '@/platform';
import { MAIN_THREAD_WRITE_SLICES } from '@/shared/mainThreadWriteSlices';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
import {
  LOCAL_GEOMETRY_LIMITS,
  measureLocalGeometry,
  measureRevisionGeometry,
} from '@/features/agent/local/editor-requests/measureLocalGeometry';
import { crystalPage, fixedGlyphProvider, noFonts } from './_fixtures';

const ROW = crystalPage(`
    <Frame id="f" x={0} y={0} w={200} h={100} layout="row" gap={10} padding={20}>
      <Rect id="a" x={0} y={0} w={30} h={30} />
      <Rect id="b" x={0} y={0} w={30} h={30} />
    </Frame>`);

it('counts foreign component dependencies even when their Compact page has never opened', async () => {
  const seed = await WorkspaceDoc.createEphemeral({
    workspaceId: 'cold-library',
  });
  const page = seed.getPages()[0]!;
  const library = seed.getPage(seed.addPage('Library'))!;
  const local = createNode('frame');
  const board = createNode('frame');
  const variant = createNode('frame', {
    componentVariant: { coordinates: {} },
  });
  const set = createNode('frame', {
    componentSet: { defaultVariantId: variant.id, variantAxes: [] },
  });
  const instance = createInstanceNode({
    componentSetId: set.id,
    variantId: variant.id,
    transform: variant.components.transform,
  });
  let compact: WorkspaceDoc | undefined;
  let view: ReturnType<typeof createPageCanvasSession> | undefined;
  try {
    library.sceneGraph.batchUpdate(() => {
      library.sceneGraph.addNode(set);
      library.sceneGraph.addNode(variant, set.id);
      for (let i = 0; i < LOCAL_GEOMETRY_LIMITS.maxNodes; i++)
        library.sceneGraph.addNode(createNode('rect'), variant.id);
    });
    page.sceneGraph.addNode(local);
    page.sceneGraph.addNode(board);
    page.sceneGraph.addNode(instance, board.id);
    const model = fromWorkspace(seed);
    compact = await WorkspaceDoc.createCompactFromWorkspace(seed, {
      eagerPages: false,
      firstPageId: page.id,
    });
    view = createPageCanvasSession(
      compact,
      compact.getPage(page.id)!,
      {
        viewId: 'canvas',
        paneId: 'main',
        resource: { kind: 'canvas', key: compact.id },
      },
      () => true,
    );
    const revision = compact.getRevision();
    const request = (id: string) => ({
      op: 'geometry' as const,
      documentId: seed.id,
      revision,
      rootIds: [id],
      crystal: print(restrictToRenderScope(model, { rootIds: [id] })),
    });
    const deps = { provider: fixedGlyphProvider, fonts: noFonts };
    const live = { ...deps, liveCanvas: view.session };
    expect(await measureRevisionGeometry(request(local.id), live)).toEqual(
      await measureLocalGeometry(request(local.id), deps),
    );
    expect(compact.compactDocument!.isPageLoaded(library.id)).toBe(false);
    const oversized = request(board.id);
    await expect(measureLocalGeometry(oversized, deps)).rejects.toMatchObject({
      code: 'too-large',
    });
    expect(await measureRevisionGeometry(oversized, live)).toBeUndefined();
    expect(compact.compactDocument!.isPageLoaded(library.id)).toBe(false);
    // The same dependency is ineligible after the library has opened.
    expect(
      compact.getPage(library.id)!.sceneGraph.getNode(set.id),
    ).toBeDefined();
    expect(await measureRevisionGeometry(oversized, live)).toBeUndefined();
  } finally {
    view?.close();
    await compact?.destroy();
    await seed.destroy();
  }
});

it('reports an auto-layout child at its projected box, not the stated one', async () => {
  const observer = vi.fn<LocalAgentEditorWorkObserver>();
  const result = await measureLocalGeometry(
    { op: 'geometry', documentId: 'doc', crystal: ROW, rootIds: ['f'] },
    { provider: fixedGlyphProvider, fonts: noFonts, observer },
  );
  const events = observer.mock.calls.map(([event]) => event);
  expect(
    events
      .filter((event) => event.state === 'started')
      .map(({ stage, execution }) => [stage, execution]),
  ).toEqual([
    ['parse', 'sync'],
    ['build', 'async'],
    ['fonts', 'async'],
    ['geometry', 'sync'],
  ]);
  expect(events.at(-1)).toMatchObject({
    stage: 'geometry',
    state: 'completed',
    itemCount: 3,
  });
  const boxes = new Map(result.boxes);
  expect(result.op).toBe('geometry');
  expect(result.diagnostics).toEqual([]);
  expect(boxes.get('a')).toMatchObject({ x: 20, y: 20, width: 30, height: 30 });
  expect(boxes.get('b')).toMatchObject({ x: 60, y: 20 });
  expect(boxes.get('b')).toEqual(
    expect.objectContaining({ rotation: 0, skew: 0, flipHorizontal: false }),
  );
});

it('measures the design it was sent, whatever the open document holds', async () => {
  const measureText = vi.fn(fixedGlyphProvider.measureText);
  // The request's design names a node no open document has: it is still measured.
  const result = await measureLocalGeometry(
    {
      op: 'geometry',
      documentId: 'doc',
      crystal: crystalPage(
        `    <Text id="fresh" x={0} y={0} w={300} h={40} autoResize="auto-width">Hello</Text>`,
      ),
      rootIds: ['fresh'],
    },
    { provider: { ...fixedGlyphProvider, measureText }, fonts: noFonts },
  );
  expect(new Map(result.boxes).has('fresh')).toBe(true);
  expect(new Map(result.textExtents).get('fresh')).toEqual({
    width: 50,
    height: 20,
  });
  // No face is resident for the text's font: its extent is an estimate.
  expect(result.substitutedFontIds).toEqual(['fresh']);
  // Projecting the auto-width box and reporting its content extent use the same paragraph.
  expect(measureText).toHaveBeenCalledTimes(1);
});

it('yields while building fallback geometry and resolves the token-bound layout', async () => {
  const yieldToHost = vi.spyOn(MAIN_THREAD_WRITE_SLICES, 'yield');
  try {
    const result = await measureLocalGeometry(
      {
        op: 'geometry',
        documentId: 'doc',
        rootIds: ['row'],
        crystal: `<Crystal version="1">
        <Tokens id="base" name="Base">space.gap: spacing = "24"</Tokens>
        <Page id="p" name="Home">
          <Frame id="row" w={200} h={50} layout="row" gap={4} padding={0} bind={{"layout:gap":{"source":"{space.gap}"}}}>
            <Rect id="a" w={10} h={10} />
            <Rect id="b" w={10} h={10} />
          </Frame>
        </Page>
      </Crystal>`,
      },
      { provider: fixedGlyphProvider, fonts: noFonts },
    );

    expect(yieldToHost).toHaveBeenCalled();
    expect(result.diagnostics).toEqual([]);
    expect(new Map(result.boxes).get('b')).toMatchObject({ x: 34 });
  } finally {
    yieldToHost.mockRestore();
  }
});

it('answers unavailable when the canvas has no text metrics yet', async () => {
  const pending = measureLocalGeometry(
    { op: 'geometry', documentId: 'doc', crystal: ROW, rootIds: ['f'] },
    { provider: null, fonts: noFonts },
  );
  await expect(pending).rejects.toBeInstanceOf(LocalAgentEditorRequestError);
  await expect(pending).rejects.toMatchObject({
    code: 'unavailable',
    message: 'canvas not ready',
  });
});
