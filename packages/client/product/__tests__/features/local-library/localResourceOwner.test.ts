import { expect, it, vi } from 'vitest';
import { WorkspaceDoc, type WorkspaceFontResource } from '@repo/workspace';
import {
  createNode,
  DEFAULT_TEXT_CREATION_PROPERTIES,
} from '@repo/engine/nodes';
import {
  createLocalResourceOwner,
  type LocalFontSource,
} from '@/features/local-library/localResourceOwner';
import { inspectFontFace } from '@repo/shared';
import { syntheticFontFace } from '@repo/workspace/testing';
import { localLibraryFixture } from '../workspace-runtime/_library';
it('persists exact subsets before acknowledgement and reopens with caches and network unavailable', async () => {
  const lib = localLibraryFixture();
  let registered: LocalFontSource[] = [];
  const load = vi.fn(async () => {
    registered = [
      {
        family: 'Face',
        weight: 400,
        italic: false,
        hash: 'latin-hash',
        subsetTag: 'latin',
        unicodeRanges: [[0, 127]],
        bytes: new Uint8Array([0, 255, 1]),
      },
      {
        family: 'Face',
        weight: 400,
        italic: false,
        hash: 'extended-hash',
        subsetTag: 'latin-ext',
        unicodeRanges: [[128, 600]],
        bytes: new Uint8Array([2, 0, 255]),
      },
    ];
    return 'loaded' as const;
  });
  const restored: WorkspaceFontResource[] = [];
  const ports = {
    current: () => registered,
    load,
    restore: async (resource: WorkspaceFontResource) => {
      restored.push(resource);
      registered.push({
        ...resource,
        hash: resource.id,
        bytes: resource.bytes,
      });
    },
  };
  const doc = await WorkspaceDoc.open({
    workspaceId: 'same-id',
    storage: lib.storage.forDocument('same-id'),
  });
  const owner = createLocalResourceOwner(doc, ports);
  doc.setPersistencePreparation(owner);
  const text = createNode(
    'text',
    {},
    {
      creationProperties: {
        ...DEFAULT_TEXT_CREATION_PROPERTIES,
        fontFamily: 'Face',
      },
      content: { textContent: 'Zażółć' },
    },
  );
  await doc.atomic('Authored text', () =>
    doc.getPages()[0]!.sceneGraph.addNode(text),
  );
  expect(doc.getFonts()).toHaveLength(2);
  expect(doc.getFonts().map((font) => font.bytes)).toEqual([
    new Uint8Array([0, 255, 1]),
    new Uint8Array([2, 0, 255]),
  ]);
  await doc.destroy();
  owner.dispose();
  registered = [];
  load.mockRejectedValue(Error('Network unavailable'));
  restored.length = 0;
  const reopened = await WorkspaceDoc.open({
    workspaceId: 'same-id',
    storage: lib.storage.forDocument('same-id'),
  });
  const reopenedOwner = createLocalResourceOwner(reopened, ports, {
    prepareExisting: true,
  });
  reopened.setPersistencePreparation(reopenedOwner);
  await reopenedOwner.prepare('direct');
  await reopened.flushPersistence();
  expect(load).toHaveBeenCalledOnce();
  expect(restored.map((font) => font.bytes)).toEqual([
    new Uint8Array([0, 255, 1]),
    new Uint8Array([2, 0, 255]),
  ]);
  expect(restored.map((font) => font.subsetTag)).toEqual([
    'latin',
    'latin-ext',
  ]);
  const traversal = vi.spyOn(reopened.getPages()[0]!.sceneGraph, 'getAllNodes');
  const frame = createNode('frame');
  await reopened.atomic('Frame', () =>
    reopened.getPages()[0]!.sceneGraph.addNode(frame),
  );
  expect(traversal).not.toHaveBeenCalled();
  await reopened.destroy();
  reopenedOwner.dispose();
});
it('does no eager graph scan on an ordinary durable reopen and inspects only later changes', async () => {
  const lib = localLibraryFixture();
  const doc = await WorkspaceDoc.open({
    workspaceId: 'same-id',
    storage: lib.storage.forDocument('same-id'),
  });
  doc.getPages()[0]!.sceneGraph.addNode(createNode('text'));
  await doc.destroy();
  const reopened = await WorkspaceDoc.open({
    workspaceId: 'same-id',
    storage: lib.storage.forDocument('same-id'),
  });
  const graph = reopened.getPages()[0]!.sceneGraph;
  const all = vi.spyOn(graph, 'getAllNodes');
  const load = vi.fn(async (): Promise<'loaded'> => {
    throw new Error('Reopen must not scan every text');
  });
  const owner = createLocalResourceOwner(reopened, {
    current: () => [],
    load,
    restore: async () => {},
  });
  try {
    expect(all).not.toHaveBeenCalled();
    await owner.prepare('direct');
    reopened.setPersistencePreparation(owner);
    await reopened.atomic('Unrelated frame', () =>
      graph.addNode(createNode('frame')),
    );
    expect(all).not.toHaveBeenCalled();
    expect(load).not.toHaveBeenCalled();
  } finally {
    owner.dispose();
    reopened.setPersistencePreparation(undefined);
    await reopened.destroy();
  }
});

