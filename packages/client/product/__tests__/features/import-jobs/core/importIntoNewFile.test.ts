import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { AnalyticsDataSchema } from '@repo/api-contracts';
import { WorkspaceDoc, workspaceDbName } from '@repo/workspace';
import type { WorkspaceDocumentService } from '@/features/workspace-runtime/types';
import {
  importIntoNewFile,
  type NewFileImport,
} from '@/features/import-jobs/core/importIntoNewFile';
import { importJob } from '@/features/import-jobs/core/importJobs';
import { claimDocumentHandoff } from '@/features/workspace-runtime/documentHandoff';
import { fakeDocuments } from '../_fakeDocuments';
import {
  createFakeWorkspaceCatalog,
  fakeProjectId,
  fakeTeamId,
} from '../../workspace-catalog/_fakeCatalog';

const tracked = vi.hoisted(() => [] as { type?: string; status?: string }[]);
const succeeded = () =>
  tracked.filter(
    (data) => data.type === 'output' && data.status === 'succeeded',
  );
vi.mock('@/features/product-analytics/core/productAnalytics', () => ({
  canCollectProduct: () => true,
  trackProduct: (data: { type?: string }) => tracked.push(data),
  bindProductTracker: () => (data: { type?: string }) => tracked.push(data),
}));

const location = {
  kind: 'project',
  teamId: fakeTeamId,
  projectId: fakeProjectId,
} as const;
const created = new Set<string>();

beforeEach(() => {
  tracked.length = 0;
});
afterEach(async () => {
  for (const id of created)
    await new Promise<void>((resolve) => {
      const request = indexedDB.deleteDatabase(workspaceDbName(id));
      request.onsuccess = () => resolve();
      request.onerror = () => resolve();
    });
  created.clear();
});

/** A spec that writes one frame, prepared by `prepare`. */
function frameImport(
  prepare: NewFileImport<string>['prepare'],
  overrides: Partial<NewFileImport<string>> = {},
): NewFileImport<string> {
  return {
    source: 'figma',
    workspaceName: 'Landing',
    prepare,
    prepareFailure: () => 'invalid-page',
    write: async (doc, name) => {
      const page = doc.getPages()[0]!;
      await doc.atomic('Import', () => {
        page.sceneGraph.addNode(
          { ...createNode('frame', {}), id: 'imported', name },
          null,
        );
      });
      return [{ feature: 'Blend mode', reason: 'replaced' }];
    },
    ...overrides,
  };
}

async function start(
  spec: NewFileImport<string>,
  documents: WorkspaceDocumentService = fakeDocuments,
) {
  const fake = createFakeWorkspaceCatalog();
  const result = await importIntoNewFile(spec, {
    catalog: fake.catalog,
    location,
    documents,
    reference: fakeDocuments.reference,
  });
  created.add(result.workspaceId);
  return { ...result, fake };
}

async function frameName(workspaceId: string) {
  const doc = await WorkspaceDoc.open({ workspaceId });
  try {
    return doc.getPages()[0]!.sceneGraph.getNode('imported')?.name;
  } finally {
    await doc.destroy();
  }
}

