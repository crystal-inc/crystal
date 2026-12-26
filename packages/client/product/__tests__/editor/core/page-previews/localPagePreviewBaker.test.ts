import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInstanceNode, createNode } from '@repo/engine/nodes';
import type {
  PagePreviewReader,
  PagePreviewRecord,
  PagePreviewWriter,
  WorkspaceDoc,
  WorkspaceDocumentSnapshot,
  WorkspaceId,
  WorkspaceRef,
} from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { workspacePageFingerprint } from '@repo/crystal-format';
import { localPagePreviewBaker } from '@/features/editor/core/page-previews/localPagePreviewBaker';
import type {
  PagePreviewWorkerLike,
  PagePreviewWorkerReply,
  PagePreviewWorkerRequest,
} from '@/features/editor/core/page-previews/worker/pagePreviewProtocol';

const REF: WorkspaceRef = {
  workspaceId: 'w1',
  origin: { kind: 'local', libraryId: 'lib', accountId: 'acct' },
};

class FakeWorker implements PagePreviewWorkerLike {
  onmessage: ((event: MessageEvent<PagePreviewWorkerReply>) => void) | null =
    null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  readonly posted: PagePreviewWorkerRequest[] = [];
  terminated = false;
  postMessage(message: PagePreviewWorkerRequest): void {
    this.posted.push(message);
  }
  terminate(): void {
    this.terminated = true;
  }
  reply(message: PagePreviewWorkerReply): void {
    this.onmessage?.({ data: message } as MessageEvent<PagePreviewWorkerReply>);
  }
  of<T extends PagePreviewWorkerRequest['type']>(type: T) {
    return this.posted.filter(
      (message): message is Extract<PagePreviewWorkerRequest, { type: T }> =>
        message.type === type,
    );
  }
}

/** The page preview store, in memory, with the writer's compare-and-swap. */
function memoryRepository(seed: PagePreviewRecord[] = []) {
  const records = new Map(seed.map((record) => [record.pageId, record]));
  const retained: string[][] = [];
  const repository: PagePreviewReader & PagePreviewWriter = {
    list: async () => [...records.values()],
    readAsset: async () => null,
    subscribe: () => () => {},
    commit: vi.fn(async (input) => {
      const current = records.get(input.pageId)?.fingerprint ?? null;
      if (current !== input.expected) return null;
      const record: PagePreviewRecord = {
        workspaceId: input.workspaceId,
        pageId: input.pageId,
        preset: 'page-card-v1',
        fingerprint: input.fingerprint,
        reference: `ref:${input.pageId}:${input.fingerprint}`,
        width: 720,
        height: 450,
        incomplete: input.incomplete,
        renderedAt: input.at,
      };
      records.set(input.pageId, record);
      return record;
    }),
    retain: vi.fn(async (_workspaceId, pageIds) => {
      retained.push([...pageIds]);
      for (const id of [...records.keys()])
        if (!pageIds.includes(id)) records.delete(id);
    }),
    remove: vi.fn(async (_workspaceId, pageId) => {
      records.delete(pageId);
    }),
  };
  return { repository, records, retained };
}

function record(
  pageId: string,
  fingerprint: string,
  incomplete = false,
): PagePreviewRecord {
  return {
    workspaceId: 'w1' as WorkspaceId,
    pageId,
    preset: 'page-card-v1',
    fingerprint,
    reference: `ref:${pageId}`,
    width: 720,
    height: 450,
    incomplete,
    renderedAt: 1,
  };
}

function addRect(doc: WorkspaceDoc, pageId: string, x: number): void {
  const page = doc.getPage(pageId)!;
  void doc.atomic('Add rect', () => {
    page.sceneGraph.addNode(
      createNode('rect', { transform: { x, y: 0, width: 40, height: 40 } }),
    );
  });
}

/** A component set on one page and an instance of it on another. */
function seedComponentSet(
  doc: WorkspaceDoc,
  pages: { set: string; instance: string },
): void {
  void doc.atomic('Seed set', () => {
    const graph = doc.getPage(pages.set)!.sceneGraph;
    const set = createNode('frame', {
      transform: { x: 0, y: 0, width: 200, height: 100 },
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    });
    set.id = 'set';
    graph.addNode(set, null);
    const variant = createNode('frame', {
      transform: { x: 20, y: 20, width: 160, height: 60 },
      componentVariant: { coordinates: {} },
    });
    variant.id = 'variant';
    graph.addNode(variant, 'set');
    const label = createNode('rect', {
      transform: { x: 0, y: 0, width: 10, height: 10 },
    });
    label.id = 'label';
    graph.addNode(label, 'variant');
    const instance = createInstanceNode({
      transform: { x: 0, y: 0, width: 160, height: 60, rotation: 0 },
      componentSetId: 'set',
      variantId: 'variant',
    });
    instance.id = 'instance';
    doc.getPage(pages.instance)!.sceneGraph.addNode(instance, null);
  });
}

