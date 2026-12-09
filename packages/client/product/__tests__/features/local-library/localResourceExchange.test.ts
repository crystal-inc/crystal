import { redPixelPng } from '@repo/engine/testing';
import { afterEach, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  WorkspaceDoc,
  createLocalWorkspaceCatalog,
  type WorkspaceFontResource,
} from '@repo/workspace';
import {
  createNode,
  DEFAULT_TEXT_CREATION_PROPERTIES,
} from '@repo/engine/nodes';
import { pack, unpack } from '@repo/crystal-format';
import { computeImageHash } from '@repo/shared';
import { getAllRegistered, createFontLoader } from '@repo/renderer';
import { loadDocumentFonts } from '@/features/editor/core/fonts/bootstrapWebFonts';
import * as resourceOwners from '@/features/local-library/localResourceOwner';
import {
  exportCrystalDocument,
  exportCrystalWorkspace,
} from '@/features/crystal-file/exportCrystal';
import { registerImportedWorkspace } from '@/features/workspace-catalog/application/registerImportedWorkspace';
import { createWorkspaceDocumentService } from '@/features/workspace-runtime/workspaceDocumentService';
import { duplicateNodes } from '@/features/editor/core/operations/duplicateNodes';
import { createLocalDocumentRecovery } from '@/features/local-library/localDocumentRecovery';
import {
  importLocalRecovery,
  inspectLocalRecovery,
} from '@/features/local-library/importLocalRecovery';
import { saveFile } from '@/platform/saveFile';
import { localLibraryFixture } from '../workspace-runtime/_library';
import { createWorkspaceFromCrystalFile } from '@/features/crystal-file/importCrystalFile';
import { registerDocumentFonts } from '@/features/editor/core/fonts/findDocumentFont';
import { collectPreviewResources } from '@/features/workspace-preview/generation/collectPreviewResources';

