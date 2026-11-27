import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceDoc, workspaceDbName } from '@repo/workspace';
import { createTestNode } from '@repo/engine/testing';
import {
  emptyDocument,
  MAX_CONTAINER_BYTES,
  MAX_ENTRY_BYTES,
  pack,
  print,
} from '@repo/crystal-format';
import {
  createFakeWorkspaceCatalog,
  fakeProjectId,
  fakeTeamId,
  fakeUserId,
} from '../workspace-catalog/_fakeCatalog';
import {
  CrystalImportError,
  createWorkspaceFromCrystalFile,
  importCrystalFile,
} from '@/features/crystal-file';
import { importJob } from '@/features/import-jobs/core/importJobs';
import { fakeDocuments } from '../import-jobs/_fakeDocuments';
import {
  claimZipEntrySize,
  fileOf,
  removeZipEntry,
  seededBundleBytes,
} from './_crystalFixtures';

const tracked = vi.hoisted(() => [] as { type?: string; code?: string }[]);
vi.mock('@/features/product-analytics/core/productAnalytics', () => ({
  canCollectProduct: () => true,
  trackProduct: (data: { type?: string }) => tracked.push(data),
}));

const location = {
  kind: 'project' as const,
  teamId: fakeTeamId,
  projectId: fakeProjectId,
};
const created = new Set<string>();
afterEach(async () => {
  for (const id of created) {
    await new Promise<void>((resolve) => {
      const request = indexedDB.deleteDatabase(workspaceDbName(id));
      request.onsuccess = () => resolve();
      request.onerror = () => resolve();
    });
  }
  created.clear();
});

const crystalText = (body: string) =>
  `<Crystal version="1" baseFontSize={16}>\n  <Page id="p1" name="Home">\n${body}  </Page>\n</Crystal>\n`;