const resources = (image = vi.fn(async () => new Uint8Array([7, 7]))) => ({
  loadWasm: async () => new ArrayBuffer(4),
  bundledFonts: async () => [],
  fonts: async () => [],
  image,
});

let doc: WorkspaceDoc;
let pageA: string;
let pageB: string;

beforeEach(async () => {
  vi.useFakeTimers();
  doc = await WorkspaceTesting.open({ workspaceId: 'w1' });
  pageA = doc.getPages()[0]!.id;
  pageB = doc.addPage('Page 2');
});

afterEach(async () => {
  vi.useRealTimers();
  await doc.destroy();
});

/** A main-thread renderer that renders through `render` and counts its copies. */
function fallbackRenderer(
  render: (request: { pageId: string; background: string }) => Promise<{
    bytes: Uint8Array;
    mimeType: 'image/jpeg';
    incomplete?: boolean;
  }>,
) {
  const renderer = {
    closed: 0,
    open: vi.fn(async (_snapshot: WorkspaceDocumentSnapshot) => ({
      render,
      close: async () => {
        renderer.closed += 1;
      },
    })),
    destroy: vi.fn(async () => {}),
  };
  return renderer;
}

/** The editor's visibility, switched by the test. */
function switchableVisibility(hidden: boolean) {
  const listeners = new Set<() => void>();
  return {
    hidden: () => hidden,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set(next: boolean) {
      hidden = next;
      for (const listener of listeners) listener();
    },
  };
}

/** Runs the idle start and every promise it chains. */
async function settle(ms = 0): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
}

/** The idle start, then the worker saying its module has run. */
async function start(worker: FakeWorker, webgl2 = true): Promise<void> {
  await settle(2_000);
  worker.reply({ type: 'ready', webgl2 });
  await settle();
}