vi.mock('@/platform/saveFile', () => ({
  saveFile: vi.fn(async () => 'saved'),
}));
const createOwner = resourceOwners.createLocalResourceOwner;
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('reopens a native .crystal import with both a stored photo and missing image references', async () => {
  const bytes = redPixelPng();
  const stored = computeImageHash(bytes);
  const missing = computeImageHash(new Uint8Array([1]));
  const url = 'https://example.org/missing.png';
  const archive = pack({
    text: `<Crystal><Page id="p">
      <Image id="photo" src="${stored}"/><Image id="placeholder" src="${missing}"/>
      <Image id="linked" src="${url}"/>
      <Rect id="paint" fill={[{"paint":{"type":"image","imageHash":"absent-paint","scaleMode":"fill"},"opacity":1,"visible":true}]}/>
    </Page></Crystal>`,
    images: new Map([[stored, bytes]]),
    fonts: [],
  });
  const lib = localLibraryFixture(crypto.randomUUID(), false);
  const catalog = await createLocalWorkspaceCatalog({
    storage: lib.storage,
    values: lib.values,
    seedWorkspace: false,
  });
  const documents = createWorkspaceDocumentService({ localLibrary: lib.host });
  try {
    const { userId } = await catalog.getLocalIdentity();
    const imported = await createWorkspaceFromCrystalFile(
      new File([archive.slice()], 'Photos.crystal'),
      {
        catalog,
        location: { kind: 'draft', userId },
        generateId: () => 'same-id',
      },
    );
    await imported.dispose();
    const reopened = await documents.open(
      lib.ref,
      new AbortController().signal,
    );
    try {
      const graph = reopened.doc.getPage('p')!.sceneGraph;
      expect(graph.getNode('placeholder')?.components.image?.src).toBe(missing);
      expect(graph.getNode('linked')?.components.image?.src).toBe(url);
      expect(await reopened.doc.loadImage(missing)).toBeNull();
      expect(await reopened.doc.loadImage(stored)).toEqual(bytes);
      const page = reopened.doc.getPage('p')!;
      const copies = await duplicateNodes(
        { nodeIds: ['photo', 'placeholder', 'linked', 'paint'] },
        { doc: reopened.doc, page, graph },
        () => {},
      );
      expect(copies).toMatchObject({ ok: true });
      const target = await lib.host.open(lib.ref.origin.accountId);
      try {
        const { bytes: backup } = await createLocalDocumentRecovery(
          reopened.doc,
          lib.ref,
        );
        const recovery = { bytes: backup, target, catalog };
        const inspection = await inspectLocalRecovery(recovery);
        expect([...inspection.missingOverrideImages].sort()).toEqual(
          ['absent-paint', missing].sort(),
        );
        const [copyRef] = await importLocalRecovery(recovery);
        const copy = await documents.open(
          copyRef!,
          new AbortController().signal,
        );
        try {
          expect(await copy.doc.loadImage(stored)).toEqual(bytes);
          for (const id of ['placeholder', 'linked', 'paint'])
            expect(
              copy.doc.getPage('p')!.sceneGraph.getNode(id)?.components,
            ).toEqual(graph.getNode(id)?.components);
          await expect(
            copy.doc.atomic('Use external link as a new image paint', () => {
              copy.doc.getPage('p')!.sceneGraph.addNode(
                createNode('rect', {
                  fills: {
                    fills: [
                      {
                        opacity: 1,
                        visible: true,
                        paint: {
                          type: 'image',
                          imageHash: url,
                          scaleMode: 'fill',
                        },
                      },
                    ],
                  },
                }),
              );
            }),
          ).rejects.toThrow(/required image/i);
        } finally {
          await copy.close();
        }
      } finally {
        await target.close();
      }
      await reopened.doc.atomic('Move placeholder', () => {
        graph.updateComponent('placeholder', 'transform', { x: 43 });
      });
      expect(graph.getNode('placeholder')?.components.transform.x).toBe(43);
      await reopened.doc.atomic('Fit placeholder', () => {
        graph.updateComponent('placeholder', 'image', { fit: 'cover' });
      });
      expect(graph.getNode('placeholder')?.components.image?.fit).toBe('cover');
      await reopened.doc.atomic('Change paint opacity', () => {
        const fills = graph.getNode('paint')!.components.fills!.fills;
        graph.replaceCollectionItems(
          'paint',
          'fills',
          fills.map((item) => ({ ...item, opacity: 0.5 })),
        );
      });
      expect(graph.getNode('paint')?.components.fills?.fills[0]?.opacity).toBe(
        0.5,
      );
      await expect(
        reopened.doc.atomic('Replace with unknown image', () => {
          graph.updateComponent('placeholder', 'image', { src: 'new-missing' });
        }),
      ).rejects.toThrow(/required image/i);
      await expect(exportCrystalDocument(reopened.doc, 'Photos')).resolves.toBe(
        'saved',
      );
      const saved = vi.mocked(saveFile).mock.calls.at(-1)?.[0];
      if (!(saved instanceof Uint8Array)) throw Error('No archive saved');
      const result = unpack(saved);
      if (!result.ok) throw Error(result.error);
      expect(result.bundle.images).toEqual(new Map([[stored, bytes]]));
      for (const key of [missing, 'absent-paint', url])
        expect(result.bundle.text).toContain(key);
    } finally {
      await reopened.close();
    }
  } finally {
    await documents.flush();
    await catalog.destroy();
  }
});

