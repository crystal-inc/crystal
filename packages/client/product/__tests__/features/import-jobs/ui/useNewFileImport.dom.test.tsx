import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ImportIntoNewFileDeps } from '@/features/import-jobs/core/importIntoNewFile';
import { useNewFileImport } from '@/features/import-jobs/ui/useNewFileImport';
import { fakeDocuments } from '../_fakeDocuments';

const mocks = vi.hoisted(() => ({
  notifyFailure: vi.fn(),
  tracked: [] as { type?: string; status?: string }[],
}));
vi.mock('@/shared/notifyFailure', () => ({
  notifyFailure: mocks.notifyFailure,
}));
vi.mock('@/features/product-analytics/core/productAnalytics', () => ({
  canCollectProduct: () => true,
  trackProduct: (data: { type?: string }) => mocks.tracked.push(data),
}));
vi.mock('@/navigation/RouterProvider', () => ({
  useNavigation: () => ({ captureNavigation: () => () => {} }),
}));
vi.mock('@/features/workspace-runtime/WorkspaceRuntimeProvider', async () => {
  const { fakeDocuments } = await import('../_fakeDocuments');
  return { useOptionalWorkspaceDocumentService: () => fakeDocuments };
});
vi.mock('@/features/workspace-catalog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/workspace-catalog')>()),
  useWorkspaceCatalog: () => ({
    catalog: {},
    hosted: null,
    mutationOptions: { networkMode: 'always', retry: false },
  }),
  workspaceReferenceForCatalog: (_context: unknown, workspaceId: string) =>
    fakeDocuments.reference(workspaceId),
}));

beforeEach(() => {
  mocks.notifyFailure.mockClear();
  mocks.tracked.length = 0;
});
afterEach(cleanup);

/** An importer whose file `name` registers once `release(name)` is called. */
function gatedImporter() {
  const gates = new Map<string, () => void>();
  const disposed: string[] = [];
  const importer = vi.fn(async (file: File, options: ImportIntoNewFileDeps) => {
    await new Promise<void>((resolve) => gates.set(file.name, resolve));
    options.assertCurrent?.();
    await options.beforeRegister?.();
    options.assertCurrent?.();
    return {
      workspaceId: file.name,
      warnings: [],
      dispose: () => disposed.push(file.name),
    };
  });
  const waiting = (name: string) =>
    vi.waitFor(() => expect([...gates.keys()]).toContain(name));
  const release = async (name: string) => {
    await waiting(name);
    await act(async () => gates.get(name)!());
  };
  return { importer, release, waiting, disposed };
}

function renderImporter(
  importer: ReturnType<typeof gatedImporter>['importer'],
) {
  const onImported = vi.fn();
  const client = new QueryClient();
  const hook = renderHook(
    () =>
      useNewFileImport({
        location: { kind: 'draft', userId: 'user' } as never,
        onImported,
        accept: { label: 'Figma', extensions: ['fig'] },
        importer,
      }),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
  return { ...hook, onImported };
}

it.each([
  ['the earlier file registers first', ['a.fig', 'b.fig']],
  ['the later file registers first', ['b.fig', 'a.fig']],
])(
  'completes every picked file and opens the latest when %s',
  async (_case, order) => {
    const { importer, release, waiting, disposed } = gatedImporter();
    const { result, onImported } = renderImporter(importer);
    let first!: Promise<string | null>;
    let second!: Promise<string | null>;
    act(() => {
      first = result.current.importFile(new File([], 'a.fig'));
    });
    // b.fig is picked while a.fig is still registering.
    await waiting('a.fig');
    act(() => {
      second = result.current.importFile(new File([], 'b.fig'));
    });
    for (const name of order) await release(name);
    await act(async () => {
      await Promise.all([first, second]);
    });

    expect(mocks.notifyFailure).not.toHaveBeenCalled();
    expect(onImported.mock.calls).toEqual([['b.fig']]);
    // Each answers the file it opened: only the latest opens.
    await expect(first).resolves.toBeNull();
    await expect(second).resolves.toBe('b.fig');
    // The earlier file is listed and keeps importing; only its warm doc goes.
    expect(disposed).toEqual(['a.fig']);
    // Each file's job reports its own outcome once its content lands.
    expect(mocks.tracked.filter((data) => data.type === 'output')).toEqual([]);
  },
);

it('lets a started import register after the page that started it is gone', async () => {
  const { importer, release, waiting, disposed } = gatedImporter();
  const { result, unmount, onImported } = renderImporter(importer);
  let started!: Promise<string | null>;
  act(() => {
    started = result.current.importFile(new File([], 'a.fig'));
  });
  await waiting('a.fig');
  unmount();
  await release('a.fig');
  await act(async () => started);

  expect(mocks.notifyFailure).not.toHaveBeenCalled();
  expect(onImported).not.toHaveBeenCalled();
  expect(disposed).toEqual(['a.fig']);
});

it('leaves the outcome to the job once the file exists', async () => {
  const { importer, release } = gatedImporter();
  const { result, onImported } = renderImporter(importer);
  onImported.mockImplementation(() => {
    throw new Error('navigation failed');
  });
  let started!: Promise<string | null>;
  act(() => {
    started = result.current.importFile(new File([], 'a.fig'));
  });
  await release('a.fig');
  await act(async () => started);

  expect(mocks.tracked.filter((data) => data.type === 'output')).toEqual([]);
});