describe('createWorkspaceFromCrystalFile', () => {
  it('registers the workspace under the file name, case-insensitively', async () => {
    const fake = createFakeWorkspaceCatalog();
    const result = await createWorkspaceFromCrystalFile(
      fileOf(await seededBundleBytes(), 'Launch.CRYSTAL'),
      {
        catalog: fake.catalog,
        location,
        generateId: () => 'id-1',
        now: () => 50,
      },
    );
    created.add(result.workspaceId);
    result.dispose();
    expect(fake.catalog.createWorkspace).toHaveBeenCalledWith({
      id: 'id-1',
      name: 'Launch',
      location,
      actorId: fakeUserId,
      at: 50,
    });
  });

  it('reports rounded geometry and still imports', async () => {
    const fake = createFakeWorkspaceCatalog();
    const bytes = pack({
      text: crystalText(
        '    <Rect id="a" name="A" x={12.5} y={0} w={100} h={40.25} />\n',
      ),
      images: new Map(),
      fonts: [],
    });
    const result = await createWorkspaceFromCrystalFile(
      fileOf(bytes, 'r.crystal'),
      {
        catalog: fake.catalog,
        location,
        generateId: () => 'id-2',
      },
    );
    created.add(result.workspaceId);
    expect(result.warnings).toEqual([
      {
        feature: 'Geometry',
        reason:
          '2 fractional position/size values were rounded to whole pixels.',
      },
    ]);
    const doc = await WorkspaceDoc.open({ workspaceId: 'id-2' });
    expect(
      doc.getPages()[0]!.sceneGraph.getNode('a')?.components.transform.x,
    ).toBe(13);
    await doc.destroy();
    result.dispose();
  });

  it('refuses a malformed container and a strict-parse failure without creating a workspace', async () => {
    const fake = createFakeWorkspaceCatalog();
    await expect(
      createWorkspaceFromCrystalFile(
        fileOf(new Uint8Array([1, 2, 3]), 'x.crystal'),
        {
          catalog: fake.catalog,
          location,
        },
      ),
    ).rejects.toBeInstanceOf(CrystalImportError);
    const bad = pack({
      text: crystalText('    <Rect id="a" x={1} y={0} w={10} h={10}\n'),
      images: new Map(),
      fonts: [],
    });
    await expect(
      createWorkspaceFromCrystalFile(fileOf(bad, 'y.crystal'), {
        catalog: fake.catalog,
        location,
      }),
    ).rejects.toMatchObject({ code: 'parse' });
    expect(fake.catalog.createWorkspace).not.toHaveBeenCalled();
  });

  it('refuses a container whose manifest names an image the zip lacks', async () => {
    const fake = createFakeWorkspaceCatalog();
    const good = pack({
      text: crystalText(''),
      images: new Map([['sha256:x', new Uint8Array([1])]]),
      fonts: [],
    });
    const tampered = removeZipEntry(good, 'assets/images/sha256:x');
    await expect(
      createWorkspaceFromCrystalFile(fileOf(tampered, 'z.crystal'), {
        catalog: fake.catalog,
        location,
      }),
    ).rejects.toMatchObject({ code: 'container' });
    expect(fake.catalog.createWorkspace).not.toHaveBeenCalled();
  });

  it('refuses a design with no pages, which the editor could not open', async () => {
    const fake = createFakeWorkspaceCatalog();
    const bytes = pack({
      text: print(emptyDocument()),
      images: new Map(),
      fonts: [],
    });
    await expect(
      createWorkspaceFromCrystalFile(fileOf(bytes, 'empty.crystal'), {
        catalog: fake.catalog,
        location,
      }),
    ).rejects.toMatchObject({
      code: 'parse',
      message: 'design.crystal has no pages',
    });
    expect(fake.catalog.createWorkspace).not.toHaveBeenCalled();
  });

  it('refuses a file larger than the container limit without reading it', async () => {
    const fake = createFakeWorkspaceCatalog();
    const file = fileOf(await seededBundleBytes(), 'huge.crystal');
    Object.defineProperty(file, 'size', { value: MAX_CONTAINER_BYTES + 1 });
    const read = vi.spyOn(file, 'arrayBuffer');
    await expect(
      createWorkspaceFromCrystalFile(file, { catalog: fake.catalog, location }),
    ).rejects.toMatchObject({
      code: 'too-large',
      userMessage: 'This is not a valid .crystal file. Try exporting it again.',
    });
    expect(read).not.toHaveBeenCalled();
    expect(fake.catalog.createWorkspace).not.toHaveBeenCalled();
  });

  it('turns an apply rejection into a warning and still creates the workspace', async () => {
    const fake = createFakeWorkspaceCatalog();
    // A Section may only live under a Section or at root; nesting it under a Rect is rejected by canAcceptChild.
    const bytes = pack({
      text: crystalText(
        '    <Rect id="r" name="R" x={0} y={0} w={10} h={10}>\n      <Section id="s" name="S" x={0} y={0} w={5} h={5} />\n    </Rect>\n',
      ),
      images: new Map(),
      fonts: [],
    });
    const result = await createWorkspaceFromCrystalFile(
      fileOf(bytes, 'w.crystal'),
      {
        catalog: fake.catalog,
        location,
        generateId: () => 'id-3',
      },
    );
    created.add(result.workspaceId);
    expect(
      result.warnings.some(
        (warning) =>
          warning.feature === 'Import' &&
          warning.reason.startsWith('cannot-accept-child'),
      ),
    ).toBe(true);
    result.dispose();
  });
});