function fontPorts() {
  const source = {
    family: 'Imported Face',
    weight: 400,
    italic: false,
    hash: 'downloaded-font',
    subsetTag: 'latin',
    unicodeRanges: [[0, 127]] as const,
    bytes: new Uint8Array([0, 255, 1]),
  };
  let current: resourceOwners.LocalFontSource[] = [];
  const ports = {
    current: () => current,
    load: vi.fn(async (): Promise<'loaded' | 'unknown-family'> => {
      current = [source];
      return 'loaded';
    }),
    restore: vi.fn(async (font: WorkspaceFontResource) => {
      current.push({ ...font, hash: font.id });
    }),
  };
  vi.spyOn(resourceOwners, 'createLocalResourceOwner').mockImplementation(
    (doc, _fonts, options) => createOwner(doc, ports, options),
  );
  return {
    ports,
    goOnline() {
      ports.load.mockImplementation(async () => {
        current = [source];
        return 'loaded';
      });
    },
    goOffline() {
      current = [];
      ports.load.mockRejectedValue(Error('Network unavailable'));
      ports.load.mockClear();
      ports.restore.mockClear();
    },
  };
}
function addText(
  doc: WorkspaceDoc,
  family = 'Imported Face',
  text = 'Saved text',
) {
  return doc.atomic('Imported text', () => {
    doc.getPages()[0]!.sceneGraph.addNode(
      createNode(
        'text',
        {},
        {
          creationProperties: {
            ...DEFAULT_TEXT_CREATION_PROPERTIES,
            fontFamily: family,
          },
          content: { textContent: text },
        },
      ),
    );
  });
}

it('exports prepared native fonts through the dashboard and editor actions from one open workspace', async () => {
  fontPorts();
  const lib = localLibraryFixture();
  const documents = createWorkspaceDocumentService({ localLibrary: lib.host });
  const opened = await documents.open(lib.ref, new AbortController().signal);
  try {
    await addText(opened.doc);
    expect(opened.doc.getFonts()).toHaveLength(1);

    const save = vi.mocked(saveFile);
    let saveCount = save.mock.calls.length;
    for (const [action, exportFile] of [
      // Give the dashboard a freshly prepared workspace while the editor holds its borrow.
      ['dashboard', () => exportCrystalWorkspace(lib.ref, 'Text', documents)],
      ['editor', () => exportCrystalDocument(opened.doc, 'Text')],
    ] as const) {
      await expect(exportFile(), action).resolves.toBe('saved');
      saveCount += 1;
      expect(save, action).toHaveBeenCalledTimes(saveCount);
      const bytes = save.mock.calls[saveCount - 1]?.[0];
      expect(bytes, action).toBeInstanceOf(Uint8Array);
      if (!(bytes instanceof Uint8Array)) throw Error('No archive saved');
      const parsed = unpack(bytes);
      expect(parsed.ok, action).toBe(true);
      if (!parsed.ok) throw Error(parsed.error);
      expect(parsed.bundle.fonts[0]?.bytes, action).toEqual(
        new Uint8Array([0, 255, 1]),
      );
    }
  } finally {
    await opened.close();
    await documents.flush();
  }
});

it('publishes a native import with required font bytes before any editor or preview opens, then reopens offline', async () => {
  const fonts = fontPorts();
  const lib = localLibraryFixture(crypto.randomUUID(), false);
  const catalog = await createLocalWorkspaceCatalog({
    storage: lib.storage,
    values: lib.values,
    seedWorkspace: false,
  });
  const identity = await catalog.getLocalIdentity();
  let populated: WorkspaceDoc | undefined;
  const imported = await registerImportedWorkspace({
    catalog,
    workspaceName: 'Imported',
    workspaceId: 'same-id',
    location: { kind: 'draft', userId: identity.userId },
    populate: async (doc) => {
      populated = doc;
      await addText(doc);
    },
  });
  try {
    expect(populated?.getFonts()).toHaveLength(1);
    expect(fonts.ports.load).toHaveBeenCalledOnce();
    await imported.dispose();
    fonts.goOffline();
    const documents = createWorkspaceDocumentService({
      localLibrary: lib.host,
    });
    const reopened = await documents.open(
      lib.ref,
      new AbortController().signal,
    );
    expect(reopened.doc.getFonts()[0]?.bytes).toEqual(
      new Uint8Array([0, 255, 1]),
    );
    expect(fonts.ports.load).not.toHaveBeenCalled();
    expect(fonts.ports.restore).not.toHaveBeenCalled();
    // Opening alone stays lazy; the next accepted edit restores its saved face.
    await addText(reopened.doc);
    expect(fonts.ports.restore).toHaveBeenCalled();
    await reopened.close();
    await documents.flush();
  } finally {
    await imported.dispose();
    await catalog.destroy();
  }
});