describe('importIntoNewFile', () => {
  it.each([
    { source: 'crystal', expected: 'crystal' },
    { source: 'penpot', expected: 'penpot' },
    { source: 'crystal', creationOrigin: 'welcome', expected: 'welcome' },
  ] as const)(
    'reports $expected for a file created via import',
    async ({ expected, ...spec }) => {
      const result = await start(frameImport(async () => 'Hero', spec));
      await vi.waitFor(() =>
        expect(importJob(result.workspaceId)).toBeUndefined(),
      );
      expect(
        tracked.filter((data) => data.type === 'document.created'),
      ).toEqual([{ type: 'document.created', origin: expected }]);
      result.dispose();
    },
  );

  it('creates the file at once, holds it while the content is prepared, and writes it in', async () => {
    let release!: (name: string) => void;
    const result = await start(
      frameImport(
        () =>
          new Promise<string>((resolve) => {
            release = resolve;
          }),
      ),
    );
    expect(result.warnings).toEqual([]);
    expect(result.fake.catalog.createWorkspace).toHaveBeenCalledOnce();
    await vi.waitFor(() =>
      expect(importJob(result.workspaceId)).toEqual({
        status: 'importing',
        holdsFile: true,
      }),
    );

    // Creation is counted independently from a successful import.
    expect(tracked.filter((data) => data.type === 'document.created')).toEqual([
      { type: 'document.created', origin: 'figma' },
    ]);
    expect(succeeded()).toEqual([]);
    release('Hero');
    await vi.waitFor(() =>
      expect(importJob(result.workspaceId)).toBeUndefined(),
    );
    expect(await frameName(result.workspaceId)).toBe('Hero');
    expect(succeeded()).toHaveLength(1);
    // Warnings are counted, never shown.
    expect(tracked).toContainEqual(
      expect.objectContaining({
        type: 'import.warning',
        source: 'figma',
        code: 'style',
      }),
    );
    result.dispose();
  });

  it('protects an empty page when only its dark canvas color changed during import', async () => {
    let replaceablePages: readonly string[] | undefined;
    const result = await start(
      frameImport(async () => 'Hero', {
        write: async (_doc, _name, _signal, { untouchedPages }) => {
          replaceablePages = untouchedPages;
          return [];
        },
      }),
      {
        ...fakeDocuments,
        open: async (ref, signal) => {
          const opened = await fakeDocuments.open(ref, signal);
          const page = opened.doc.getUserPages()[0]!;
          opened.doc.setPageDarkCanvasColor(page.id, '#123456');
          return opened;
        },
      },
    );
    await vi.waitFor(() =>
      expect(importJob(result.workspaceId)).toBeUndefined(),
    );
    result.dispose();
    expect(replaceablePages).toEqual([]);
  });

  it('holds the file from the start, before its own open answers', async () => {
    let opened!: () => void;
    const result = await start(
      frameImport(async () => 'Hero'),
      {
        ...fakeDocuments,
        open: async (ref: { workspaceId: string }) => {
          await new Promise<void>((resolve) => {
            opened = resolve;
          });
          return fakeDocuments.open(ref as never, new AbortController().signal);
        },
      } as WorkspaceDocumentService,
    );
    await vi.waitFor(() => expect(opened).toBeTypeOf('function'));
    expect(importJob(result.workspaceId)).toEqual({
      status: 'importing',
      holdsFile: true,
    });
    opened();
    await vi.waitFor(() =>
      expect(importJob(result.workspaceId)).toBeUndefined(),
    );
    expect(await frameName(result.workspaceId)).toBe('Hero');
    result.dispose();
  });

  it('refuses what `admit` refuses before any file exists', async () => {
    const fake = createFakeWorkspaceCatalog();
    const refused = new Error('too large');
    const prepare = vi.fn(async () => 'Hero');
    await expect(
      importIntoNewFile(
        frameImport(prepare, {
          admit: () => {
            throw refused;
          },
        }),
        {
          catalog: fake.catalog,
          location,
          documents: fakeDocuments,
          reference: fakeDocuments.reference,
        },
      ),
    ).rejects.toBe(refused);
    expect(fake.catalog.createWorkspace).not.toHaveBeenCalled();
    expect(prepare).not.toHaveBeenCalled();
    expect(tracked.filter((data) => data.type === 'document.created')).toEqual(
      [],
    );
  });

  it('keeps the file when preparing fails, reports the code once, and retries with the same input', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const prepare = vi
      .fn<NewFileImport<string>['prepare']>()
      .mockRejectedValueOnce(new Error('damaged secret-design'))
      .mockResolvedValue('Hero');
    const result = await start(frameImport(prepare));
    await vi.waitFor(() =>
      expect(importJob(result.workspaceId)?.status).toBe('failed'),
    );
    const failures = tracked.filter((data) => data.type === 'import.failed');
    expect(failures).toEqual([
      { type: 'import.failed', source: 'figma', code: 'invalid-page' },
    ]);
    expect(AnalyticsDataSchema.parse(failures[0])).toEqual(failures[0]);
    expect(JSON.stringify(failures)).not.toContain('secret');

    expect(succeeded()).toEqual([]);
    const failed = importJob(result.workspaceId);
    if (failed?.status === 'failed') failed.retry();
    expect(importJob(result.workspaceId)).toMatchObject({
      status: 'importing',
    });
    await vi.waitFor(() =>
      expect(importJob(result.workspaceId)).toBeUndefined(),
    );
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(tracked.filter((data) => data.type === 'document.created')).toEqual([
      { type: 'document.created', origin: 'figma' },
    ]);
    expect(await frameName(result.workspaceId)).toBe('Hero');
    expect(succeeded()).toHaveLength(1);
    expect(
      tracked.filter((data) => data.type === 'import.failed'),
    ).toHaveLength(1);
    errors.mockRestore();
    result.dispose();
  });

  it('never writes the content twice when an attempt failed after its write', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const spec = frameImport(async () => 'Hero');
    const write = vi.fn(spec.write);
    let flushes = 0;
    const closes: ReturnType<typeof vi.fn>[] = [];
    const docs: WorkspaceDoc[] = [];
    const result = await start({ ...spec, write }, {
      ...fakeDocuments,
      open: async (ref: { workspaceId: string }, signal: AbortSignal) => {
        const opened = await fakeDocuments.open(ref as never, signal);
        // A reopened document is already counted: spying again would reuse
        // the same spy and make it call itself.
        if (!vi.isMockFunction(opened.doc.flushPersistence)) {
          const flush = opened.doc.flushPersistence.bind(opened.doc);
          vi.spyOn(opened.doc, 'flushPersistence').mockImplementation(
            async () => {
              await flush();
              if (++flushes === 1) throw new Error('flush failed');
            },
          );
        }
        const close = vi.fn(opened.close);
        closes.push(close);
        docs.push(opened.doc);
        return { ...opened, close };
      },
    } as WorkspaceDocumentService);
    await vi.waitFor(() =>
      expect(importJob(result.workspaceId)?.status).toBe('failed'),
    );
    // Saving what landed failed, not the import.
    expect(tracked.filter((data) => data.type === 'import.failed')).toEqual([]);
    const flushesBeforeRetry = flushes;
    const failed = importJob(result.workspaceId);
    if (failed?.status === 'failed') failed.retry();
    await vi.waitFor(() =>
      expect(importJob(result.workspaceId)).toBeUndefined(),
    );
    expect(write).toHaveBeenCalledOnce();
    // The retry saved the file again and handed it to the editor.
    expect(flushes).toBeGreaterThan(flushesBeforeRetry);
    expect(closes).toHaveLength(2);
    expect(closes[1]).not.toHaveBeenCalled();
    expect(succeeded()).toHaveLength(1);
    claimDocumentHandoff(docs[1]!);
    expect(closes[1]).toHaveBeenCalledOnce();
    expect(await frameName(result.workspaceId)).toBe('Hero');
    errors.mockRestore();
    result.dispose();
  });

  it('reports a file it could not open', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const result = await start(
      frameImport(async () => 'Hero'),
      {
        ...fakeDocuments,
        open: () => Promise.reject(new Error('storage')),
      } as WorkspaceDocumentService,
    );
    await vi.waitFor(() =>
      expect(importJob(result.workspaceId)?.status).toBe('failed'),
    );
    expect(tracked).toContainEqual({
      type: 'import.failed',
      source: 'figma',
      code: 'open-failed',
    });
    errors.mockRestore();
    result.dispose();
  });
});