it('hosted import freezes its parent before file hydration and materializes only the actual returned child in the V2 cache', async () => {
  const { createHostedCatalogScope } =
    await import('@/features/workspace-catalog/hostedCatalogTransport');
  const { createHostedCatalogApi } =
    await import('@/features/workspace-catalog/hostedCatalogApi');
  const { createResourceLinkContext, hostedWorkspaceCacheKey } =
    await import('@/features/workspace-catalog/resourceLinkContext');
  const { signedInProductAuth } = await import('../auth/_testProductRuntime');
  const fake = createFakeWorkspaceCatalog();
  const requests: Request[] = [];
  const id = 'actual-hosted-child';
  const metadata = {
    id,
    name: 'Imported design',
    location,
    sortKey: 'a',
    createdBy: fakeUserId,
    updatedBy: fakeUserId,
    createdAt: 1,
    updatedAt: 1,
    trashedAt: null,
    capabilities: { canEdit: true },
  };
  const scope = createHostedCatalogScope({
    baseUrl: 'https://api.test',
    session: signedInProductAuth().session,
    fetch: async (request) => {
      requests.push(request);
      return Response.json({ json: metadata });
    },
  });
  const runtime = {
    scope,
    version: 2 as const,
    api: createHostedCatalogApi(scope),
    links: createResourceLinkContext({ scope }),
  };
  runtime.links.remember(
    `https://app.test/project/${location.projectId}?linkId=initial`,
  );
  const origin = runtime.links.capture({
    kind: 'project',
    id: location.projectId,
  });

  const bytes = await seededBundleBytes();
  let release!: () => void;
  const file = new File([new Uint8Array(bytes)], 'Imported design.crystal');
  vi.spyOn(file, 'arrayBuffer').mockImplementation(async () => {
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    return new Uint8Array(bytes).buffer;
  });
  const importing = createWorkspaceFromCrystalFile(file, {
    catalog: fake.catalog,
    location,
    hosted: { runtime, origin },
    generateId: () => 'requested-child',
  });
  await vi.waitFor(() => expect(release).toBeTypeOf('function'));
  expect(requests).toHaveLength(0);
  runtime.links.remember(
    `https://app.test/project/${location.projectId}?linkId=replacement`,
  );
  release();
  let imported:
    | Awaited<ReturnType<typeof createWorkspaceFromCrystalFile>>
    | undefined;
  let doc: WorkspaceDoc | undefined;
  const childOrigin = {
    ...origin,
    resource: { kind: 'workspace' as const, id },
  };
  const cacheKey = hostedWorkspaceCacheKey(childOrigin);
  try {
    imported = await importing;
    expect(imported.workspaceId).toBe(id);
    expect(fake.catalog.createWorkspace).not.toHaveBeenCalled();
    expect(requests[0]?.headers.get('x-crystal-resource-link')).toBe('initial');
    expect((await requests[0]!.clone().json()).json.id).toBe('requested-child');
    expect(
      requests.every(
        (request) =>
          request.headers.get('x-crystal-resource-link') === 'initial',
      ),
    ).toBe(true);
    doc = await WorkspaceDoc.open({
      workspaceId: id,
      cacheKey,
      onFreshDocument: async () => 'await-authority',
    });
    expect(doc.isAwaitingAuthority()).toBe(false);
    expect(doc.getPages().length).toBeGreaterThan(0);
    expect(
      (await indexedDB.databases()).some(
        (db) => db.name === workspaceDbName(id),
      ),
    ).toBe(false);
    scope.destroy();
    expect(() => doc!.renamePage(doc!.getPages()[0]!.id, 'Stale')).toThrow();
  } finally {
    imported?.dispose();
    await doc?.destroy();
    scope.destroy();
    await new Promise<void>((resolve) => {
      const request = indexedDB.deleteDatabase(workspaceDbName(id, cacheKey));
      request.onsuccess = () => resolve();
    });
  }
});

