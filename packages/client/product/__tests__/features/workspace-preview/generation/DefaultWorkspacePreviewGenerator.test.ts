import { describe, expect, it, vi } from 'vitest';
import type {
  WorkspacePreviewManifest,
  WorkspacePreviewRepository,
} from '@repo/workspace';
import { DefaultWorkspacePreviewGenerator } from '@/features/workspace-preview/generation/DefaultWorkspacePreviewGenerator';
import type {
  WorkspacePreviewCheckpoint,
  WorkspacePreviewRenderer,
  WorkspacePreviewSource,
  WorkspacePreviewDocument,
} from '@/features/workspace-preview/generation/types';
import type { Theme } from '@/shared/types/theme';

const reference = (workspaceId: string) => ({
  workspaceId,
  origin: {
    kind: 'local' as const,
    libraryId: 'test-library',
    accountId: 'test-user',
  },
});
function leased(
  doc: WorkspacePreviewDocument['doc'] & { destroy(): Promise<void> },
): WorkspacePreviewDocument {
  return { ref: reference('workspace-1'), doc, close: () => doc.destroy() };
}
const checkpoint = (
  revision = 'revision-1',
  firstPageId: string | null = 'page-1',
) =>
  ({
    snapshot: {
      workspaceId: 'workspace-1',
      update: new Uint8Array(),
      revision,
    },
    firstPageId,
  }) satisfies WorkspacePreviewCheckpoint;

function manifest(
  overrides: Partial<WorkspacePreviewManifest> = {},
): WorkspacePreviewManifest {
  return {
    workspaceId: 'workspace-1' as never,
    preset: 'workspace-card-v1',
    rendererVersion: '8:dark',
    width: 960,
    height: 600,
    targetRevision: 'revision-1',
    renderedRevision: null,
    firstPageId: 'page-1',
    reference: 'old-reference' as never,
    status: 'stale',
    generatedAt: null,
    lastFailureAt: null,
    lease: null,
    ...overrides,
  };
}

function fixture(
  overrides: Partial<WorkspacePreviewRepository> = {},
  now = () => 100,
  getTheme?: () => Theme,
) {
  const repository = {
    // The real `markStale` settles the manifest on the requested target and
    // returns it, so the generator reads the aimed state in one round trip.
    markStale: vi.fn(
      async (input: { sourceRevision: string; firstPageId: string | null }) =>
        manifest({
          targetRevision: input.sourceRevision,
          firstPageId: input.firstPageId,
        }),
    ),
    getManifest: vi.fn(async () => null),
    readAsset: vi.fn(),
    subscribe: vi.fn(),
    beginGeneration: vi.fn(async (input) => ({
      id: 'lease-1',
      workspaceId: input.workspaceId,
      sourceRevision: input.sourceRevision,
      firstPageId: input.firstPageId,
      expiresAt: input.at + input.leaseMs,
    })),
    commitGeneration: vi.fn(async () => manifest({ status: 'fresh' })),
    failGeneration: vi.fn(async () => manifest({ status: 'failed' })),
    ...overrides,
  } as unknown as WorkspacePreviewRepository;
  const renderer: WorkspacePreviewRenderer = {
    render: vi.fn(async () => ({
      bytes: new Uint8Array([1]),
      mimeType: 'image/jpeg' as const,
    })),
    destroy: vi.fn(async () => undefined),
  };
  const source: WorkspacePreviewSource = { open: vi.fn() };
  return {
    repository,
    renderer,
    source,
    generator: new DefaultWorkspacePreviewGenerator({
      repository,
      renderer,
      source,
      reference,
      now,
      getTheme,
    }),
  };
}