describe('localPagePreviewBaker', () => {
  it('keeps existing page pictures without creating a replica at the document budget', async () => {
    const { repository } = memoryRepository([record(pageA, 'old')]);
    const createWorker = vi.fn(() => new FakeWorker());
    const snapshot = vi.spyOn(doc, 'captureSnapshot');
    const pages = doc.getPages();
    const counts = pages
      .slice(0, 2)
      .map((page) =>
        vi.spyOn(page.yNodes, 'size', 'get').mockReturnValue(50_000),
      );
    const baker = localPagePreviewBaker({
      doc,
      ref: REF,
      repository,
      createWorker,
      resources: resources(),
    });
    try {
      await settle(2_000);
      expect(createWorker).not.toHaveBeenCalled();
      expect(snapshot).not.toHaveBeenCalled();
      expect(
        await repository.list(REF.workspaceId as WorkspaceId),
      ).toHaveLength(1);
    } finally {
      counts.forEach((spy) => spy.mockRestore());
      await baker.stop();
    }
  });

  it('transfers the snapshot and wasm before scheduling every page on start', async () => {
    const worker = new FakeWorker();
    const post = vi.spyOn(worker, 'postMessage');
    const { repository } = memoryRepository([
      record(pageA, 'fp-a'),
      record(pageB, 'fp-b', true),
    ]);
    const baker = localPagePreviewBaker({
      doc,
      ref: REF,
      repository,
      createWorker: () => worker,
      resources: resources(),
    });
    expect(worker.posted).toEqual([]);
    await settle(2_000);
    // Nothing is posted before the worker has started.
    expect(worker.posted).toEqual([]);
    worker.reply({ type: 'ready', webgl2: true });
    await settle();
    expect(worker.posted.map((message) => message.type)).toEqual([
      'init',
      'bake',
    ]);
    const [init] = worker.of('init');
    expect(init!.snapshot.workspaceId).toBe('w1');
    expect(post).toHaveBeenCalledWith(init, {
      transfer: [init!.wasm, init!.snapshot.update.buffer],
    });
    const [bake] = worker.of('bake');
    expect(bake!.pageIds).toEqual([pageA, pageB]);
    // An incomplete record is rendered again: it is sent with no fingerprint.
    expect(bake!.known).toEqual({ [pageA]: 'fp-a' });
    await baker.stop();
    expect(worker.terminated).toBe(true);
  });

  it('looks at every page again after 2500 ms of quiet', async () => {
    const worker = new FakeWorker();
    const { repository } = memoryRepository();
    const baker = localPagePreviewBaker({
      doc,
      ref: REF,
      repository,
      createWorker: () => worker,
      resources: resources(),
    });
    await start(worker);
    worker.posted.length = 0;

    addRect(doc, pageB, 0);
    await settle(1_500);
    addRect(doc, pageB, 50);
    await settle(2_000);
    expect(worker.of('bake')).toEqual([]);
    // The edits travel as updates ahead of any bake.
    expect(worker.of('update').length).toBeGreaterThan(0);
    await settle(600);
    // Every live page: the worker's fingerprints say which ones moved.
    expect(worker.of('bake')).toEqual([
      { type: 'bake', pageIds: [pageA, pageB], known: {} },
    ]);
    expect(worker.posted.at(-1)!.type).toBe('bake');
    await baker.stop();
  });

  it('bakes the page instancing a set when the set changes on another page', async () => {
    seedComponentSet(doc, { set: pageB, instance: pageA });
    const worker = new FakeWorker();
    const baker = localPagePreviewBaker({
      doc,
      ref: REF,
      repository: memoryRepository().repository,
      createWorker: () => worker,
      resources: resources(),
    });
    await start(worker);
    worker.posted.length = 0;
    await doc.atomic('Edit set', () =>
      doc.getPage(pageB)!.sceneGraph.updateComponent('label', 'transform', {
        x: 5,
      }),
    );
    await settle(2_600);
    expect(worker.of('bake').at(-1)!.pageIds).toContain(pageA);
    await baker.stop();
  });

  it('re-renders the page instancing a set on the main thread too', async () => {
    seedComponentSet(doc, { set: pageB, instance: pageA });
    const worker = new FakeWorker();
    const render = vi.fn(async () => ({
      bytes: new Uint8Array([5]),
      mimeType: 'image/jpeg' as const,
    }));
    const baker = localPagePreviewBaker({
      doc,
      ref: REF,
      repository: memoryRepository().repository,
      createWorker: () => worker,
      resources: resources(),
      createFallbackRenderer: () => fallbackRenderer(render),
    });
    await start(worker, false);
    await settle(10_000);
    render.mockClear();
    await doc.atomic('Edit set', () =>
      doc.getPage(pageB)!.sceneGraph.updateComponent('label', 'transform', {
        x: 5,
      }),
    );
    await settle(10_000);
    // The set's page and the page instancing it; nothing else moved.
    const rendered = (
      render.mock.calls as unknown as [{ pageId: string }][]
    ).map(([input]) => input.pageId);
    expect(rendered.sort()).toEqual([pageA, pageB].sort());
    await baker.stop();
  });

  it('re-renders a user page when a set kept on the library page changes, never the library page', async () => {
    const library = await doc.atomic('Library', () => doc.ensureLibraryPage());
    seedComponentSet(doc, { set: library, instance: pageA });
    const worker = new FakeWorker();
    const render = vi.fn(async () => ({
      bytes: new Uint8Array([5]),
      mimeType: 'image/jpeg' as const,
    }));
    const baker = localPagePreviewBaker({
      doc,
      ref: REF,
      repository: memoryRepository().repository,
      createWorker: () => worker,
      resources: resources(),
      createFallbackRenderer: () => fallbackRenderer(render),
    });
    await start(worker, false);
    await settle(10_000);
    render.mockClear();
    await doc.atomic('Edit set', () =>
      doc.getPage(library)!.sceneGraph.updateComponent('label', 'transform', {
        x: 5,
      }),
    );
    await settle(10_000);
    const rendered = (
      render.mock.calls as unknown as [{ pageId: string }][]
    ).map(([input]) => input.pageId);
    expect(rendered).toEqual([pageA]);
    await baker.stop();
  });

  it('stops forwarding updates once it falls back', async () => {
    const worker = new FakeWorker();
    const frames = vi.fn((task: () => void) => {
      const timer = setTimeout(task, 16);
      return () => clearTimeout(timer);
    });
    const baker = localPagePreviewBaker({
      doc,
      ref: REF,
      repository: memoryRepository().repository,
      createWorker: () => worker,
      resources: resources(),
      scheduleFrame: frames,
      createFallbackRenderer: () =>
        fallbackRenderer(async () => ({
          bytes: new Uint8Array([5]),
          mimeType: 'image/jpeg' as const,
        })),
    });
    await start(worker, false);
    worker.posted.length = 0;
    frames.mockClear();
    for (let x = 0; x < 5; x += 1) addRect(doc, pageA, x * 10);
    await settle(100);
    expect(frames).not.toHaveBeenCalled();
    expect(worker.of('update')).toEqual([]);
    await baker.stop();
  });

  it('commits pictures of one page in arrival order', async () => {
    const worker = new FakeWorker();
    const { repository, records } = memoryRepository();
    const commit = repository.commit;
    let delay = 50;
    repository.commit = vi.fn(async (input) => {
      // The first write is the slow one: unserialized, the newer would land first.
      await new Promise((resolve) => setTimeout(resolve, delay));
      delay = 0;
      return commit(input);
    });
    const baker = localPagePreviewBaker({
      doc,
      ref: REF,
      repository,
      createWorker: () => worker,
      resources: resources(),
    });
    await start(worker);
    for (const fingerprint of ['fp-1', 'fp-2'])
      worker.reply({
        type: 'baked',
        pageId: pageA,
        fingerprint,
        incomplete: false,
        jpeg: new Uint8Array([1]),
      });
    await settle(200);
    expect(
      (repository.commit as ReturnType<typeof vi.fn>).mock.calls.map(
        ([input]) => [input.fingerprint, input.expected],
      ),
    ).toEqual([
      ['fp-1', null],
      ['fp-2', 'fp-1'],
    ]);
    expect(records.get(pageA)!.fingerprint).toBe('fp-2');
    await baker.stop();
  });

  it('writes again over another writer that got there first', async () => {
    const worker = new FakeWorker();
    const { repository, records } = memoryRepository();
    const baker = localPagePreviewBaker({
      doc,
      ref: REF,
      repository,
      createWorker: () => worker,
      resources: resources(),
    });
    await start(worker);
    // Another writer stores a picture this baker has not read.
    records.set(pageA, record(pageA, 'fp-other'));
    worker.reply({
      type: 'baked',
      pageId: pageA,
      fingerprint: 'fp-mine',
      incomplete: false,
      jpeg: new Uint8Array([1]),
    });
    await settle();
    expect(records.get(pageA)!.fingerprint).toBe('fp-mine');
    expect(
      (repository.commit as ReturnType<typeof vi.fn>).mock.calls.at(-1)![0]
        .expected,
    ).toBe('fp-other');
    await baker.stop();
  });

  it('commits baked previews with the expected fingerprint', async () => {
    const worker = new FakeWorker();
    const { repository, records } = memoryRepository([record(pageA, 'fp-a')]);
    const baker = localPagePreviewBaker({
      doc,
      ref: REF,
      repository,
      createWorker: () => worker,
      resources: resources(),
      now: () => 42,
    });
    await start(worker);
    worker.reply({
      type: 'baked',
      pageId: pageA,
      fingerprint: 'fp-a2',
      incomplete: true,
      jpeg: new Uint8Array([1, 2, 3]),
    });
    await settle();
    expect(repository.commit).toHaveBeenCalledWith({
      workspaceId: 'w1',
      pageId: pageA,
      expected: 'fp-a',
      fingerprint: 'fp-a2',
      incomplete: true,
      asset: { bytes: new Uint8Array([1, 2, 3]), mimeType: 'image/jpeg' },
      at: 42,
    });
    expect(records.get(pageA)!.fingerprint).toBe('fp-a2');
    // The next commit for the page expects the fingerprint just stored.
    worker.reply({
      type: 'baked',
      pageId: pageA,
      fingerprint: 'fp-a3',
      incomplete: false,
      jpeg: new Uint8Array([4]),
    });
    await settle();
    expect(records.get(pageA)!.fingerprint).toBe('fp-a3');
    await baker.stop();
  });

  it('answers needImage through the document image reader', async () => {
    const worker = new FakeWorker();
    const image = vi.fn(async () => new Uint8Array([9, 9, 9]));
    const baker = localPagePreviewBaker({
      doc,
      ref: REF,
      repository: memoryRepository().repository,
      createWorker: () => worker,
      resources: resources(image),
    });
    await start(worker);
    worker.reply({ type: 'needImage', requestId: 3, key: 'abc' });
    await settle();
    expect(image).toHaveBeenCalledWith('abc');
    expect(worker.of('image')).toEqual([
      { type: 'image', requestId: 3, bytes: new Uint8Array([9, 9, 9]) },
    ]);
    await baker.stop();
  });

  it('falls back to the main-thread renderer when webgl2 is false', async () => {
    const worker = new FakeWorker();
    const { repository, records } = memoryRepository();
    addRect(doc, pageA, 0);
    addRect(doc, pageB, 0);
    const render = vi.fn(async () => ({
      bytes: new Uint8Array([5]),
      mimeType: 'image/jpeg' as const,
      incomplete: false,
    }));
    const fallback = fallbackRenderer(render);
    const assets = resources();
    const wasm = vi.spyOn(assets, 'loadWasm');
    const baker = localPagePreviewBaker({
      doc,
      ref: REF,
      repository,
      createWorker: () => worker,
      resources: assets,
      createFallbackRenderer: () => fallback,
    });
    await start(worker, false);
    expect(wasm).not.toHaveBeenCalled();
    expect(worker.of('init')).toHaveLength(0);
    expect(worker.terminated).toBe(true);
    await settle(10_000);
    expect(render).toHaveBeenCalledTimes(2);
    // Both pages from one copy of the document.
    expect(fallback.open).toHaveBeenCalledTimes(1);
    expect(fallback.closed).toBe(1);
    const input = (
      render.mock.calls as unknown as [Record<string, unknown>][]
    )[0]![0];
    expect(input).toEqual({ pageId: pageA, background: '#fafafa' });
    expect([...records.keys()].sort()).toEqual([pageA, pageB].sort());
    expect(records.get(pageA)!.fingerprint).toMatch(/^pf1:/);
    await baker.stop();
    expect(fallback.destroy).toHaveBeenCalled();
  });

  it('renders nothing on the main thread while the editor is on screen', async () => {
    const worker = new FakeWorker();
    const { repository, records } = memoryRepository();
    addRect(doc, pageA, 0);
    addRect(doc, pageB, 0);
    const render = vi.fn(async () => ({
      bytes: new Uint8Array([5]),
      mimeType: 'image/jpeg' as const,
    }));
    const fallback = fallbackRenderer(render);
    const visibility = switchableVisibility(false);
    const snapshot = vi.spyOn(doc, 'captureSnapshot');
    const baker = localPagePreviewBaker({
      doc,
      ref: REF,
      repository,
      createWorker: () => worker,
      resources: resources(),
      createFallbackRenderer: () => fallback,
      visibility,
    });
    await start(worker, false);
    addRect(doc, pageA, 80);
    await settle(10_000);
    // No copy, no snapshot, no picture: the editor's thread stays free.
    expect(fallback.open).not.toHaveBeenCalled();
    expect(snapshot).not.toHaveBeenCalled();
    expect(render).not.toHaveBeenCalled();
    // Hidden, the queued pages are rendered from one copy.
    visibility.set(true);
    await settle(10_000);
    expect(fallback.open).toHaveBeenCalledTimes(1);
    expect(snapshot).toHaveBeenCalledTimes(1);
    expect([...records.keys()].sort()).toEqual([pageA, pageB].sort());
    await baker.stop();
  });

  it('stops a main-thread pass between pages once the editor is shown again', async () => {
    const worker = new FakeWorker();
    const { repository, records } = memoryRepository();
    addRect(doc, pageA, 0);
    addRect(doc, pageB, 0);
    const visibility = switchableVisibility(true);
    const render = vi.fn(async () => {
      visibility.set(false);
      return { bytes: new Uint8Array([5]), mimeType: 'image/jpeg' as const };
    });
    const fallback = fallbackRenderer(render);
    const baker = localPagePreviewBaker({
      doc,
      ref: REF,
      repository,
      createWorker: () => worker,
      resources: resources(),
      createFallbackRenderer: () => fallback,
      visibility,
    });
    await start(worker, false);
    await settle(10_000);
    // The page in flight finished; the other waits, and its copy is gone.
    expect(render).toHaveBeenCalledTimes(1);
    expect(fallback.closed).toBe(1);
    expect([...records.keys()]).toHaveLength(1);
    visibility.set(true);
    await settle(10_000);
    expect([...records.keys()].sort()).toEqual([pageA, pageB].sort());
    await baker.stop();
  });

  it('opens a new copy for pages the document moved under', async () => {
    const worker = new FakeWorker();
    const { repository, records } = memoryRepository();
    addRect(doc, pageA, 0);
    addRect(doc, pageB, 0);
    let edited = false;
    const render = vi.fn(async () => {
      if (!edited) {
        edited = true;
        addRect(doc, pageB, 300);
      }
      return { bytes: new Uint8Array([5]), mimeType: 'image/jpeg' as const };
    });
    const fallback = fallbackRenderer(render);
    const baker = localPagePreviewBaker({
      doc,
      ref: REF,
      repository,
      createWorker: () => worker,
      resources: resources(),
      createFallbackRenderer: () => fallback,
    });
    await start(worker, false);
    await settle(10_000);
    expect(fallback.open.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(records.get(pageB)!.fingerprint).toBe(
      workspacePageFingerprint(doc, pageB),
    );
    await baker.stop();
  });

  it.each([true, false])(
    'retains only existing pages after deletion (worker WebGL2 %s)',
    async (webgl2) => {
      const worker = new FakeWorker();
      const { repository, retained } = memoryRepository([
        record(pageA, 'fp-a'),
        record(pageB, 'fp-b'),
      ]);
      const baker = localPagePreviewBaker({
        doc,
        ref: REF,
        repository,
        createWorker: () => worker,
        resources: resources(),
      });
      await start(worker, webgl2);
      retained.length = 0;
      doc.removePage(pageB);
      await settle();
      expect(retained).toEqual([[pageA]]);
      await baker.stop();
    },
  );

  it('ignores a baked reply for a deleted page', async () => {
    const worker = new FakeWorker();
    const { repository, records } = memoryRepository([record(pageB, 'old')]);
    const baker = localPagePreviewBaker({
      doc,
      ref: REF,
      repository,
      createWorker: () => worker,
      resources: resources(),
    });
    await start(worker);
    doc.removePage(pageB);
    await settle();
    worker.reply({
      type: 'baked',
      pageId: pageB,
      fingerprint: 'late',
      incomplete: false,
      jpeg: new Uint8Array([5]),
    });
    await settle();
    expect([...records.keys()]).toEqual([]);
    await baker.stop();
  });

  it('removes a deleted page after its in-flight commit finishes', async () => {
    const worker = new FakeWorker();
    const { repository, records } = memoryRepository();
    const write = repository.commit;
    let finishWrite!: () => void;
    const writing = new Promise<void>((resolve) => {
      finishWrite = resolve;
    });
    repository.commit = async (input) => {
      await writing;
      return write(input);
    };
    const baker = localPagePreviewBaker({
      doc,
      ref: REF,
      repository,
      createWorker: () => worker,
      resources: resources(),
    });
    await start(worker);
    worker.reply({
      type: 'baked',
      pageId: pageB,
      fingerprint: 'late',
      incomplete: false,
      jpeg: new Uint8Array([5]),
    });
    await settle();
    doc.removePage(pageB);
    await settle();
    finishWrite();
    await settle();
    expect([...records.keys()]).toEqual([]);
    await baker.stop();
  });

  it('rebakes a restored page when a conflict read raced with its removal', async () => {
    const worker = new FakeWorker();
    const { repository, records } = memoryRepository();
    const baker = localPagePreviewBaker({
      doc,
      ref: REF,
      repository,
      createWorker: () => worker,
      resources: resources(),
    });
    await start(worker);
    addRect(doc, pageB, 0);
    await settle();
    // Another writer wins, so this baker refreshes its view of the store.
    const fingerprint = workspacePageFingerprint(doc, pageB)!;
    records.set(pageB, record(pageB, fingerprint));
    let finishRead!: () => void;
    const reading = new Promise<void>((resolve) => {
      finishRead = resolve;
    });
    repository.list = async () => {
      const snapshot = [...records.values()];
      await reading;
      return snapshot;
    };
    worker.reply({
      type: 'baked',
      pageId: pageB,
      fingerprint: 'rendered',
      incomplete: false,
      jpeg: new Uint8Array([5]),
    });
    await settle();
    await doc.atomic('Remove page', () => doc.removePage(pageB));
    finishRead();
    await settle();
    expect(records.has(pageB)).toBe(false);
    doc.undo.undo();
    await settle(2_500);
    expect(doc.getPage(pageB)).toBeDefined();
    expect(workspacePageFingerprint(doc, pageB)).toBe(fingerprint);
    expect(worker.of('bake').at(-1)!.pageIds).toContain(pageB);
    expect(worker.of('bake').at(-1)!.known).not.toHaveProperty(pageB);
    await baker.stop();
  });

  it('drops the stored picture of a page the worker answers as empty', async () => {
    const worker = new FakeWorker();
    const { repository, records } = memoryRepository([
      record(pageA, 'fp-a'),
      record(pageB, 'fp-b'),
    ]);
    const baker = localPagePreviewBaker({
      doc,
      ref: REF,
      repository,
      createWorker: () => worker,
      resources: resources(),
    });
    await start(worker);
    worker.reply({ type: 'empty', pageId: pageB, fingerprint: 'fp-b2' });
    await settle();
    expect(repository.remove).toHaveBeenCalledWith('w1', pageB);
    expect([...records.keys()]).toEqual([pageA]);
    // A page with no picture has nothing to drop.
    (repository.remove as ReturnType<typeof vi.fn>).mockClear();
    worker.reply({ type: 'empty', pageId: pageB, fingerprint: 'fp-b2' });
    await settle();
    expect(repository.remove).not.toHaveBeenCalled();
    await baker.stop();
  });

  it('renders no picture of an empty page on the main thread, and drops one a page emptied of', async () => {
    const worker = new FakeWorker();
    const { repository, records } = memoryRepository();
    addRect(doc, pageA, 0);
    const render = vi.fn(async () => ({
      bytes: new Uint8Array([5]),
      mimeType: 'image/jpeg' as const,
    }));
    const baker = localPagePreviewBaker({
      doc,
      ref: REF,
      repository,
      createWorker: () => worker,
      resources: resources(),
      createFallbackRenderer: () => fallbackRenderer(render),
    });
    await start(worker, false);
    await settle(10_000);
    // Page B has nothing on it: only page A is rendered.
    expect(
      (render.mock.calls as unknown as [{ pageId: string }][]).map(
        ([input]) => input.pageId,
      ),
    ).toEqual([pageA]);
    expect([...records.keys()]).toEqual([pageA]);
    // Page A is emptied: its picture goes.
    const graph = doc.getPage(pageA)!.sceneGraph;
    await doc.atomic('Clear', () => {
      for (const id of [...graph.getRootIds()]) graph.removeNode(id);
    });
    await settle(10_000);
    expect([...records.keys()]).toEqual([]);
    await baker.stop();
  });

  it('bakes a compact document on the main thread, from snapshots', async () => {
    const compact = await WorkspaceTesting.openCompact({ workspaceId: 'w1' });
    try {
      const page = compact.getPages()[0]!.id;
      addRect(compact, page, 0);
      const worker = new FakeWorker();
      const { repository, records } = memoryRepository();
      const render = vi.fn(async () => ({
        bytes: new Uint8Array([5]),
        mimeType: 'image/jpeg' as const,
      }));
      const baker = localPagePreviewBaker({
        doc: compact,
        ref: REF,
        repository,
        createWorker: () => worker,
        resources: resources(),
        createFallbackRenderer: () => fallbackRenderer(render),
      });
      await settle(10_000);
      // No worker: its replica could not follow a compact document's batches.
      expect(worker.posted).toEqual([]);
      expect(render).toHaveBeenCalledTimes(1);
      const first = records.get(page)!.fingerprint;
      addRect(compact, page, 80);
      await settle(10_000);
      expect(render).toHaveBeenCalledTimes(2);
      expect(records.get(page)!.fingerprint).not.toBe(first);
      await baker.stop();
    } finally {
      await compact.destroy();
    }
  });

  it('looks at every page again after a page background changes', async () => {
    const worker = new FakeWorker();
    const baker = localPagePreviewBaker({
      doc,
      ref: REF,
      repository: memoryRepository().repository,
      createWorker: () => worker,
      resources: resources(),
    });
    await start(worker);
    worker.posted.length = 0;
    doc.setPageCanvasBackground(pageB, { color: '#112233', pattern: 'plain' });
    await settle(2_600);
    expect(worker.of('bake').at(-1)?.pageIds).toEqual([pageA, pageB]);
    await baker.stop();
  });

  it('stops re-rendering an incomplete page after 8 tries of one fingerprint', async () => {
    const worker = new FakeWorker();
    const baker = localPagePreviewBaker({
      doc,
      ref: REF,
      repository: memoryRepository().repository,
      createWorker: () => worker,
      resources: resources(),
    });
    await start(worker);
    const bakeIncomplete = async (fingerprint: string) => {
      worker.reply({
        type: 'baked',
        pageId: pageA,
        fingerprint,
        incomplete: true,
        jpeg: new Uint8Array([1]),
      });
      await settle();
      addRect(doc, pageB, 0);
      await settle(2_600);
      return worker.of('bake').at(-1)!.known;
    };
    for (let attempt = 1; attempt < 8; attempt += 1)
      expect(await bakeIncomplete('fp-a')).not.toHaveProperty(pageA);
    // The eighth incomplete picture of the same page is the last asked for.
    expect(await bakeIncomplete('fp-a')).toMatchObject({ [pageA]: 'fp-a' });
    // A new fingerprint starts again.
    expect(await bakeIncomplete('fp-a2')).not.toHaveProperty(pageA);
    await baker.stop();
  });

  it('asks again for a refused page after it was answered unchanged', async () => {
    const worker = new FakeWorker();
    const { repository } = memoryRepository();
    repository.commit = vi.fn(async () => null);
    const baker = localPagePreviewBaker({
      doc,
      ref: REF,
      repository,
      createWorker: () => worker,
      resources: resources(),
    });
    await start(worker);
    const refusedBakes = async () => {
      worker.posted.length = 0;
      worker.reply({
        type: 'baked',
        pageId: pageA,
        fingerprint: 'fp-x',
        incomplete: false,
        jpeg: new Uint8Array([1]),
      });
      await settle();
      return worker
        .of('bake')
        .filter(
          (bake) => bake.pageIds.length === 1 && bake.pageIds[0] === pageA,
        ).length;
    };
    expect(await refusedBakes()).toBe(1);
    // The re-request answers unchanged: the page is no longer held as refused.
    worker.reply({ type: 'unchanged', pageId: pageA, fingerprint: 'fp-x' });
    await settle();
    expect(await refusedBakes()).toBe(1);
    await baker.stop();
  });

  it('worker entry does not import product modules', () => {
    const root = resolve(__dirname, '../../../../src');
    const entry = resolve(
      root,
      'features/editor/core/page-previews/worker/pagePreview.worker.ts',
    );
    const allowed =
      /^(@repo\/(engine|workspace|crystal-format|renderer|render-core|paint|shared)(\/.*)?|yjs)$/;
    const seen = new Set<string>();
    const offending: string[] = [];
    const visit = (file: string): void => {
      if (seen.has(file)) return;
      seen.add(file);
      for (const specifier of valueImports(readFileSync(file, 'utf8'))) {
        if (specifier.startsWith('.')) {
          visit(resolveSource(resolve(dirname(file), specifier)));
        } else if (!allowed.test(specifier)) {
          offending.push(`${file.slice(root.length)} → ${specifier}`);
        }
      }
    };
    visit(entry);
    expect(offending).toEqual([]);
  });
});

/** Specifiers a module imports at runtime: type-only imports are erased. */
function valueImports(source: string): string[] {
  const specifiers: string[] = [];
  const pattern =
    /(?:^|\n)\s*(import|export)\s+(type\s+)?([\s\S]*?)\s*from\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|(?:^|\n)\s*import\s+['"]([^'"]+)['"]/g;
  for (const match of source.matchAll(pattern)) {
    if (match[5] || match[6]) {
      specifiers.push((match[5] ?? match[6])!);
      continue;
    }
    if (match[2]) continue;
    const clause = match[3]!;
    const braces = clause.match(/^\{([\s\S]*)\}$/);
    if (
      braces &&
      braces[1]!
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean)
        .every((part) => part.startsWith('type '))
    )
      continue;
    specifiers.push(match[4]!.split('?')[0]!);
  }
  return specifiers;
}

function resolveSource(base: string): string {
  for (const candidate of [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`]) {
    try {
      readFileSync(candidate);
      return candidate;
    } catch {
      // try the next extension
    }
  }
  throw new Error(`Cannot resolve ${base}`);
}
