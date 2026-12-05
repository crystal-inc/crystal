import { restoreWorkspaceCanvasContent } from '@/features/editor/core/workspace/workspaceCanvasContent';
import { createLocalWorkspaceCatalog } from '@repo/workspace';
import { materializeWorkspace } from '@/features/workspace-catalog/application/materializeWorkspace';
import { afterEach, expect, it, vi } from 'vitest';
import {
  WorkspaceDoc,
  installWorkspaceImageStoreProvider,
  type WorkspaceRef,
} from '@repo/workspace';
import { unpack } from '@repo/crystal-format';
import { computeImageHash, sha256 } from '@repo/shared';
import type { LocalLibraryHost } from '@/platform';
import { exportCrystalWorkspace } from '@/features/crystal-file/exportCrystal';
import { createWorkspacePreviewSource } from '@/features/workspace-preview/generation/workspacePreviewSource';
import { createWorkspaceDocumentService } from '@/features/workspace-runtime/workspaceDocumentService';
import {
  persistWorkspaceRef,
  restoreWorkspaceRef,
  storedWorkspaceRefKey,
} from '@/features/workspace-runtime/storedWorkspaceRef';
import { signedInProductAuth } from '../auth/_testProductRuntime';
import { save as hostSave } from '../../_setup/clientHost';
import { localLibraryFixture } from './_library';
import { createNode } from '@repo/engine/nodes';
import { deepCloneSubtree } from '@repo/engine/scene';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';
import { mainCanvasViewState } from '@/features/editor/core/engine/canvasStateBinding';
import { createWorkspaceClipboardTransfer } from '@/features/editor/core/clipboard/createWorkspaceClipboardTransfer';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { bindWorkspaceDocumentRef } from '@/features/workspace-runtime/workspaceDocumentReferences';
afterEach(() => {
  installWorkspaceImageStoreProvider(null);
  hostSave.mockClear();
  vi.restoreAllMocks();
});

it('reacquires the captured origin after closing a source instead of reusing its retired image store', async () => {
  const bytes = new Uint8Array([13, 22, 31]);
  const key = computeImageHash(bytes);
  const retired = vi.fn(async () => bytes);
  const reader = vi.fn(async () => bytes);
  const source = await WorkspaceDoc.createEphemeral({
    workspaceId: 'closed-source',
    imageStore: { peek: () => null, put: () => {}, load: retired },
  });
  const target = await WorkspaceDoc.createEphemeral({
    workspaceId: 'paste-target',
    imageStore: null,
  });
  bindWorkspaceDocumentRef(
    source,
    {
      workspaceId: source.id,
      origin: {
        kind: 'hosted',
        endpoint: 'https://captured.example/',
        accountId: 'account-a',
        sessionId: 'session-a',
      },
    },
    reader,
  );
  const stateFor = (doc: WorkspaceDoc) =>
    createStateProvider({
      document: doc,
      state: mainCanvasViewState,
      signal: new AbortController().signal,
      isCurrent: () => true,
      getPage: () => doc.getPages()[0]!,
      getGraph: () => doc.getPages()[0]!.sceneGraph,
    });
  const node = createNode('image', { image: { src: key, fit: 'cover' } });
  source.addImage(key, bytes);
  source.getPages()[0]!.sceneGraph.addNode(node);
  const nodes = deepCloneSubtree(
    source.getPages()[0]!.sceneGraph,
    node.id,
    'independent',
  );
  const copied = createWorkspaceClipboardTransfer(() => source).capture(
    stateFor(source),
    [
      {
        kind: 'subtree',
        destinationParentId: null,
        rootId: nodes[0]!.id,
        nodes,
      },
    ],
    new Map([[nodes[0]!.id, node.id]]),
  );
  await source.destroy();
  try {
    await createWorkspaceClipboardTransfer(() => target).preparePaste(
      stateFor(target),
      copied,
    );
    expect(reader).toHaveBeenCalledWith(key);
    expect(retired).not.toHaveBeenCalled();
  } finally {
    await source.destroy();
    await target.destroy();
  }
});