describe('DefaultWorkspacePreviewGenerator', () => {
  it('checks the stored budget before opening a document for repair', async () => {
    const f = fixture();
    f.source.canRepair = vi.fn(async () => false);
    await f.generator.repair('workspace-1' as never);
    expect(f.source.open).not.toHaveBeenCalled();
    expect(f.repository.markStale).not.toHaveBeenCalled();
    expect(f.renderer.render).not.toHaveBeenCalled();
  });

  it('aims the manifest and reads the settled state in one round trip', async () => {
    const f = fixture();

    await expect(f.generator.generateSnapshot(checkpoint())).resolves.toEqual({
      status: 'committed',
    });

    // Restating the target is part of generating: `beginGeneration` only issues
    // a lease for the manifest's CURRENT target, so a separate read would just
    // repeat what `markStale` already returned.
    expect(f.repository.markStale).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceRevision: 'revision-1',
        firstPageId: 'page-1',
        at: 100,
        rendererVersion: '8:dark',
      }),
    );
    expect(f.repository.getManifest).not.toHaveBeenCalled();
    expect(f.renderer.render).toHaveBeenCalledWith(
      expect.objectContaining({ background: '#2a2a2a' }),
    );
  });

  it('bakes the current canvas colour and version after each theme change', async () => {
    let theme: Theme = 'dark';
    const f = fixture(
      {},
      () => 100,
      () => theme,
    );

    await f.generator.generateSnapshot(checkpoint());
    theme = 'light';
    await f.generator.generateSnapshot(checkpoint());

    expect(
      vi
        .mocked(f.repository.markStale)
        .mock.calls.map(([input]) => input.rendererVersion),
    ).toEqual(['8:dark', '8:light']);
    expect(
      vi
        .mocked(f.renderer.render)
        .mock.calls.map(([input]) => input.background),
    ).toEqual(['#2a2a2a', '#ffffff']);
  });

  it('owns lease and settlement timestamps through one injected clock', async () => {
    let now = 100;
    const f = fixture({}, () => now);
    vi.mocked(f.renderer.render).mockImplementation(async () => {
      now = 10;
      return { bytes: new Uint8Array([1]), mimeType: 'image/jpeg' };
    });

    await expect(f.generator.generateSnapshot(checkpoint())).resolves.toEqual({
      status: 'committed',
    });

    expect(f.repository.beginGeneration).toHaveBeenCalledWith(
      expect.objectContaining({ at: 100, leaseMs: 45_000 }),
    );
    expect(f.repository.commitGeneration).toHaveBeenCalledWith(
      expect.objectContaining({ at: 100 }),
    );
  });

  it('reports the durable throttle deadline and bypasses it only for a final flush', async () => {
    const f = fixture({
      markStale: vi.fn(async () => manifest({ generatedAt: 50 })),
    });

    await expect(f.generator.generateSnapshot(checkpoint())).resolves.toEqual({
      status: 'retry',
      retryAt: 60_050,
    });
    expect(f.repository.beginGeneration).not.toHaveBeenCalled();

    await expect(
      f.generator.generateSnapshot(checkpoint(), {
        bypassMinInterval: true,
      }),
    ).resolves.toEqual({ status: 'committed' });
    expect(f.repository.beginGeneration).toHaveBeenCalledOnce();
  });

  it('rebakes a stale preview of the same revision immediately after an appearance change', async () => {
    const f = fixture({
      markStale: vi.fn(async () =>
        manifest({
          status: 'stale',
          renderedRevision: 'revision-1',
          generatedAt: 50,
        }),
      ),
    });

    await expect(f.generator.generateSnapshot(checkpoint())).resolves.toEqual({
      status: 'committed',
    });
    expect(f.renderer.render).toHaveBeenCalledOnce();
  });

  it('skips a manifest already rendered at this revision', async () => {
    const f = fixture({
      markStale: vi.fn(async () =>
        manifest({ status: 'fresh', renderedRevision: 'revision-1' }),
      ),
    });

    await expect(f.generator.generateSnapshot(checkpoint())).resolves.toEqual({
      status: 'up-to-date',
    });
    expect(f.renderer.render).not.toHaveBeenCalled();
  });

  it('waits for a live lease and captures once it expires', async () => {
    let now = 100;
    const liveLease = {
      id: 'other-tab',
      workspaceId: 'workspace-1' as never,
      sourceRevision: 'revision-1',
      firstPageId: 'page-1',
      expiresAt: 45_100,
    };
    const f = fixture(
      {
        markStale: vi.fn(async () =>
          now < liveLease.expiresAt
            ? manifest({ status: 'generating', lease: liveLease })
            : manifest({ status: 'stale', lease: null }),
        ),
      },
      () => now,
    );

    await expect(f.generator.generateSnapshot(checkpoint())).resolves.toEqual({
      status: 'retry',
      retryAt: liveLease.expiresAt,
    });
    expect(f.renderer.render).not.toHaveBeenCalled();

    now = liveLease.expiresAt;
    await expect(f.generator.generateSnapshot(checkpoint())).resolves.toEqual({
      status: 'committed',
    });
  });

  it('reports a lease lost to another writer as superseded, not as failure', async () => {
    const f = fixture({ beginGeneration: vi.fn(async () => null) });

    await expect(f.generator.generateSnapshot(checkpoint())).resolves.toEqual({
      status: 'retry',
      retryAt: 20_100,
    });
    expect(f.repository.getManifest).toHaveBeenCalledOnce();
  });

  it('treats a superseded commit as normal', async () => {
    const f = fixture({ commitGeneration: vi.fn(async () => null) });

    await expect(f.generator.generateSnapshot(checkpoint())).resolves.toEqual({
      status: 'superseded',
    });
  });

  it('releases a failed lease without backdating it and stays capturable afterwards', async () => {
    let now = 100;
    const f = fixture({}, () => now);
    vi.mocked(f.renderer.render).mockImplementationOnce(async () => {
      now = 10;
      throw new Error('context lost');
    });

    await expect(f.generator.generateSnapshot(checkpoint())).rejects.toThrow(
      'context lost',
    );
    expect(f.repository.failGeneration).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ at: 100 }),
    );
    expect(f.repository.commitGeneration).not.toHaveBeenCalled();

    now = 100;
    await expect(
      f.generator.generateSnapshot(checkpoint('revision-2')),
    ).resolves.toEqual({ status: 'committed' });
  });

  it('skips repairing a document still awaiting its authoritative state', async () => {
    const awaiting = {
      isAwaitingAuthority: vi.fn(() => true),
      captureSnapshot: vi.fn(() => checkpoint().snapshot),
      getUserPages: vi.fn(() => {
        throw new Error('roots unavailable');
      }),
      destroy: vi.fn(async () => undefined),
    };
    const f = fixture();
    vi.mocked(f.source.open).mockResolvedValueOnce(leased(awaiting));

    await expect(
      f.generator.repair('workspace-1' as never),
    ).resolves.toBeUndefined();

    expect(awaiting.captureSnapshot).not.toHaveBeenCalled();
    expect(f.renderer.render).not.toHaveBeenCalled();
    expect(awaiting.destroy).toHaveBeenCalledOnce();
  });

  it('serializes repairs at concurrency one and always releases opened documents', async () => {
    let releaseFirst: (() => void) | undefined;
    const openedDocument = (revision: string) => ({
      isAwaitingAuthority: vi.fn(() => false),
      captureSnapshot: vi.fn(() => checkpoint(revision).snapshot),
      getUserPages: vi.fn(() => [{ id: 'page-1', name: 'Page' }]),
      destroy: vi.fn(async () => undefined),
    });
    const first = openedDocument('one');
    const second = openedDocument('two');
    const f = fixture();
    vi.mocked(f.renderer.render)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            releaseFirst = () =>
              resolve({ bytes: new Uint8Array([1]), mimeType: 'image/jpeg' });
          }),
      )
      .mockResolvedValueOnce({
        bytes: new Uint8Array([2]),
        mimeType: 'image/jpeg',
      });
    vi.mocked(f.source.open)
      .mockResolvedValueOnce(leased(first))
      .mockResolvedValueOnce(leased(second));

    const one = f.generator.repair('workspace-1' as never);
    const two = f.generator.repair('workspace-1' as never);
    await vi.waitFor(() => expect(releaseFirst).toBeTypeOf('function'));

    // A repair opens a second copy of a possibly-large document, so only one
    // may be resident at a time.
    expect(f.source.open).toHaveBeenCalledTimes(1);
    releaseFirst?.();
    await Promise.all([one, two]);

    expect(f.source.open).toHaveBeenCalledTimes(2);
    expect(first.destroy).toHaveBeenCalledOnce();
    expect(second.destroy).toHaveBeenCalledOnce();
  });

  it('closes idempotently, rejects queued repairs before opening documents, and releases the active document', async () => {
    let finishRender!: () => void;
    const activeDocument = {
      isAwaitingAuthority: vi.fn(() => false),
      captureSnapshot: vi.fn(() => checkpoint('active').snapshot),
      getUserPages: vi.fn(() => [{ id: 'page-1', name: 'Page' }]),
      destroy: vi.fn(async () => undefined),
    };
    const queuedDocument = {
      isAwaitingAuthority: vi.fn(() => false),
      captureSnapshot: vi.fn(() => checkpoint('queued').snapshot),
      getUserPages: vi.fn(() => [{ id: 'page-1', name: 'Page' }]),
      destroy: vi.fn(async () => undefined),
    };
    const renderPending = new Promise<void>((resolve) => {
      finishRender = resolve;
    });
    const setup = fixture();
    vi.mocked(setup.renderer.render).mockImplementation(async () => {
      await renderPending;
      return { bytes: new Uint8Array([1]), mimeType: 'image/jpeg' };
    });
    vi.mocked(setup.source.open)
      .mockResolvedValueOnce(leased(activeDocument))
      .mockResolvedValueOnce(leased(queuedDocument));

    const active = setup.generator.repair('workspace-1' as never);
    const queued = setup.generator.repair('workspace-2' as never);
    await vi.waitFor(() => expect(setup.source.open).toHaveBeenCalledOnce());

    let firstClose: Promise<void> | undefined;
    let secondClose: Promise<void> | undefined;
    try {
      firstClose = setup.generator.close();
      secondClose = setup.generator.close();
      await expect(queued).rejects.toThrow('closed');
      expect(setup.source.open).toHaveBeenCalledOnce();
    } finally {
      finishRender();
    }

    await expect(active).resolves.toBeUndefined();
    await expect(firstClose).resolves.toBeUndefined();
    await expect(secondClose).resolves.toBeUndefined();
    expect(activeDocument.destroy).toHaveBeenCalledOnce();
    expect(queuedDocument.destroy).not.toHaveBeenCalled();
  });
});

