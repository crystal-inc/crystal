import { ORPCError } from '@orpc/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AnalyticsDataSchema } from '@repo/api-contracts';
import { sampleTree } from '@repo/workspace/web-import/testing';
import type { WorkspaceDocumentService } from '@/features/workspace-runtime/types';
import { importWebPage } from '@/features/web-import/core/importWebPage';
import { importJob } from '@/features/import-jobs/core/importJobs';
import { NativeCaptureError } from '@/features/web-import/api/nativeCapture';
import type { CapturedPageSource } from '@/features/web-import/background/convertCapturedPage';
import { fakeDocuments } from '../../import-jobs/_fakeDocuments';
import {
  createFakeWorkspaceCatalog,
  fakeProjectId,
  fakeTeamId,
} from '../../workspace-catalog/_fakeCatalog';

const tracked = vi.hoisted(() => [] as unknown[]);
vi.mock('@/features/product-analytics/core/productAnalytics', () => ({
  canCollectProduct: () => true,
  trackProduct: (data: unknown) => tracked.push(data),
}));
const serverCapture = vi.hoisted(() => ({
  render: vi.fn<() => Promise<never>>(),
}));
vi.mock('@/features/web-import/api/captureClient', async (actual) => ({
  ...(await actual<typeof import('@/features/web-import/api/captureClient')>()),
  renderWebLayers: () => serverCapture.render(),
}));

const URL = 'https://secret-client.example.com/private?token=abc';
const location = {
  kind: 'project',
  teamId: fakeTeamId,
  projectId: fakeProjectId,
} as const;

beforeEach(() => {
  tracked.length = 0;
  serverCapture.render.mockReset();
});

async function failedImport(
  deps: {
    render?: (url: string) => Promise<CapturedPageSource>;
    documents?: WorkspaceDocumentService;
  } = {},
) {
  const { workspaceId } = await importWebPage(URL, {
    documents: deps.documents ?? fakeDocuments,
    reference: (id) => fakeDocuments.reference(id),
    catalog: createFakeWorkspaceCatalog().catalog,
    location,
    ...(deps.render ? { render: deps.render } : {}),
  });
  await vi.waitFor(() => expect(importJob(workspaceId)?.status).toBe('failed'));
  return workspaceId;
}

const failures = () =>
  tracked.filter(
    (data) => (data as { type?: string }).type === 'import.failed',
  );

/** Exactly one closed-code report, with nothing from the page or the error in it. */
function expectOneReport(expected: object) {
  expect(failures()).toEqual([
    { type: 'import.failed', source: 'web', ...expected },
  ]);
  const [report] = failures();
  expect(AnalyticsDataSchema.parse(report)).toEqual(report);
  const sent = JSON.stringify(report);
  for (const secret of ['secret-client', 'token', 'example', 'responding'])
    expect(sent).not.toContain(secret);
}

describe('a failed web import', () => {
  it('reports a capture the service refused by its stable code', async () => {
    serverCapture.render.mockRejectedValue(
      new ORPCError('CAPTURE_TIMEOUT', {
        message: 'secret-client.example.com stopped responding',
      }),
    );
    await failedImport();
    expectOneReport({ code: 'timeout', engine: 'crystal' });
  });

  it('reports a request that never reached the service as a network failure', async () => {
    serverCapture.render.mockRejectedValue(new TypeError('Failed to fetch'));
    await failedImport();
    expectOneReport({ code: 'network', engine: 'crystal' });
  });

  it('reports a device capture by the host error, not its message', async () => {
    await failedImport({
      render: () =>
        Promise.reject(
          new NativeCaptureError('busy', 'secret-client.example.com is busy'),
        ),
    });
    expectOneReport({ code: 'busy', engine: 'device' });
  });

  it('reports a captured page that is not a layer tree', async () => {
    await failedImport({
      render: async () => ({
        kind: 'device-capture',
        layerTree: { token: 'secret-client' } as never,
        warnings: [],
      }),
    });
    expectOneReport({ code: 'invalid-page', engine: 'device' });
  });

  it('reports a file it could not open', async () => {
    await failedImport({
      render: async () => ({
        kind: 'capture',
        capture: { layerTree: sampleTree, warnings: [] },
      }),
      documents: {
        ...fakeDocuments,
        open: () => Promise.reject(new Error('secret-client storage')),
      } as WorkspaceDocumentService,
    });
    expectOneReport({ code: 'open-failed', engine: 'device' });
  });

  it('reports each failed attempt once, and nothing for the retry that lands', async () => {
    const render = vi
      .fn<(url: string) => Promise<CapturedPageSource>>()
      .mockRejectedValueOnce(new NativeCaptureError('capture-failed', 'x'))
      .mockResolvedValue({
        kind: 'capture',
        capture: { layerTree: sampleTree, warnings: [] },
      });
    const workspaceId = await failedImport({ render });
    expectOneReport({ code: 'capture-failed', engine: 'device' });

    const failed = importJob(workspaceId);
    if (failed?.status === 'failed') failed.retry();
    await vi.waitFor(() => expect(importJob(workspaceId)).toBeUndefined());
    expect(failures()).toHaveLength(1);
  });
});

it('a web import that lands reports no failure', async () => {
  const { workspaceId } = await importWebPage(URL, {
    documents: fakeDocuments,
    reference: (id) => fakeDocuments.reference(id),
    catalog: createFakeWorkspaceCatalog().catalog,
    location,
    render: async () => ({
      kind: 'capture',
      capture: { layerTree: sampleTree, warnings: [] },
    }),
  });
  await vi.waitFor(() => expect(importJob(workspaceId)).toBeUndefined());
  expect(failures()).toEqual([]);
});

it('a retry after the page landed finishes without capturing it again', async () => {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  const render = vi.fn(async () => ({
    kind: 'capture' as const,
    capture: { layerTree: sampleTree, warnings: [] },
  }));
  let closes = 0;
  const { workspaceId } = await importWebPage(URL, {
    documents: {
      ...fakeDocuments,
      open: async (ref: { workspaceId: string }, signal: AbortSignal) => {
        const opened = await fakeDocuments.open(ref as never, signal);
        return {
          ...opened,
          close: async () => {
            await opened.close();
            if (++closes === 1) throw new Error('close failed');
          },
        };
      },
    } as WorkspaceDocumentService,
    reference: (id) => fakeDocuments.reference(id),
    catalog: createFakeWorkspaceCatalog().catalog,
    location,
    render,
  });
  await vi.waitFor(() => expect(importJob(workspaceId)?.status).toBe('failed'));
  const failed = importJob(workspaceId);
  if (failed?.status === 'failed') failed.retry();
  await vi.waitFor(() => expect(importJob(workspaceId)).toBeUndefined());
  expect(render).toHaveBeenCalledOnce();
  errors.mockRestore();
});