it('publishes an import whose font cannot be fetched, keeping the text and its family', async () => {
  const fonts = fontPorts();
  fonts.ports.load.mockRejectedValue(Error('Font source unavailable'));
  const lib = localLibraryFixture(crypto.randomUUID(), false);
  const catalog = await createLocalWorkspaceCatalog({
    storage: lib.storage,
    values: lib.values,
    seedWorkspace: false,
  });
  const identity = await catalog.getLocalIdentity();
  let imported:
    | Awaited<ReturnType<typeof registerImportedWorkspace>>
    | undefined;
  try {
    imported = await registerImportedWorkspace({
      catalog,
      workspaceName: 'Imported',
      workspaceId: 'same-id',
      location: { kind: 'draft' as const, userId: identity.userId },
      populate: (doc: WorkspaceDoc) => addText(doc),
    });
    expect(fonts.ports.load).toHaveBeenCalled();
    expect(
      await catalog.listWorkspaces({ kind: 'drafts', userId: identity.userId }),
    ).toMatchObject([{ id: 'same-id' }]);
  } finally {
    await imported?.dispose();
    await catalog.destroy();
  }
});

it('roundtrips multiple real typefaces and restores cold offline glyphs, variation axes and preview subsets', async () => {
  const family = `Exchange Face ${crypto.randomUUID()}`;
  const fallbackFamily = `${family} Fallback`;
  const inter = new Uint8Array(
    readFileSync(
      new URL('../../../src/assets/fonts/InterVariable.ttf', import.meta.url),
    ),
  );
  const arabic = new Uint8Array(
    readFileSync(
      new URL(
        '../../../src/assets/fonts/NotoSansArabic-Regular.ttf',
        import.meta.url,
      ),
    ),
  );
  const fonts: WorkspaceFontResource[] = [
    {
      id: 'latin',
      family,
      weight: 400,
      italic: false,
      bytes: inter,
      subsetTag: 'latin',
      unicodeRanges: [[0, 127]],
      axes: { wght: 400, opsz: 24 },
      bundled: true,
      isFallback: false,
    },
    {
      id: 'arabic',
      family,
      weight: 400,
      italic: false,
      bytes: arabic,
      subsetTag: 'arabic',
      unicodeRanges: [[0x600, 0x6ff]],
      bundled: false,
      isFallback: false,
    },
    {
      id: 'fallback',
      family: fallbackFamily,
      weight: 400,
      italic: false,
      bytes: arabic,
      subsetTag: 'fallback-arabic',
      unicodeRanges: [[0x600, 0x6ff]],
      isFallback: true,
    },
  ];
  const source = localLibraryFixture();
  const doc = await WorkspaceDoc.open({
    workspaceId: 'same-id',
    storage: source.storage.forDocument('same-id'),
  });
  let archive: Uint8Array;
  try {
    for (const font of fonts) doc.addFont(font);
    await addText(doc, family, 'Aم');
    await exportCrystalDocument(doc, 'Subsets');
    const saved = vi.mocked(saveFile).mock.calls.at(-1)?.[0];
    if (!(saved instanceof Uint8Array)) throw Error('No archive saved');
    archive = saved;
  } finally {
    await doc.destroy();
  }

  let cold = false;
  const captured: resourceOwners.LocalFontSource[] = [];
  const offlineLoad = vi.fn(async () => {
    throw Error('Network forbidden');
  });
  vi.spyOn(resourceOwners, 'createLocalResourceOwner').mockImplementation(
    (document) =>
      createOwner(document, {
        current: () =>
          cold
            ? getAllRegistered()
                .filter(
                  (font) =>
                    font.family === family || font.family === fallbackFamily,
                )
                .map((font) => ({
                  ...font,
                  bytes: new Uint8Array(font.buffer),
                  axes: font.defaultAxes,
                }))
            : captured,
        load: offlineLoad,
        restore: async (font) => {
          if (cold)
            await registerDocumentFonts(
              [font],
              font.family,
              font.weight,
              font.italic,
            );
          else captured.push({ ...font, hash: font.id });
        },
      }),
  );
  const destination = localLibraryFixture(crypto.randomUUID(), false);
  const catalog = await createLocalWorkspaceCatalog({
    storage: destination.storage,
    values: destination.values,
    seedWorkspace: false,
  });
  const identity = await catalog.getLocalIdentity();
  const imported = await createWorkspaceFromCrystalFile(
    new File([archive.slice()], 'Subsets.crystal'),
    {
      catalog,
      location: { kind: 'draft', userId: identity.userId },
      generateId: () => 'same-id',
    },
  );
  await imported.dispose();
  cold = true;
  expect(getAllRegistered().filter((font) => font.family === family)).toEqual(
    [],
  );
  vi.stubGlobal('document', { fonts: { add: vi.fn(), delete: vi.fn() } });
  const descriptors: FontFaceDescriptors[] = [];
  vi.stubGlobal(
    'FontFace',
    class {
      constructor(
        _family: string,
        _source: unknown,
        options: FontFaceDescriptors,
      ) {
        descriptors.push(options);
      }
      async load() {
        return this;
      }
    },
  );
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      throw Error('Network forbidden');
    }),
  );
  const documents = createWorkspaceDocumentService({
    localLibrary: destination.host,
  });
  try {
    const reopened = await documents.open(
      destination.ref,
      new AbortController().signal,
    );
    try {
      expect(reopened.doc.getFonts()).toEqual(fonts);
      const loader = {
        ...createFontLoader({ manifest: { version: '1', entries: [] } }),
        ensureFontLoaded: offlineLoad,
        ensureSubsetForCodepoint: offlineLoad,
      };
      try {
        expect(
          (
            await loadDocumentFonts(
              reopened.doc.getPages()[0]!,
              loader,
              undefined,
              reopened.doc.getFonts(),
            )
          ).failed,
        ).toEqual([]);
        expect(offlineLoad).not.toHaveBeenCalled();
      } finally {
        loader.destroy();
      }
      const restored = getAllRegistered().filter(
        (font) => font.family === family,
      );
      expect(restored).toHaveLength(2);
      expect(restored).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            subsetTag: 'latin',
            unicodeRanges: [[0, 127]],
          }),
          expect.objectContaining({
            subsetTag: 'arabic',
            unicodeRanges: [[0x600, 0x6ff]],
          }),
        ]),
      );
      expect(
        descriptors.map((descriptor) => descriptor.unicodeRange).sort(),
      ).toEqual(['U+0-7f', 'U+600-6ff', 'U+600-6ff'].sort());
      expect(
        restored.find((font) => font.subsetTag === 'latin')?.font.glyph(0x41),
      ).toBeGreaterThan(0);
      expect(
        restored.find((font) => font.subsetTag === 'arabic')?.font.glyph(0x645),
      ).toBeGreaterThan(0);
      expect(
        restored.find((font) => font.subsetTag === 'latin')?.defaultAxes,
      ).toEqual({ wght: 400, opsz: 24 });
      expect(
        getAllRegistered().find((font) => font.family === fallbackFamily)
          ?.isFallback,
      ).toBe(true);
      const preview = await collectPreviewResources(
        reopened.doc,
        reopened.doc.getPages()[0]!,
        {
          ensureResident: offlineLoad,
          findAll: () => [],
        },
      );
      expect(preview.fonts.map((font) => font.subsetTag)).toEqual([
        'latin',
        'arabic',
        'fallback-arabic',
      ]);
      expect(offlineLoad).not.toHaveBeenCalled();
      await reopened.close();
    } finally {
      await documents.flush();
    }
  } finally {
    await imported.dispose();
    await catalog.destroy();
  }
});