it('pastes a cold native image after its source closes without consulting a hosted image provider', async () => {
  const { documents, refs } = await fixture();
  const bytes = new Uint8Array([17, 0, 255]);
  const key = computeImageHash(bytes);
  const node = createNode('image', { image: { src: key, fit: 'cover' } });
  let source = await documents.open(refs[0]!, new AbortController().signal);
  await source.doc.atomic('Image', () => {
    source.doc.addImage(key, bytes);
    source.doc.getPages()[0]!.sceneGraph.addNode(node);
  });
  await source.close();
  source = await documents.open(refs[0]!, new AbortController().signal);
  const target = await documents.open(refs[1]!, new AbortController().signal);
  const stateFor = (doc: WorkspaceDoc) =>
    createStateProvider({
      document: doc,
      state: mainCanvasViewState,
      signal: new AbortController().signal,
      isCurrent: () => true,
      getPage: () => doc.getPages()[0]!,
      getGraph: () => doc.getPages()[0]!.sceneGraph,
    });
  const cloud = vi.fn(async () => new Uint8Array([99]));
  installWorkspaceImageStoreProvider(() => ({
    peek: () => null,
    put: () => {},
    load: cloud,
  }));
  try {
    expect(source.doc.getImage(key)).toBeNull();
    const nodes = deepCloneSubtree(
      source.doc.getPages()[0]!.sceneGraph,
      node.id,
      'independent',
    );
    const copied = createWorkspaceClipboardTransfer(() => source.doc).capture(
      stateFor(source.doc),
      [
        {
          kind: 'subtree',
          destinationParentId: null,
          rootId: nodes[0]!.id,
          nodes,
        },
      ],
      new Map([[nodes[0]!.id, node.id]]),
    );
    await source.close();
    const prepared = await createWorkspaceClipboardTransfer(
      () => target.doc,
    ).preparePaste(stateFor(target.doc), copied);
    await target.doc.atomic('Paste', () => {
      prepared.stageResources();
      for (const item of prepared.items)
        if (item.kind === 'subtree')
          for (const child of item.nodes)
            target.doc.getPages()[0]!.sceneGraph.addNode(child);
    });
    expect(target.doc.getImage(key)).toEqual(bytes);
    expect(cloud).not.toHaveBeenCalled();
  } finally {
    await source.close();
    await target.close();
    await documents.flush();
  }
});
async function fixture() {
  const a = localLibraryFixture('library-a'),
    b = localLibraryFixture('library-b');
  const native: LocalLibraryHost = {
    verifyAccount: async () => {},
    open: async (accountId, libraryId) => {
      if (libraryId === 'library-a') return a.host.open(accountId, libraryId);
      if (libraryId === 'library-b') return b.host.open(accountId, libraryId);
      throw new Error('Foreign library');
    },
  };
  const cloud: WorkspaceRef = {
    workspaceId: 'same-id',
    origin: {
      kind: 'hosted',
      endpoint: 'https://api.example.test/',
      accountId: 'test-user',
      sessionId: 'test-session',
    },
  };
  const documents = createWorkspaceDocumentService({
    localLibrary: native,
    session: signedInProductAuth().session,
    apiUrl: 'https://api.example.test/',
    captureHosted: () => ({
      endpoint: 'wss://api.example.test/realtime/workspace',
      assertCanExport: async () => {},
      cacheKey: crypto.randomUUID(),
      webSocketProtocols: ['test-protocol'],
      readAccess: async () => ({
        authorizationVersion: 'proof',
        capabilities: { canView: true, canEdit: true },
      }),
      openDocument: async () => {
        const doc = await WorkspaceDoc.createEphemeral({
          workspaceId: 'same-id',
        });
        doc.renamePage(doc.getPages()[0]!.id, 'Cloud');
        return doc;
      },
      createClient: () => ({
        start: async () => {},
        dispose: async () => {},
        retryConnection: async () => {},
      }),
    }),
  });
  for (const [ref, name] of [
    [a.ref, 'Library A'],
    [b.ref, 'Library B'],
  ] as const) {
    const opened = await documents.open(ref, new AbortController().signal);
    opened.doc.renamePage(opened.doc.getPages()[0]!.id, name);
    await opened.close();
  }
  return { documents, refs: [a.ref, b.ref, cloud] };
}
it('same_id_exports_each_origin with a durable barrier before capture', async () => {
  const { documents, refs } = await fixture();
  const texts: string[] = [];
  hostSave.mockImplementation(async (bytes) => {
    if (!(bytes instanceof Uint8Array))
      throw new Error('Expected binary export');
    const bundle = unpack(bytes);
    if (!bundle.ok) throw new Error('Invalid export');
    texts.push(bundle.bundle.text);
    return 'saved';
  });
  for (const ref of refs)
    expect(await exportCrystalWorkspace(ref, 'Design', documents)).toBe(
      'saved',
    );
  const exportedDigests = new Set(
    texts.map((text) => sha256(new TextEncoder().encode(text))),
  );
  expect(exportedDigests.size).toBe(3);
  expect(texts[0]).toContain('Library A');
  expect(texts[1]).toContain('Library B');
  expect(texts[2]).toContain('Cloud');
});
it.each([
  [0, 1],
  [1, 0],
])(
  'same_id_clipboard_refuses_conflicting_foreign_images from library %i into %i',
  async (sourceIndex, targetIndex) => {
    const { documents, refs } = await fixture();
    const source = await documents.open(
      refs[sourceIndex]!,
      new AbortController().signal,
    );
    const target = await documents.open(
      refs[targetIndex]!,
      new AbortController().signal,
    );
    const sourceBytes = new Uint8Array([1, 2, 3, 4]);
    const targetBytes = new Uint8Array([9, 8, 7, 6]);
    const node = createNode('image', {
      image: { src: 'contested-resource', fit: 'fill' },
      transform: { x: 0, y: 0, width: 40, height: 40, rotation: 0 },
    });
    const stateFor = (doc: WorkspaceDoc) =>
      createStateProvider({
        document: doc,
        state: mainCanvasViewState,
        signal: new AbortController().signal,
        isCurrent: () => true,
        getPage: () => doc.getPages()[0]!,
        getGraph: () => doc.getPages()[0]!.sceneGraph,
      });
    try {
      await runWorkspaceAction(source.doc, 'Source image', () => {
        source.doc.addImage('contested-resource', sourceBytes);
        source.doc.getPages()[0]!.sceneGraph.addNode(node);
      });
      await runWorkspaceAction(target.doc, 'Target image', () => {
        target.doc.addImage('contested-resource', targetBytes);
      });
      const nodes = deepCloneSubtree(
        source.doc.getPages()[0]!.sceneGraph,
        node.id,
        'independent',
      );
      const copied = createWorkspaceClipboardTransfer(() => source.doc).capture(
        stateFor(source.doc),
        [
          {
            kind: 'subtree',
            destinationParentId: null,
            rootId: nodes[0]!.id,
            nodes,
          },
        ],
        new Map([[nodes[0]!.id, node.id]]),
      );
      const targetState = stateFor(target.doc);
      await expect(
        createWorkspaceClipboardTransfer(() => target.doc).preparePaste(
          targetState,
          copied,
        ),
      ).rejects.toThrow("Conflicting image resource 'contested-resource'");
      expect(target.doc.getPages()[0]!.sceneGraph.getAllNodes().size).toBe(0);
      expect(source.doc.getImage('contested-resource')).toEqual(sourceBytes);
      expect(target.doc.getImage('contested-resource')).toEqual(targetBytes);
    } finally {
      await source.close();
      await target.close();
    }
  },
);
it('preview acquisition retains its origin and releases the acquired service lease', async () => {
  const { documents, refs } = await fixture();
  const source = createWorkspacePreviewSource(documents);
  for (const [index, ref] of refs.entries()) {
    const opened = await source.open(ref);
    expect(opened.ref).toEqual(ref);
    expect(opened.doc.getUserPages()[0]?.name).toBe(
      ['Library A', 'Library B', 'Cloud'][index],
    );
    await opened.close();
  }
});
it('restored tabs keep logical origins and recapture a new session only for the same account and endpoint', () => {
  const cloud: WorkspaceRef = {
    workspaceId: 'same-id',
    origin: {
      kind: 'hosted',
      endpoint: 'https://api.example.test/',
      accountId: 'test-user',
      sessionId: 'old-session',
      linkId: 'presented-link',
    },
  };
  const saved = persistWorkspaceRef(cloud);
  expect(JSON.stringify(saved)).not.toContain('old-session');
  const restored = restoreWorkspaceRef(saved, {
    accountId: 'test-user',
    sessionId: 'new-session',
    endpoint: 'https://api.example.test/',
  });
  expect(restored.origin).toEqual({
    ...cloud.origin,
    sessionId: 'new-session',
  });
  expect(() =>
    restoreWorkspaceRef(saved, {
      accountId: 'other-user',
      sessionId: 'new-session',
      endpoint: 'https://api.example.test/',
    }),
  ).toThrow();
  expect(() =>
    restoreWorkspaceRef(saved, {
      accountId: 'test-user',
      sessionId: 'new-session',
      endpoint: 'https://other.example/',
    }),
  ).toThrow();
  const a = {
    workspaceId: 'same-id',
    origin: {
      kind: 'local' as const,
      libraryId: 'library-a',
      accountId: 'test-user',
    },
  };
  const b = {
    workspaceId: 'same-id',
    origin: {
      kind: 'local' as const,
      libraryId: 'library-b',
      accountId: 'test-user',
    },
  };
  expect(
    new Set(
      [a, b, cloud].map((ref) =>
        storedWorkspaceRefKey(persistWorkspaceRef(ref)),
      ),
    ).size,
  ).toBe(3);
});
it('materialization uses the catalog library namespace and resumes the same published import once', async () => {
  const lib = localLibraryFixture('native-import');
  const catalog = await createLocalWorkspaceCatalog({
    storage: lib.storage,
    values: lib.values,
  });
  const identity = await catalog.getLocalIdentity();
  const populate = vi.fn(async (doc: WorkspaceDoc) => {
    doc.renamePage(doc.getPages()[0]!.id, 'Imported once');
  });
  const options = {
    catalog,
    workspaceName: 'Native import',
    workspaceId: 'new-import',
    attemptId: 'same-attempt',
    location: { kind: 'draft' as const, userId: identity.userId },
    populate,
  };
  const first = await materializeWorkspace(options);
  await first.handoff.dispose();
  const retry = await materializeWorkspace(options);
  await retry.handoff.dispose();
  expect(populate).toHaveBeenCalledOnce();
  expect(
    await catalog.listWorkspaces({ kind: 'drafts', userId: identity.userId }),
  ).toHaveLength(1);
  const doc = await WorkspaceDoc.open({
    workspaceId: 'new-import',
    storage: lib.storage.forDocument('new-import'),
  });
  expect(doc.getPages()[0]?.name).toBe('Imported once');
  await doc.destroy();
  await catalog.destroy();
});
it('restored split tabs keep three distinct origins without storing live server authority', async () => {
  const { documents, refs } = await fixture();
  const seen: WorkspaceRef[] = [];
  const keys = new Set<string>();
  for (const ref of refs) {
    const content = restoreWorkspaceCanvasContent(
      {
        descriptor: {
          viewId: crypto.randomUUID(),
          paneId: 'side',
          resource: {
            kind: 'canvas',
            key: 'old-key',
            workspaceId: ref.workspaceId,
            reference: persistWorkspaceRef(ref),
          },
        },
        viewState: null,
      },
      (request) => {
        if (!request.reference) throw new Error('Origin was lost');
        seen.push(request.reference);
        keys.add(request.descriptor.resource.key);
        return null;
      },
      (stored) => documents.restore(stored),
    );
    expect(content).not.toBeNull();
    content?.close();
  }
  expect(seen).toEqual(refs);
  expect(keys.size).toBe(3);
});

it('retains an unavailable restored tab without acquiring another origin', () => {
  const stored = persistWorkspaceRef({
    workspaceId: 'same-id',
    origin: { kind: 'local', libraryId: 'library-a', accountId: 'account-a' },
  });
  const resolve = vi.fn(() => {
    throw new Error('Offline');
  });
  const render = vi.fn(() => null);
  const content = restoreWorkspaceCanvasContent(
    {
      descriptor: {
        viewId: 'offline-tab',
        paneId: 'side',
        resource: {
          kind: 'canvas',
          key: 'same-id',
          workspaceId: 'same-id',
          reference: stored,
        },
      },
      title: 'Offline file',
      viewState: null,
    },
    render,
    resolve,
  );
  expect(content?.adapter.descriptor.resource).toMatchObject({
    reference: stored,
  });
  expect(render).not.toHaveBeenCalled();
});
