import { afterEach, describe, expect, it, vi } from 'vitest';
import { openBenchWorkspace } from '@/features/editor/bench/workspaces/openBenchWorkspace';
import { createWorkspaceFromCrystalFile } from '@/features/crystal-file/importCrystalFile';
import {
  createFakeWorkspaceCatalog,
  fakeUserId,
} from '../../../features/workspace-catalog/_fakeCatalog';

vi.mock('@/features/crystal-file/importCrystalFile', () => ({
  createWorkspaceFromCrystalFile: vi.fn(),
}));
const imported = vi.mocked(createWorkspaceFromCrystalFile);
afterEach(() => vi.resetAllMocks());
function fixture() {
  const fake = createFakeWorkspaceCatalog();
  const records = new Map<string, string>();
  const storage = {
    getItem: (key: string) => records.get(key) ?? null,
    setItem: (key: string, value: string) => {
      records.set(key, value);
    },
    removeItem: (key: string) => {
      records.delete(key);
    },
  };
  const controller = new AbortController();
  const fetchFile = vi.fn(
    async () => new File(['prepared'], 'Modern · 1k.crystal'),
  );
  const options = {
    catalog: fake.catalog,
    location: { kind: 'draft' as const, userId: fakeUserId },
    scopeKey: 'local:user1',
    storage,
    signal: controller.signal,
    fetchFile,
  };
  return { ...fake, records, controller, fetchFile, options };
}
describe('open a prepared benchmark workspace', () => {
  it('publishes a ready pointer only after the normal import completes', async () => {
    const f = fixture();
    let complete!: (
      value: Awaited<ReturnType<typeof createWorkspaceFromCrystalFile>>,
    ) => void;
    imported.mockImplementation(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    const pending = openBenchWorkspace('modern-1k', f.options);
    await vi.waitFor(() => expect(imported).toHaveBeenCalledOnce());
    expect(f.records.size).toBe(0);
    complete({
      workspaceId: 'ready-workspace',
      warnings: [],
      dispose: vi.fn(),
    });
    expect((await pending).workspaceId).toBe('ready-workspace');
    expect([...f.records.values()]).toEqual(['ready-workspace']);
  });
  it('opens a previously prepared ordinary workspace without downloading or importing it again', async () => {
    const f = fixture();
    imported.mockResolvedValue({
      workspaceId: 'ready-workspace',
      warnings: [],
      dispose: vi.fn(),
    });
    await openBenchWorkspace('modern-1k', f.options);
    vi.mocked(f.catalog.getWorkspace).mockResolvedValue({
      id: 'ready-workspace',
      trashedAt: null,
    } as never);
    f.fetchFile.mockClear();
    expect((await openBenchWorkspace('modern-1k', f.options)).workspaceId).toBe(
      'ready-workspace',
    );
    expect(f.fetchFile).not.toHaveBeenCalled();
    expect(imported).toHaveBeenCalledOnce();
  });
  it('does not mark a failed import as ready', async () => {
    const f = fixture();
    imported.mockRejectedValue(new Error('Cannot prepare'));
    await expect(openBenchWorkspace('modern-1k', f.options)).rejects.toThrow(
      'Cannot prepare',
    );
    expect(f.records.size).toBe(0);
  });
  it('releases a completed import if its initiating view has been closed', async () => {
    const f = fixture();
    const dispose = vi.fn();
    imported.mockImplementation(async () => {
      f.controller.abort();
      return { workspaceId: 'stale', warnings: [], dispose };
    });
    await expect(openBenchWorkspace('modern-1k', f.options)).rejects.toThrow();
    expect(dispose).toHaveBeenCalledOnce();
    expect(f.records.size).toBe(0);
  });
  it('keeps ready pointers separated by backend/account', async () => {
    const f = fixture();
    imported.mockResolvedValue({
      workspaceId: 'prepared',
      warnings: [],
      dispose: vi.fn(),
    });
    await openBenchWorkspace('modern-1k', f.options);
    await openBenchWorkspace('modern-1k', {
      ...f.options,
      scopeKey: 'hosted:user1',
    });
    expect(f.records.size).toBe(2);
    expect(imported).toHaveBeenCalledTimes(2);
  });
});
