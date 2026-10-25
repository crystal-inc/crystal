import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import type {
  PagePreviewReader,
  PagePreviewRecord,
  PagePreviewWriter,
  WorkspaceDoc,
  WorkspaceId,
  WorkspaceRef,
} from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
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

/** Runs the idle start and every promise it chains. */
async function settle(ms = 0): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
}

/** The idle start, then the worker saying its module has run. */
async function start(worker: FakeWorker): Promise<void> {
  await settle(2_000);
  worker.reply({ type: 'started' });
  await settle();
}

describe('localPagePreviewBaker', () => {
  it('sends init then bake for every page on start', async () => {
    const worker = new FakeWorker();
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
    worker.reply({ type: 'started' });
    await settle();
    expect(worker.posted.map((message) => message.type)).toEqual([
      'init',
      'bake',
    ]);
    const [init] = worker.of('init');
    expect(init!.snapshot.workspaceId).toBe('w1');
    const [bake] = worker.of('bake');
    expect(bake!.pageIds).toEqual([pageA, pageB]);
    // An incomplete record is rendered again: it is sent with no fingerprint.
    expect(bake!.known).toEqual({ [pageA]: 'fp-a' });
    await baker.stop();
    expect(worker.terminated).toBe(true);
  });

  it('rebakes only the edited page after 2500 ms of quiet', async () => {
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
    worker.reply({ type: 'ready', webgl2: true });
    worker.posted.length = 0;

    addRect(doc, pageB, 0);
    await settle(1_500);
    addRect(doc, pageB, 50);
    await settle(2_000);
    expect(worker.of('bake')).toEqual([]);
    // The edits travel as updates ahead of any bake.
    expect(worker.of('update').length).toBeGreaterThan(0);
    await settle(600);
    expect(worker.of('bake')).toEqual([
      { type: 'bake', pageIds: [pageB], known: {} },
    ]);
    const last = worker.posted.at(-1)!;
    expect(last.type).toBe('bake');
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
    const render = vi.fn(async () => ({
      bytes: new Uint8Array([5]),
      mimeType: 'image/jpeg' as const,
      incomplete: false,
    }));
    const destroy = vi.fn(async () => {});
    const baker = localPagePreviewBaker({
      doc,
      ref: REF,
      repository,
      createWorker: () => worker,
      resources: resources(),
      createFallbackRenderer: () => ({ render, destroy }),
    });
    await start(worker);
    worker.reply({ type: 'ready', webgl2: false });
    expect(worker.terminated).toBe(true);
    await settle(10_000);
    expect(render).toHaveBeenCalledTimes(2);
    const input = (
      render.mock.calls as unknown as [Record<string, unknown>][]
    )[0]![0];
    expect(input).toMatchObject({
      pageId: pageA,
      width: 720,
      height: 450,
      fillRatio: 0.92,
      maxScale: 2,
      background: '#fafafa',
    });
    expect([...records.keys()].sort()).toEqual([pageA, pageB].sort());
    expect(records.get(pageA)!.fingerprint).toMatch(/^pf1:/);
    await baker.stop();
    expect(destroy).toHaveBeenCalled();
  });

  it('retains only existing pages after a page is deleted', async () => {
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
    await start(worker);
    retained.length = 0;
    doc.removePage(pageB);
    await settle();
    expect(retained).toEqual([[pageA]]);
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