it.each(['metadata', 'open', 'populate', 'final-edit'] as const)(
  'I1 preserves actual hosted child and phase after %s failure',
  async (failure) => {
    const { registerImportedWorkspace } =
      await import('@/features/workspace-catalog/application/registerImportedWorkspace');
    const { createHostedCatalogScope } =
      await import('@/features/workspace-catalog/hostedCatalogTransport');
    const { createHostedCatalogApi } =
      await import('@/features/workspace-catalog/hostedCatalogApi');
    const { createResourceLinkContext } =
      await import('@/features/workspace-catalog/resourceLinkContext');
    const { signedInProductAuth } = await import('../auth/_testProductRuntime');
    const fake = createFakeWorkspaceCatalog();
    let gets = 0;
    let creates = 0;
    const scope = createHostedCatalogScope({
      baseUrl: 'https://api.test',
      session: signedInProductAuth().session,
      fetch: async (request) => {
        const creating = new URL(request.url).pathname.endsWith('/create');
        if (creating) creates++;
        else gets++;
        if (!creating && failure === 'metadata')
          throw new Error('metadata offline');
        return Response.json({
          json: {
            id: `actual-${failure}`,
            name: 'Partial',
            location: { kind: 'draft', userId: fakeUserId },
            sortKey: 'a',
            createdBy: fakeUserId,
            updatedBy: fakeUserId,
            createdAt: 1,
            updatedAt: 1,
            trashedAt: null,
            capabilities: {
              canView: true,
              canEdit: !(failure === 'final-edit' && gets >= 3),
            },
          },
        });
      },
    });
    const runtime = {
      scope,
      version: 2 as const,
      api: createHostedCatalogApi(scope),
      links: createResourceLinkContext({ scope }),
    };
    const cause = new Error('local setup failure');
    const open =
      failure === 'open'
        ? vi.spyOn(WorkspaceDoc, 'open').mockRejectedValueOnce(cause)
        : undefined;
    try {
      const error = await registerImportedWorkspace({
        catalog: fake.catalog,
        location: { kind: 'draft', userId: fakeUserId },
        hosted: { runtime },
        generateId: () => 'proposed-is-not-the-child',
        workspaceName: 'Partial',
        populate: async () => {
          if (failure === 'populate') throw cause;
        },
      }).catch((error: unknown) => error);
      expect(error).toMatchObject({
        name: 'CommittedWorkspaceError',
        committed: {
          origin: { resource: { kind: 'workspace', id: `actual-${failure}` } },
          phase:
            failure === 'metadata'
              ? 'metadata'
              : failure === 'open'
                ? 'materialization'
                : failure === 'populate'
                  ? 'population'
                  : 'completion',
        },
      });
      const { CommittedWorkspaceError } =
        await import('@/features/workspace-catalog/application/registerImportedWorkspace');
      if (!(error instanceof CommittedWorkspaceError))
        throw new Error('Expected committed failure');
      if (failure === 'open' || failure === 'populate')
        expect(error.cause).toBe(cause);
      expect(JSON.parse(JSON.stringify(error))).toEqual({
        name: 'CommittedWorkspaceError',
        message: 'File created, but setup did not finish.',
        workspaceId: `actual-${failure}`,
        phase: error.committed.phase,
      });
      expect(creates).toBe(1);
      expect(fake.catalog.createWorkspace).not.toHaveBeenCalled();
    } finally {
      open?.mockRestore();
      scope.destroy();
    }
  },
);

it('I1 preserves an uncommitted local failure without inventing a server receipt', async () => {
  const { registerImportedWorkspace } =
    await import('@/features/workspace-catalog/application/registerImportedWorkspace');
  const fake = createFakeWorkspaceCatalog();
  const error = new Error('local population failed');
  await expect(
    registerImportedWorkspace({
      catalog: fake.catalog,
      location,
      workspaceName: 'Local',
      generateId: () => 'failed-local',
      populate: async () => {
        throw error;
      },
    }),
  ).rejects.toBe(error);
  expect(fake.catalog.createWorkspace).not.toHaveBeenCalled();
});