it('does not publish a font loaded after its native resource owner retires', async () => {
  const lib = localLibraryFixture();
  const doc = await WorkspaceDoc.open({
    workspaceId: 'same-id',
    storage: lib.storage.forDocument('same-id'),
  });
  let release!: () => void;
  let registered: LocalFontSource[] = [];
  const load = vi.fn(async () => {
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    registered = [
      {
        family: 'Late',
        weight: 400,
        italic: false,
        hash: 'late',
        bytes: new Uint8Array([1]),
      },
    ];
    return 'loaded' as const;
  });
  const owner = createLocalResourceOwner(doc, {
    current: () => registered,
    load,
    restore: async () => {},
  });
  doc.setPersistencePreparation(owner);
  const text = createNode(
    'text',
    {},
    {
      creationProperties: {
        ...DEFAULT_TEXT_CREATION_PROPERTIES,
        fontFamily: 'Late',
      },
      content: { textContent: 'Late' },
    },
  );
  const action = doc.atomic('Text', () =>
    doc.getPages()[0]!.sceneGraph.addNode(text),
  );
  await vi.waitFor(() => expect(load).toHaveBeenCalled());
  owner.dispose();
  release();
  await expect(action).rejects.toThrow();
  expect(doc.getFonts()).toEqual([]);
  doc.setPersistencePreparation(undefined);
  await doc.flushPersistence();
  await doc.destroy();
});
it('rejects a missing required image without acknowledging a dependent atomic edit', async () => {
  const lib = localLibraryFixture();
  const doc = await WorkspaceDoc.open({
    workspaceId: 'same-id',
    storage: lib.storage.forDocument('same-id'),
  });
  const owner = createLocalResourceOwner(doc, {
    current: () => [],
    load: async () => 'loaded' as const,
    restore: async () => {},
  });
  doc.setPersistencePreparation(owner);
  const image = createNode('image', {
    image: { src: 'missing-image', fit: 'cover' },
  });
  await expect(
    doc.atomic('Image', () => doc.getPages()[0]!.sceneGraph.addNode(image)),
  ).rejects.toThrow();
  expect(doc.getPages()[0]!.sceneGraph.getNode(image.id)).toBeUndefined();
  await doc.flushPersistence();
  await doc.destroy();
  owner.dispose();
});
it('finishes a font family the catalog does not know as degraded, without blocking the write', async () => {
  const lib = localLibraryFixture();
  const doc = await WorkspaceDoc.open({
    workspaceId: 'same-id',
    storage: lib.storage.forDocument('same-id'),
  });
  const load = vi.fn(async () => 'unknown-family' as const);
  const owner = createLocalResourceOwner(doc, {
    current: () => [],
    load,
    restore: async () => {},
  });
  doc.setPersistencePreparation(owner);
  const phases: string[] = [];
  const stop = doc.subscribePersistence(() =>
    phases.push(doc.getPersistenceSnapshot().phase),
  );
  const text = createNode(
    'text',
    {},
    {
      creationProperties: {
        ...DEFAULT_TEXT_CREATION_PROPERTIES,
        fontFamily: 'Gabarito',
      },
      content: { textContent: 'Uncatalogued' },
    },
  );
  await doc.atomic('Text', () => doc.getPages()[0]!.sceneGraph.addNode(text));
  await owner.prepare('direct');
  expect(owner.pending()).toBe(false);
  expect(load).toHaveBeenCalled();
  expect(doc.getFonts()).toEqual([]);
  await doc.flushPersistence();
  // A later, unrelated edit still journals.
  const frame = createNode('frame');
  await doc.atomic('Frame', () => doc.getPages()[0]!.sceneGraph.addNode(frame));
  await doc.flushPersistence();
  stop();
  expect(phases).not.toContain('blocked');
  expect(doc.getPersistenceSnapshot().phase).not.toBe('blocked');
  doc.setPersistencePreparation(undefined);
  await doc.destroy();
  owner.dispose();
  const reopened = await WorkspaceDoc.open({
    workspaceId: 'same-id',
    storage: lib.storage.forDocument('same-id'),
  });
  const graph = reopened.getPages()[0]!.sceneGraph;
  expect(graph.getNode(text.id)).toBeDefined();
  expect(graph.getNode(frame.id)).toBeDefined();
  await reopened.destroy();
});
it('keeps editing and saving when a catalog font cannot be fetched (offline)', async () => {
  const lib = localLibraryFixture();
  const doc = await WorkspaceDoc.open({
    workspaceId: 'same-id',
    storage: lib.storage.forDocument('same-id'),
  });
  const load = vi.fn(async (): Promise<'loaded'> => {
    throw Error('Network unavailable');
  });
  const owner = createLocalResourceOwner(doc, {
    current: () => [],
    load,
    restore: async () => {},
  });
  doc.setPersistencePreparation(owner);
  const text = createNode(
    'text',
    {},
    {
      creationProperties: {
        ...DEFAULT_TEXT_CREATION_PROPERTIES,
        fontFamily: 'Fraunces',
      },
      content: { textContent: 'Offline' },
    },
  );
  await doc.atomic('Text', () => doc.getPages()[0]!.sceneGraph.addNode(text));
  await owner.prepare('direct');
  await doc.flushPersistence();
  expect(load).toHaveBeenCalled();
  expect(owner.pending()).toBe(false);
  expect(doc.getPersistenceSnapshot().error).toBeFalsy();
  expect(doc.getPersistenceSnapshot().phase).not.toBe('blocked');
  const frame = createNode('frame');
  await doc.atomic('Frame', () => doc.getPages()[0]!.sceneGraph.addNode(frame));
  await doc.flushPersistence();
  doc.setPersistencePreparation(undefined);
  await doc.destroy();
  owner.dispose();
  const reopened = await WorkspaceDoc.open({
    workspaceId: 'same-id',
    storage: lib.storage.forDocument('same-id'),
  });
  const graph = reopened.getPages()[0]!.sceneGraph;
  expect(graph.getNode(text.id)).toBeDefined();
  expect(graph.getNode(frame.id)).toBeDefined();
  await reopened.destroy();
});