it.each(['fresh', 'stale', 'raced'] as const)(
  'uses the held repair lease, copying the document only when it moved (%s)',
  async (mode) => {
    const { WorkspaceDoc } = await import('@repo/workspace');
    const doc = await WorkspaceDoc.createEphemeral({
      workspaceId: 'workspace-1',
      backend: 'yjs',
    });
    const close = vi.fn(() => doc.destroy());
    const capture = vi.spyOn(doc, 'captureSnapshot');
    const revision = doc.getRevision();
    const firstPageId = doc.getUserPages()[0]!.id;
    const f = fixture(
      mode === 'fresh'
        ? {
            markStale: async () =>
              manifest({
                status: 'fresh',
                targetRevision: revision,
                renderedRevision: revision,
                firstPageId,
              }),
          }
        : {},
    );
    vi.mocked(f.source.open).mockResolvedValue({
      ref: reference(doc.id),
      doc,
      close,
    });
    if (mode === 'raced')
      vi.mocked(f.renderer.render).mockImplementationOnce(async () => {
        doc.ydoc.getMap('test').set('changed', 1);
        return { bytes: new Uint8Array([1]), mimeType: 'image/jpeg' };
      });
    await f.generator.repair(doc.id as never);
    expect(capture).toHaveBeenCalledTimes(mode === 'raced' ? 1 : 0);
    expect(f.renderer.render).toHaveBeenCalledTimes(
      mode === 'fresh' ? 0 : mode === 'stale' ? 1 : 2,
    );
    expect(f.repository.commitGeneration).toHaveBeenCalledTimes(
      mode === 'fresh' ? 0 : 1,
    );
    expect(close).toHaveBeenCalledTimes(1);
  },
);

