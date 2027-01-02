import { afterEach, describe, expect, it, vi } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import type { SourceImportIR } from '@repo/engine/import';
import type { LandingHandle, LandingPort } from '@repo/renderer';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { CanvasEngineResetPort } from '@/features/editor/core/engine/currentCanvasEngine';
import { holdImportPlace } from '@/features/editor/core/operations/landing/holdImportPlace';
import { pendingImports } from '@/features/editor/core/operations/landing/pendingImports';

function ir(): SourceImportIR {
  const node = createNode('frame', {
    transform: { x: 0, y: 0, width: 400, height: 300 },
  });
  node.id = 'page';
  node.name = 'page';
  return {
    pages: [
      {
        meta: { name: 'Imported' },
        nodes: [node],
        rootIds: ['page'],
        imageNodeAssets: new Map(),
      },
    ],
    assets: new Map(),
    warnings: [],
  };
}

/** A canvas that stages the landing but never renders the frame that readies it. */
function frozenCanvas(settled: Promise<unknown> = new Promise(() => {})) {
  const calls: string[] = [];
  const claimed: string[] = [];
  const handle = {
    id: 1,
    inert: false,
    claim: (ids: Iterable<string>) => claimed.push(...ids),
    end: () => calls.push('end'),
    cancel: () => calls.push('cancel'),
    ready: new Promise<boolean>(() => {}),
    release: () => calls.push('release'),
    settled,
    onProgress: () => () => {},
  } as unknown as LandingHandle;
  const landings = {
    beginLanding: () => handle,
  } as unknown as LandingPort;
  const engine = { id: 'frozen', landings } as unknown as CanvasEngineResetPort;
  return { engine, calls, claimed };
}

function stubPage(visibilityState: 'visible' | 'hidden') {
  const target = new EventTarget();
  const page = Object.assign(target, { visibilityState });
  vi.stubGlobal('document', page);
  return {
    hide() {
      page.visibilityState = 'hidden';
      target.dispatchEvent(new Event('visibilitychange'));
    },
    show() {
      page.visibilityState = 'visible';
      target.dispatchEvent(new Event('visibilitychange'));
    },
  };
}

const settles = (promise: Promise<unknown>, within = 5_000) =>
  Promise.race([
    promise.then(() => true),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), within)),
  ]);

async function hold(engine: CanvasEngineResetPort, signal?: AbortSignal) {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  const pageId = doc.getPages()[0]!.id;
  const place = await holdImportPlace({
    doc,
    pageId,
    label: 'Import web page',
    frame: { x: 0, y: 0, width: 400, height: 300, name: 'example.com' },
    engine,
    signal,
  });
  return { doc, pageId, place };
}

describe('holdImportPlace', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('reveals without the canvas when the page is hidden', async () => {
    stubPage('hidden');
    const { engine, calls } = frozenCanvas();
    const { doc, pageId, place } = await hold(engine);
    const shown = place.fill(ir());
    expect(await settles(shown)).toBe(true);
    const roots = [...((await shown) ?? new Map()).values()];
    expect(roots).toHaveLength(1);
    const graph = doc.getPage(pageId)!.sceneGraph;
    expect(graph.getNode(roots[0]!)?.components.appearance.visible).toBe(true);
    expect(doc.outboundHeld).toBe(false);
    // The canvas keeps staging: it reveals the prepared content once it renders again.
    expect(calls).not.toContain('cancel');
    expect(calls).toContain('release');
  });

  it('says once the user takes it away, but not that it was given up', async () => {
    const [deleted, cancelled] = [
      await hold(frozenCanvas().engine),
      await hold(frozenCanvas().engine),
    ];
    const graph = deleted.doc.getPage(deleted.pageId)!.sceneGraph;
    graph.removeNode(deleted.place.placeholderIds()[0]!);
    cancelled.place.cancel();
    await Promise.resolve();
    expect(deleted.place.takenAway.aborted).toBe(true);
    expect(cancelled.place.takenAway.aborted).toBe(false);
  });

  it('leaves nothing once its signal ends it, before the content or while it is written', async () => {
    const early = await hold(frozenCanvas().engine, AbortSignal.abort());
    const gone = new AbortController();
    const late = await hold(frozenCanvas().engine, gone.signal);
    const writing = late.place.fill(ir());
    gone.abort();
    expect(await writing).toBeNull();
    expect(await early.place.fill(ir())).toBeNull();
    for (const { doc, pageId } of [early, late])
      expect(doc.getPage(pageId)!.sceneGraph.getAllNodes().size).toBe(0);
  });

  it('keeps content that shows when its signal ends later', async () => {
    stubPage('hidden');
    const gone = new AbortController();
    const held = await hold(frozenCanvas().engine, gone.signal);
    const shown = await held.place.fill(ir());
    gone.abort();
    const graph = held.doc.getPage(held.pageId)!.sceneGraph;
    expect(graph.getRootIds()).toEqual([...shown!.values()]);
  });

  it('claims only the content roots for the canvas landing', async () => {
    stubPage('hidden');
    const { engine, claimed } = frozenCanvas();
    const { place } = await hold(engine);
    const placeholders = place.placeholderIds();
    const shown = await place.fill(ir());
    expect(claimed).toEqual([...(shown ?? new Map()).values()]);
    expect(claimed.some((id) => placeholders.includes(id))).toBe(false);
  });

  it('stops waiting for the canvas once the page is hidden', async () => {
    const page = stubPage('visible');
    const { engine } = frozenCanvas();
    const { place } = await hold(engine);
    const shown = place.fill(ir());
    expect(await settles(shown, 100)).toBe(false);
    page.hide();
    expect(await settles(shown)).toBe(true);
  });

  it('keeps the canvas landing through a brief hide', async () => {
    const page = stubPage('visible');
    const { engine, calls } = frozenCanvas();
    const { doc, place } = await hold(engine);
    const shown = place.fill(ir());
    expect(await settles(shown, 100)).toBe(false);
    page.hide();
    expect(await settles(shown)).toBe(true);
    page.show();
    expect(doc.outboundHeld).toBe(false);
    expect(calls).toEqual(['end', 'release']);
  });

  it('hides the content in the document once the canvas stops staging it', async () => {
    stubPage('visible');
    const { engine } = frozenCanvas(Promise.resolve('superseded'));
    const { doc, pageId, place } = await hold(engine);
    const shown = place.fill(ir());
    expect(await settles(shown, 100)).toBe(false);
    const graph = doc.getPage(pageId)!.sceneGraph;
    const roots = graph
      .getRootIds()
      .filter((id) => !place.placeholderIds().includes(id));
    expect(roots).toHaveLength(1);
    expect(graph.getNode(roots[0]!)?.components.appearance.visible).toBe(false);
  });

  it('stops listing a frame the user deleted while the page is captured', async () => {
    const { doc, pageId, place } = await hold(frozenCanvas().engine);
    const [frame] = place.placeholderIds();
    expect(pendingImports.isPlaceholder(frame!)).toBe(true);
    const graph = doc.getPage(pageId)!.sceneGraph;
    await doc.atomic('Delete', () => graph.removeNode(frame!));
    await vi.waitFor(() =>
      expect(pendingImports.isPlaceholder(frame!)).toBe(false),
    );
    expect(await place.fill(ir())).toBeNull();
    expect(graph.getRootIds()).toEqual([]);
  });
});
