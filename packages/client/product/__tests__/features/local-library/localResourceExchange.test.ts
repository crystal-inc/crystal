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
import { unpack } from '@repo/crystal-format';
import { getAllRegistered, createFontLoader } from '@repo/renderer';
import { loadDocumentFonts } from '@/features/editor/core/fonts/bootstrapWebFonts';
import * as resourceOwners from '@/features/local-library/localResourceOwner';
import {
  exportCrystalDocument,
  exportCrystalWorkspace,
} from '@/features/crystal-file/exportCrystal';
import { registerImportedWorkspace } from '@/features/workspace-catalog/application/registerImportedWorkspace';
import { createWorkspaceDocumentService } from '@/features/workspace-runtime/workspaceDocumentService';
import { saveFile } from '@/platform/saveFile';
import { localLibraryFixture } from '../workspace-runtime/_library';
import { importCrystalFile } from '@/features/crystal-file/importCrystalFile';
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

it.each(['editor', 'dashboard'] as const)(
  'exports a native text document with prepared fonts through the %s action',
  async (action) => {
    fontPorts();
    const lib = localLibraryFixture();
    const documents = createWorkspaceDocumentService({
      localLibrary: lib.host,
    });
    const opened = await documents.open(lib.ref, new AbortController().signal);
    try {
      await addText(opened.doc);
      expect(opened.doc.getFonts()).toHaveLength(1);
      const exporting =
        action === 'editor'
          ? exportCrystalDocument(opened.doc, 'Text')
          : exportCrystalWorkspace(lib.ref, 'Text', documents);
      await expect(exporting).resolves.toBe('saved');
      const bytes = vi.mocked(saveFile).mock.calls.at(-1)?.[0];
      expect(bytes).toBeInstanceOf(Uint8Array);
      if (!(bytes instanceof Uint8Array)) throw Error('No archive saved');
      const parsed = unpack(bytes);
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) throw Error(parsed.error);
      expect(parsed.bundle.fonts[0]?.bytes).toEqual(
        new Uint8Array([0, 255, 1]),
      );
    } finally {
      await opened.close();
      await documents.flush();
    }
  },
);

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

it('does not publish an import when its font acquisition fails and can retry the same import', async () => {
  const fonts = fontPorts();
  fonts.ports.load.mockRejectedValue(Error('Font source unavailable'));
  const lib = localLibraryFixture(crypto.randomUUID(), false);
  const catalog = await createLocalWorkspaceCatalog({
    storage: lib.storage,
    values: lib.values,
    seedWorkspace: false,
  });
  const identity = await catalog.getLocalIdentity();
  const options = {
    catalog,
    workspaceName: 'Imported',
    workspaceId: 'same-id',
    location: { kind: 'draft' as const, userId: identity.userId },
    populate: (doc: WorkspaceDoc) => addText(doc),
  };
  let imported:
    | Awaited<ReturnType<typeof registerImportedWorkspace>>
    | undefined;
  try {
    const attempt = registerImportedWorkspace(options).then((result) => {
      imported = result;
      return result;
    });
    await expect(attempt).rejects.toThrow('Font source unavailable');
    expect(
      await catalog.listWorkspaces({ kind: 'drafts', userId: identity.userId }),
    ).toEqual([]);
    fonts.goOnline();
    imported = await registerImportedWorkspace(options);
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
  const imported = await importCrystalFile(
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