it.each(['fresh', 'stale', 'changed-during-admission'] as const)(
  'checks a local card before a new lease on its source (%s)',
  async (mode) => {
    const { WorkspaceDoc } = await import('@repo/workspace');
    const { workspaceCardTarget } =
      await import('@/features/workspace-preview/generation/workspacePreviewCheckpoint');
    const doc = await WorkspaceDoc.createEphemeral({
      workspaceId: 'workspace-1',
      backend: 'yjs',
    });
    const ref = reference(doc.id);
    const close = vi.fn(async () => {});
    const capture = vi.spyOn(doc, 'captureSnapshot');
    const checkpoint = workspaceCardTarget(doc, ref);
    const revision = checkpoint.snapshot.revision;
    const f = fixture({
      markStale: async () => {
        if (mode === 'changed-during-admission')
          doc.ydoc.getMap('test').set('n', 2);
        return manifest({
          targetRevision: revision,
          firstPageId: checkpoint.firstPageId,
          status: mode === 'fresh' ? 'fresh' : 'stale',
          renderedRevision: mode === 'fresh' ? revision : null,
        });
      },
    });
    vi.mocked(f.source.open).mockResolvedValue({ ref, doc, close });
    try {
      const result = await f.generator.generateSnapshot(checkpoint);
      expect(result.status).toBe(
        mode === 'fresh'
          ? 'up-to-date'
          : mode === 'stale'
            ? 'committed'
            : 'superseded',
      );
      expect(capture).not.toHaveBeenCalled();
      expect(f.source.open).toHaveBeenCalledTimes(mode === 'fresh' ? 0 : 1);
      expect(close).toHaveBeenCalledTimes(mode === 'fresh' ? 0 : 1);
      expect(f.renderer.render).toHaveBeenCalledTimes(mode === 'stale' ? 1 : 0);
    } finally {
      await doc.destroy();
    }
  },
);