// A stored face may draw another weight only when its bytes are variable.
// Earlier builds stamped `axes.wght` on static faces too, so Inter 300 reused
// static Bold, and that Bold was then stored as "Inter 300".
async function openWithStoredInter(stored: readonly WorkspaceFontResource[]) {
  const lib = localLibraryFixture();
  const doc = await WorkspaceDoc.open({
    workspaceId: 'same-id',
    storage: lib.storage.forDocument('same-id'),
  });
  for (const font of stored) doc.addFont(font);
  const registered: LocalFontSource[] = [];
  const restored: { weight: number; bytes: Uint8Array }[] = [];
  // The catalog's static Inter: fetching a weight registers that weight's face.
  const load = vi.fn(async (usage: { weight: number }) => {
    registered.push({
      family: 'Inter',
      weight: usage.weight,
      italic: false,
      hash: `fetched-${usage.weight}`,
      bytes: syntheticFontFace({ weightClass: usage.weight }),
    });
    return 'loaded' as const;
  });
  const owner = createLocalResourceOwner(doc, {
    current: () => registered,
    load,
    restore: async (resource) => {
      restored.push({ weight: resource.weight, bytes: resource.bytes });
      registered.push({ ...resource, hash: resource.id });
    },
  });
  doc.setPersistencePreparation(owner);
  const write = async (weight: number) => {
    const text = createNode(
      'text',
      {},
      {
        creationProperties: {
          ...DEFAULT_TEXT_CREATION_PROPERTIES,
          fontFamily: 'Inter',
          fontWeight: weight,
        },
        content: { textContent: `Weight ${weight}` },
      },
    );
    await doc.atomic('Text', () => doc.getPages()[0]!.sceneGraph.addNode(text));
    await owner.prepare('direct');
  };
  const close = async () => {
    doc.setPersistencePreparation(undefined);
    owner.dispose();
    await doc.destroy();
  };
  return { doc, registered, restored, load, write, close };
}
const weightClassOf = (bytes: Uint8Array) =>
  inspectFontFace(bytes)?.weightClass;