it('I2 checks original ownership again after an asynchronous pre-registration gate', async () => {
  const fake = createFakeWorkspaceCatalog();
  let current = true;
  let release!: () => void;
  const file = fileOf(await seededBundleBytes(), 'Retired.crystal');
  // Structural assignment keeps this behavioral RED independent of the new optional field's type.
  const options = {
    catalog: fake.catalog,
    location,
    generateId: () => 'retired-before-registration',
    assertCurrent: () => {
      if (!current) throw new Error('Attempt retired');
    },
    beforeRegister: () =>
      new Promise<void>((resolve) => {
        release = resolve;
      }),
  };
  const importing = createWorkspaceFromCrystalFile(file, options);
  await vi.waitFor(() => expect(release).toBeTypeOf('function'));
  current = false;
  release();
  const result = await importing.catch((error: unknown) => error);
  if (
    result &&
    typeof result === 'object' &&
    'dispose' in result &&
    typeof result.dispose === 'function'
  )
    result.dispose();
  expect(fake.catalog.createWorkspace).not.toHaveBeenCalled();
  expect(result).toMatchObject({ message: 'Attempt retired' });
});

describe('importCrystalFile', () => {
  const deps = (fake = createFakeWorkspaceCatalog()) => ({
    catalog: fake.catalog,
    location,
    documents: fakeDocuments,
    reference: fakeDocuments.reference,
  });

  it('opens the file at once and writes the design in while it loads', async () => {
    const fake = createFakeWorkspaceCatalog();
    const result = await importCrystalFile(
      fileOf(await seededBundleBytes(), 'Launch.crystal'),
      { ...deps(fake), generateId: () => 'job-1' },
    );
    created.add(result.workspaceId);
    expect(result.warnings).toEqual([]);
    expect(fake.catalog.createWorkspace).toHaveBeenCalledOnce();
    expect(importJob('job-1')).toMatchObject({ status: 'importing' });
    await vi.waitFor(() => expect(importJob('job-1')).toBeUndefined());
    const doc = await WorkspaceDoc.open({ workspaceId: 'job-1' });
    expect(doc.getPages()[0]!.sceneGraph.getNode('hero')?.name).toBe('Hero');
    await doc.destroy();
    result.dispose();
  });

  it('a retry after the file was changed adds the design alongside, removing nothing', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    let opens = 0;
    const documents = {
      ...fakeDocuments,
      open: (ref: { workspaceId: string }, signal: AbortSignal) =>
        ++opens === 1
          ? Promise.reject(new Error('offline'))
          : fakeDocuments.open(ref as never, signal),
    } as typeof fakeDocuments;
    const result = await importCrystalFile(
      fileOf(await seededBundleBytes(), 'Launch.crystal'),
      { ...deps(), documents, generateId: () => 'job-retry' },
    );
    created.add(result.workspaceId);
    await vi.waitFor(() =>
      expect(importJob('job-retry')?.status).toBe('failed'),
    );
    const edited = await WorkspaceDoc.open({ workspaceId: 'job-retry' });
    const scratch = edited.addPage('Scratch');
    await edited.atomic('user edit', () => {
      edited
        .getPages()[0]!
        .sceneGraph.addNode(
          { ...createTestNode('rect'), id: 'mine', name: 'Mine' },
          null,
        );
    });
    const failed = importJob('job-retry');
    if (failed?.status === 'failed') failed.retry();
    await vi.waitFor(() => expect(importJob('job-retry')).toBeUndefined());
    const pages = edited.getPages();
    expect(pages.map((page) => page.id)).toContain(scratch);
    expect(
      pages.some((page) => page.sceneGraph.getNode('mine')?.name === 'Mine'),
    ).toBe(true);
    expect(
      pages.some((page) => page.sceneGraph.getNode('hero')?.name === 'Hero'),
    ).toBe(true);
    await edited.destroy();
    errors.mockRestore();
    result.dispose();
  });

  it('keeps an edit the user made before the job opened the file', async () => {
    let opened!: () => void;
    const documents = {
      ...fakeDocuments,
      open: async (ref: { workspaceId: string }, signal: AbortSignal) => {
        await new Promise<void>((resolve) => {
          opened = resolve;
        });
        return fakeDocuments.open(ref as never, signal);
      },
    } as typeof fakeDocuments;
    const result = await importCrystalFile(
      fileOf(await seededBundleBytes(), 'Launch.crystal'),
      { ...deps(), documents, generateId: () => 'job-early-edit' },
    );
    created.add(result.workspaceId);
    await vi.waitFor(() => expect(opened).toBeTypeOf('function'));
    // The editor opened the file first and took an edit.
    const edited = await WorkspaceDoc.open({ workspaceId: 'job-early-edit' });
    await edited.atomic('user edit', () => {
      edited
        .getPages()[0]!
        .sceneGraph.addNode(
          { ...createTestNode('rect'), id: 'mine', name: 'Mine' },
          null,
        );
    });
    opened();
    await vi.waitFor(() => expect(importJob('job-early-edit')).toBeUndefined());
    const pages = edited.getPages();
    expect(
      pages.some((page) => page.sceneGraph.getNode('mine')?.name === 'Mine'),
    ).toBe(true);
    expect(
      pages.some((page) => page.sceneGraph.getNode('hero')?.name === 'Hero'),
    ).toBe(true);
    await edited.destroy();
    result.dispose();
  });

  it('a retry alongside the user\'s pages drops the file\'s untouched default page', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    let opens = 0;
    const documents = {
      ...fakeDocuments,
      open: (ref: { workspaceId: string }, signal: AbortSignal) =>
        ++opens === 1
          ? Promise.reject(new Error('offline'))
          : fakeDocuments.open(ref as never, signal),
    } as typeof fakeDocuments;
    const result = await importCrystalFile(
      fileOf(await seededBundleBytes(), 'Launch.crystal'),
      { ...deps(), documents, generateId: () => 'job-default-page' },
    );
    created.add(result.workspaceId);
    await vi.waitFor(() =>
      expect(importJob('job-default-page')?.status).toBe('failed'),
    );
    const edited = await WorkspaceDoc.open({ workspaceId: 'job-default-page' });
    const [defaultPage] = edited.getPages().map((page) => page.id);
    const scratch = edited.addPage('Scratch');
    const failed = importJob('job-default-page');
    if (failed?.status === 'failed') failed.retry();
    await vi.waitFor(() =>
      expect(importJob('job-default-page')).toBeUndefined(),
    );
    const pages = edited.getPages();
    expect(pages.map((page) => page.id)).toContain(scratch);
    expect(pages.map((page) => page.id)).not.toContain(defaultPage);
    expect(
      pages.some((page) => page.sceneGraph.getNode('hero')?.name === 'Hero'),
    ).toBe(true);
    await edited.destroy();
    errors.mockRestore();
    result.dispose();
  });

  it('refuses a file over the container limit before any file exists', async () => {
    const fake = createFakeWorkspaceCatalog();
    const file = fileOf(await seededBundleBytes(), 'huge.crystal');
    Object.defineProperty(file, 'size', { value: MAX_CONTAINER_BYTES + 1 });
    await expect(importCrystalFile(file, deps(fake))).rejects.toMatchObject({
      code: 'too-large',
    });
    expect(fake.catalog.createWorkspace).not.toHaveBeenCalled();
  });

  it('reports a container entry over the size limit as too large', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    tracked.length = 0;
    const bytes = claimZipEntrySize(
      await seededBundleBytes(),
      'design.crystal',
      MAX_ENTRY_BYTES + 1,
    );
    const result = await importCrystalFile(fileOf(bytes, 'big.crystal'), {
      ...deps(),
      generateId: () => 'job-big',
    });
    created.add(result.workspaceId);
    await vi.waitFor(() => expect(importJob('job-big')?.status).toBe('failed'));
    expect(tracked).toContainEqual({
      type: 'import.failed',
      source: 'crystal',
      code: 'too-large',
    });
    result.dispose();
    errors.mockRestore();
  });

  it('keeps the file with a retry when the container cannot be read', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const result = await importCrystalFile(
      fileOf(new Uint8Array([1, 2, 3]), 'x.crystal'),
      { ...deps(), generateId: () => 'job-2' },
    );
    created.add(result.workspaceId);
    await vi.waitFor(() => expect(importJob('job-2')?.status).toBe('failed'));
    result.dispose();
    errors.mockRestore();
  });
});