it('draws a card for a file someone keeps writing to while it is repaired', async () => {
  const { WorkspaceDoc } = await import('@repo/workspace');
  const doc = await WorkspaceDoc.createEphemeral({
    workspaceId: 'workspace-1',
    backend: 'yjs',
  });
  const f = fixture();
  vi.mocked(f.source.open).mockResolvedValue({
    ref: reference(doc.id),
    doc,
    close: () => doc.destroy(),
  });
  // An agent working on the file in the background: it moves during every render.
  let edits = 0;
  vi.mocked(f.renderer.render).mockImplementation(async () => {
    doc.ydoc.getMap('test').set('changed', ++edits);
    return { bytes: new Uint8Array([1]), mimeType: 'image/jpeg' };
  });

  // A card asks for its repair once (`useWorkspacePreviewVisibility`).
  await f.generator.repair(doc.id as never);

  expect(f.repository.commitGeneration).toHaveBeenCalledTimes(1);
});

it('keeps the editor writable when its final card and a reopen wait on the same close', async () => {
  const { localLibraryFixture } =
    await import('../../workspace-runtime/_library');
  const { createWorkspaceDocumentService } =
    await import('@/features/workspace-runtime/workspaceDocumentService');
  const { createWorkspacePreviewSource } =
    await import('@/features/workspace-preview/generation/workspacePreviewSource');
  const { workspaceCardTarget } =
    await import('@/features/workspace-preview/generation/workspacePreviewCheckpoint');
  const lib = localLibraryFixture();
  const documents = createWorkspaceDocumentService({ localLibrary: lib.host });
  const open = () => documents.open(lib.ref, new AbortController().signal);
  const leaving = await open();
  const target = workspaceCardTarget(leaving.doc);
  const f = fixture();
  f.source.open = createWorkspacePreviewSource(documents).open;
  let closing!: () => void;
  let finish!: () => void;
  const started = new Promise<void>((resolve) => {
    closing = resolve;
  });
  const held = new Promise<void>((resolve) => {
    finish = resolve;
  });
  lib.close.mockImplementationOnce(() => {
    closing();
    return held;
  });
  const retired = leaving.close();
  await started;
  const card = f.generator.generateSnapshot(target, {
    bypassMinInterval: true,
  });
  const reopening = open();
  // Let both native admissions finish while the old storage lease is retiring.
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  finish();
  const editor = await reopening;
  try {
    await retired;
    await card;
    expect(f.repository.commitGeneration).toHaveBeenCalledOnce();
    expect(editor.authority.getSnapshot().status).toBe('edit');
  } finally {
    await editor.close();
    await f.generator.close();
  }
});