const legacyStatic = (
  id: string,
  weight: number,
  weightClass = weight,
): WorkspaceFontResource => ({
  id,
  family: 'Inter',
  weight,
  italic: false,
  bytes: syntheticFontFace({ weightClass }),
  axes: { wght: weight },
});

it.each([100, 200, 250, 300, 350, 400, 500, 600, 700, 800, 900])(
  'Inter %i with static 200 and 700 stored draws and stores only its own weight',
  async (weight) => {
    const session = await openWithStoredInter([
      legacyStatic('xl', 200),
      legacyStatic('bold', 700),
    ]);
    await session.write(weight);
    const drawn = session.registered.filter((font) => font.weight === weight);
    expect(drawn.length).toBeGreaterThan(0);
    expect(drawn.map((font) => weightClassOf(font.bytes))).toEqual(
      drawn.map(() => weight),
    );
    expect(
      session.doc
        .getFonts()
        .filter((font) => font.weight === weight)
        .map((font) => weightClassOf(font.bytes)),
    ).toEqual(drawn.map(() => weight));
    expect(session.load).toHaveBeenCalledTimes(
      weight === 200 || weight === 700 ? 0 : 1,
    );
    await session.close();
  },
);

it('reuses a stored variable face at a weight it has no face for', async () => {
  const variable: WorkspaceFontResource = {
    id: 'variable',
    family: 'Inter',
    weight: 400,
    italic: false,
    bytes: syntheticFontFace({
      weightClass: 400,
      wght: { min: 100, default: 400, max: 900 },
    }),
    axes: { wght: 400 },
  };
  const session = await openWithStoredInter([
    variable,
    legacyStatic('bold', 700),
  ]);
  await session.write(300);
  expect(session.restored).toContainEqual({
    weight: 300,
    bytes: variable.bytes,
  });
  await session.close();
});

it('never draws a damaged stored face at the weight it was mislabelled with, nor stores it again', async () => {
  // Static Bold bytes an earlier build stored as "Inter 300".
  const session = await openWithStoredInter([
    legacyStatic('bold-as-light', 300, 700),
  ]);
  await session.write(300);
  expect(session.restored).toEqual([]);
  expect(session.load).toHaveBeenCalledTimes(1);
  const stored = session.doc.getFonts().filter((font) => font.weight === 300);
  // The damaged record stays (it is the user's data); the real Light joins it.
  expect(stored.map((font) => [font.id, weightClassOf(font.bytes)])).toEqual([
    ['bold-as-light', 700],
    [expect.stringMatching(/^native-font:/), 300],
  ]);
  await session.close();
});

it('restores one saved fallback face per subset, by the rule every reader draws by', async () => {
  const fallback = (
    id: string,
    weightClass: number,
  ): WorkspaceFontResource => ({
    id,
    family: 'Noto Sans Arabic',
    weight: 400,
    italic: false,
    isFallback: true,
    bytes: syntheticFontFace({ weightClass }),
  });
  // Two binaries for one fallback subset: restoring every record would let
  // the one restored last replace the other.
  const session = await openWithStoredInter([
    legacyStatic('regular', 400),
    fallback('a-near', 400),
    fallback('b-off', 440),
    fallback('mislabeled', 700),
  ]);
  await session.write(400);
  // Inter Regular and the nearer fallback; neither the farther binary nor
  // the face whose bytes are Bold.
  expect(session.restored.map(({ bytes }) => weightClassOf(bytes))).toEqual([
    400, 400,
  ]);
  await session.close();
});
