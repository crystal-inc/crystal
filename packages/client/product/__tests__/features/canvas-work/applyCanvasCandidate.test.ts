import { describe, expect, it, vi } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import {
  createCandidateResourceManifest,
  createNativeSceneResourceBundle,
  decodeNativeSceneResourceBundle,
  encodeNativeSceneSnapshot,
  type CandidateResourceDigestV1,
} from '@repo/engine/serialization';
import type { Token, TokenId } from '@repo/engine/tokens';
import { sha256Bytes } from '@repo/shared';
import {
  adoptPreparedCandidateResourceBody,
  createPreparedCandidateResourceStore,
  createPreparedCandidateImmutableResourceContext,
  disposePreparedCandidateResourceStore,
  inspectPreparedCandidateResourceStore,
  identityKeyedTokenSet,
  type WorkspaceDoc,
} from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { applyCanvasCandidate as applyPreparedCanvasCandidate } from '@/features/canvas-work/applyCanvasCandidate';
import type { PreparedCandidateResourcesV1 } from '@/features/canvas-work/candidateResourcePreparer';
import {
  CandidateResourcePreparationError,
  createCandidateResourcePreparer,
} from '@/features/canvas-work/candidateResourcePreparer';
import type { CanvasGenerationPlacement } from '@/features/canvas-work/canvasGenerationPlacement';
import type { CanvasCandidatePayload } from '@/features/canvas-work/applyCanvasCandidate';

/**
 * The whole placement, as the run freezes it. Only `x` is applied — `y` and `width` describe the
 * generation column's chrome, not the generated design — so every case below varies `x` alone.
 */
const placementAt = (x: number): CanvasGenerationPlacement => ({
  x,
  y: 0,
  width: 960,
});

const appearance = {
  opacity: 1,
  visible: true,
  locked: false,
  blendMode: 'normal' as const,
};

const EMPTY_BUNDLE = createNativeSceneResourceBundle({
  schemaVersion: 2,
  fonts: [],
  images: [],
  tokenSets: [],
  themes: [],
  themeGroups: [],
  activeThemes: [],
});

/**
 * The candidate's own coordinates. Every placement assertion is measured against this, so a
 * shift is only visible if the applier actually moved the root off it.
 */
const CANDIDATE_ROOT_X = 10;

/** Opens with the TrueType signature `0x00010000`, which is all the applier's check reads. */
const REAL_FONT_BYTES = [0x00, 0x01, 0x00, 0x00, 0x11, 0x22];
const REAL_FONT_BYTES_BOLD_ITALIC = [0x4f, 0x54, 0x54, 0x4f, 0x33, 0x44];
function insertRoot(id: string) {
  return {
    kind: 'insertNode' as const,
    node: {
      id,
      type: 'frame' as const,
      name: 'Generated design',
      parentId: null,
      components: {
        transform: {
          x: CANDIDATE_ROOT_X,
          y: 0,
          width: 240,
          height: 160,
          rotation: 0,
        },
        appearance: { ...appearance },
      },
    },
  };
}

/** A second top-level node, 290 to the right of the first, that the event's `rootIds` omits. */
function undeclaredSecondRoot() {
  const root = insertRoot('draft:second').node;
  return {
    ...root,
    components: {
      ...root.components,
      transform: { ...root.components.transform, x: CANDIDATE_ROOT_X + 290 },
    },
  };
}

function insertChild(id: string, parentId: string) {
  return {
    kind: 'insertNode' as const,
    node: {
      id,
      type: 'rect' as const,
      name: 'Generated child',
      parentId,
      components: {
        transform: { x: 16, y: 16, width: 80, height: 40, rotation: 0 },
        appearance: { ...appearance },
      },
    },
  };
}

function candidate(
  overrides: Partial<CanvasCandidatePayload> = {},
): CanvasCandidatePayload {
  return {
    rootIds: ['draft:root'],
    operations: [
      insertRoot('draft:root'),
      insertChild('draft:child', 'draft:root'),
    ],
    snapshot: { schemaVersion: 4, nodes: [], rootIds: [] },
    resources: EMPTY_BUNDLE,
    ...overrides,
  };
}

/**
 * A stand-in for the editor's font residency. Keyed by tuple, so a case can say exactly which faces
 * exist — and `ensureCalls` pins that the applier awaits residency BEFORE it looks anything up, the
 * one ordering that decides whether a face the editor has not needed yet is found.
 */
interface StubFontSource {
  ensureCalls: number;
  ensureResident(): Promise<void>;
  findAll(
    family: string,
    weight: number,
    italic: boolean,
  ): readonly { readonly bytes: Uint8Array }[];
}

function fontSource(
  faces: Readonly<Record<string, readonly number[]>> = {},
): StubFontSource {
  const source: StubFontSource = {
    ensureCalls: 0,
    ensureResident: async () => {
      source.ensureCalls += 1;
    },
    findAll: (family, weight, italic) => {
      // Read on every call rather than snapshotted, so `ensureResident` can add a face and a test
      // can tell an unawaited lookup from an awaited one.
      const bytes = faces[`${family}:${weight}:${italic}`];
      return bytes === undefined ? [] : [{ bytes: new Uint8Array(bytes) }];
    },
  };
  return source;
}

/**
 * The default for cases that are not about fonts: no resident face anywhere. Every such case
 * carries either no bundle fonts or real ones, so the substitution path is never entered and this
 * source is never read.
 */
const fonts = fontSource();

function isFont(bytes: Uint8Array): boolean {
  return (
    (bytes[0] === 0x00 &&
      bytes[1] === 0x01 &&
      bytes[2] === 0x00 &&
      bytes[3] === 0x00) ||
    (bytes[0] === 0x4f &&
      bytes[1] === 0x54 &&
      bytes[2] === 0x54 &&
      bytes[3] === 0x4f)
  );
}

function rawDigest(bytes: Uint8Array): CandidateResourceDigestV1 {
  return `sha256:${sha256Bytes(bytes)}`;
}

/**
 * Keeps the existing behavioral inventory while adapting its canonical resource fixtures to
 * the descriptor-only production seam. This is deliberately test-only: the application has no
 * native-bundle reader or tuple fallback on its active path.
 */
async function preparedResourceFixture(
  value: unknown,
  source: StubFontSource,
): Promise<PreparedCandidateResourcesV1> {
  const bundle = decodeNativeSceneResourceBundle(value);
  const resolvedFonts = await Promise.all(
    bundle.fonts.map(async (font) => {
      const bytes = new Uint8Array(font.bytes);
      if (isFont(bytes)) return { font, bytes };
      await source.ensureResident();
      const resident = source.findAll(
        font.family,
        font.weight,
        font.style === 'italic',
      )[0];
      if (resident === undefined) {
        throw new Error(
          `No resident font face for ${font.family} ${font.weight} ${font.style}`,
        );
      }
      return { font, bytes: resident.bytes };
    }),
  );
  const fontResources = resolvedFonts.map(({ font, bytes }) => ({
    font,
    bytes,
    digest: rawDigest(bytes),
  }));
  const imageResources = bundle.images.map((image) => {
    const bytes = new Uint8Array(image.bytes);
    return { image, bytes, digest: rawDigest(bytes) };
  });
  const bodies = new Map<CandidateResourceDigestV1, ArrayBuffer>();
  const blobsByDigest = new Map<
    CandidateResourceDigestV1,
    Readonly<{
      digest: CandidateResourceDigestV1;
      byteLength: number;
      mediaType: string;
    }>
  >();
  for (const resource of [...fontResources, ...imageResources]) {
    bodies.set(resource.digest, Uint8Array.from(resource.bytes).buffer);
    blobsByDigest.set(resource.digest, {
      digest: resource.digest,
      byteLength: resource.bytes.byteLength,
      mediaType: 'font' in resource ? 'font/ttf' : resource.image.mimeType,
    });
  }
  const blobs = [...blobsByDigest.values()].sort((left, right) =>
    left.digest.localeCompare(right.digest),
  );
  const manifest = createCandidateResourceManifest({
    schemaVersion: 1,
    blobs,
    fonts: fontResources.map(({ font, digest }) => ({
      id: font.id,
      family: font.family,
      weight: font.weight,
      style: font.style,
      axes: {},
      blobDigest: digest,
    })),
    images: imageResources.map(({ image, digest }) => ({
      id: image.id,
      mimeType: image.mimeType,
      width: image.width,
      height: image.height,
      blobDigest: digest,
    })),
    tokenSets: bundle.tokenSets,
    tokenSetOrder: bundle.tokenSetOrder,
    tokenSetStatuses: bundle.tokenSetStatuses,
    themes: bundle.themes,
    themeGroups: bundle.themeGroups,
    activeThemes: bundle.activeThemes,
  });
  const store = createPreparedCandidateResourceStore();
  for (const descriptor of manifest.blobs) {
    adoptPreparedCandidateResourceBody(store, descriptor, {
      digest: descriptor.digest,
      buffer: bodies.get(descriptor.digest)!,
    });
  }
  return {
    manifestHash: 'test-fixture',
    materialize: (snapshot) =>
      createPreparedCandidateImmutableResourceContext({
        snapshot,
        manifest,
        store,
      }),
    metrics: () => ({
      residencyLoads: 0,
      resolutions: manifest.blobs.length,
      ...inspectPreparedCandidateResourceStore(store),
    }),
    subscribeInvalidated: () => () => {},
    dispose: () => disposePreparedCandidateResourceStore(store),
  };
}

async function applyCanvasCandidate(input: {
  readonly doc: WorkspaceDoc;
  readonly page: ReturnType<WorkspaceDoc['getPages']>[number];
  readonly candidate: CanvasCandidatePayload;
  readonly placement: CanvasGenerationPlacement;
  readonly fonts: StubFontSource;
}): Promise<readonly string[]> {
  const preparedResources = await preparedResourceFixture(
    input.candidate.resources,
    input.fonts,
  );
  try {
    return await applyPreparedCanvasCandidate({
      ...input,
      preparedResources,
      expectedRevision: input.doc.getRevision(),
      authorizeCommit: () => true,
    });
  } finally {
    preparedResources.dispose();
  }
}

async function openDoc(): Promise<WorkspaceDoc> {
  return WorkspaceTesting.open({
    workspaceId: `canvas-generation-${crypto.randomUUID()}`,
  });
}

/**
 * An existing root wide enough that a re-derived placement (the dev harness's "right edge plus a
 * gap" rule) and the origin are both far from the placement these tests pass.
 */
function seedExistingRoot(doc: WorkspaceDoc): void {
  const page = doc.getPages()[0]!;
  page.sceneGraph.addNode({
    ...createNode('frame', {
      transform: { x: 20, y: 0, width: 200, height: 100, rotation: 0 },
    }),
    id: 'existing-root',
  });
  doc.undo.clear();
}

/**
 * Put a real component set on the page and freeze it into a matching snapshot, so a
 * `createInstance` operation names a component the applier can actually resolve. Without this the
 * applier would refuse the batch for its own reasons and the placement rule under test would never
 * be reached.
 */
function seedComponentSet(
  doc: WorkspaceDoc,
): CanvasCandidatePayload['snapshot'] {
  const page = doc.getPages()[0]!;
  const set = createNode('frame', {
    transform: { x: 0, y: 0, width: 120, height: 60, rotation: 0 },
  });
  set.id = 'frozen-set';
  set.components.componentSet = {
    defaultVariantId: 'frozen-variant',
    variantAxes: [],
  };
  const variant = createNode('frame', {
    transform: { x: 0, y: 0, width: 120, height: 60, rotation: 0 },
  });
  variant.id = 'frozen-variant';
  variant.parentId = set.id;
  variant.components.componentVariant = { coordinates: {} };
  page.sceneGraph.addNode(set);
  page.sceneGraph.addNode(variant, set.id);
  doc.undo.clear();
  return encodeNativeSceneSnapshot(page.sceneGraph, ['frozen-set']);
}

describe('applyCanvasCandidate', () => {
  it('lands the candidate as ONE undo step', async () => {
    const doc = await openDoc();
    try {
      seedExistingRoot(doc);
      const page = doc.getPages()[0]!;

      await applyCanvasCandidate({
        doc,
        page,
        candidate: candidate(),
        placement: placementAt(900),
        fonts,
      });

      expect(doc.undo.undoStackLength).toBe(1);

      await doc.undo.undoAsync();

      expect(page.sceneGraph.getNode('draft:root')).toBeUndefined();
      expect(page.sceneGraph.getNode('draft:child')).toBeUndefined();
      expect(page.sceneGraph.getNode('existing-root')).toBeDefined();
      expect(doc.undo.undoStackLength).toBe(0);
    } finally {
      await doc.destroy();
    }
  });

  it('places roots at the requested x', async () => {
    const doc = await openDoc();
    try {
      seedExistingRoot(doc);
      const page = doc.getPages()[0]!;

      const rootIds = await applyCanvasCandidate({
        doc,
        page,
        candidate: candidate(),
        placement: placementAt(900),
        fonts,
      });

      expect(rootIds).toEqual(['draft:root']);
      expect(
        page.sceneGraph.getNode('draft:root')?.components.transform.x,
      ).toBe(900);
      // The whole subtree rides the shift: a child's transform is parent-relative, so it must NOT
      // have moved.
      expect(
        page.sceneGraph.getNode('draft:child')?.components.transform.x,
      ).toBe(16);
    } finally {
      await doc.destroy();
    }
  });

  it('uses the placement it is given rather than re-deriving one from the page', async () => {
    const doc = await openDoc();
    try {
      seedExistingRoot(doc);
      const page = doc.getPages()[0]!;

      await applyCanvasCandidate({
        doc,
        page,
        candidate: candidate(),
        placement: placementAt(1_500),
        fonts,
      });

      // 220 is the existing root's right edge, 300 what the dev harness's gap rule would give,
      // 10 is the candidate's own x. All three are wrong answers to the frozen preview placement.
      expect(
        page.sceneGraph.getNode('draft:root')?.components.transform.x,
      ).toBe(1_500);
    } finally {
      await doc.destroy();
    }
  });

  it('measures the shift against a root transform the batch patches after inserting it', async () => {
    const doc = await openDoc();
    try {
      const page = doc.getPages()[0]!;

      await applyCanvasCandidate({
        doc,
        page,
        candidate: candidate({
          operations: [
            insertRoot('draft:root'),
            {
              kind: 'updateComponent' as const,
              nodeId: 'draft:root',
              patch: {
                component: 'transform' as const,
                value: { x: 400, y: 55, width: 240, height: 160, rotation: 0 },
              },
            },
          ],
        }),
        placement: placementAt(700),
        fonts,
      });

      const transform =
        page.sceneGraph.getNode('draft:root')?.components.transform;
      expect(transform?.x).toBe(700);
      // The patch is the root's last word about where it sits. A shift measured against the
      // INSERT would write the insert's box back over it, reverting this.
      expect(transform?.y).toBe(55);
    } finally {
      await doc.destroy();
    }
  });

  it('moves every top-level root the batch creates, not only the declared ones', async () => {
    const doc = await openDoc();
    try {
      const page = doc.getPages()[0]!;

      // The event declares one root; the operations create two. What the applier reports — and
      // what the user sees on the canvas — is the second list, so that is the one that has to be
      // carried onto the column the generated work was previewed in.
      const rootIds = await applyCanvasCandidate({
        doc,
        page,
        candidate: candidate({
          rootIds: ['draft:root'],
          operations: [
            insertRoot('draft:root'),
            { kind: 'insertNode' as const, node: undeclaredSecondRoot() },
          ],
        }),
        placement: placementAt(700),
        fonts,
      });

      expect(rootIds).toEqual(['draft:root', 'draft:second']);
      expect(
        page.sceneGraph.getNode('draft:root')?.components.transform.x,
      ).toBe(700);
      // 300 - 10 = 290 further along, so the design keeps its own internal spacing.
      expect(
        page.sceneGraph.getNode('draft:second')?.components.transform.x,
      ).toBe(990);
    } finally {
      await doc.destroy();
    }
  });

  it('refuses a batch whose instance root has no transform it can measure', async () => {
    const doc = await openDoc();
    try {
      const page = doc.getPages()[0]!;
      const snapshot = seedComponentSet(doc);

      // `createInstance` carries no parent and materializes at the world origin, yet the applier
      // reports it as a root — so an unshifted one would be selected, focused, and dropped on top
      // of whatever the user already has at 0,0 while its siblings moved to the column.
      await expect(
        applyCanvasCandidate({
          doc,
          page,
          candidate: candidate({
            snapshot,
            rootIds: ['draft:root'],
            operations: [
              insertRoot('draft:root'),
              {
                kind: 'createInstance' as const,
                nodeId: 'draft:instance',
                componentId: 'frozen-set',
              },
            ],
          }),
          placement: placementAt(700),
          fonts,
        }),
      ).rejects.toThrow(/no readable transform.*draft:instance/);

      expect(page.sceneGraph.getNode('draft:root')).toBeUndefined();
      expect(page.sceneGraph.getNode('draft:instance')).toBeUndefined();
      expect(doc.undo.undoStackLength).toBe(0);
    } finally {
      await doc.destroy();
    }
  });

  it('shifts an instance root once the batch gives it a transform', async () => {
    const doc = await openDoc();
    try {
      const page = doc.getPages()[0]!;
      const snapshot = seedComponentSet(doc);

      const rootIds = await applyCanvasCandidate({
        doc,
        page,
        candidate: candidate({
          snapshot,
          rootIds: ['draft:root'],
          operations: [
            insertRoot('draft:root'),
            {
              kind: 'createInstance' as const,
              nodeId: 'draft:instance',
              componentId: 'frozen-set',
            },
            {
              kind: 'updateComponent' as const,
              nodeId: 'draft:instance',
              patch: {
                component: 'transform' as const,
                value: { x: 0, y: 300, width: 120, height: 60, rotation: 0 },
              },
            },
          ],
        }),
        placement: placementAt(700),
        fonts,
      });

      expect(rootIds).toEqual(['draft:root', 'draft:instance']);
      // The instance sits at x 0 and is therefore the left-most root: it takes the placement, and
      // the frame at x 10 keeps its 10 of separation.
      expect(
        page.sceneGraph.getNode('draft:instance')?.components.transform.x,
      ).toBe(700);
      expect(
        page.sceneGraph.getNode('draft:root')?.components.transform.x,
      ).toBe(710);
    } finally {
      await doc.destroy();
    }
  });

  it('refuses a candidate declaring a root the batch never creates', async () => {
    const doc = await openDoc();
    try {
      const page = doc.getPages()[0]!;

      // The derivation is authoritative, but a declaration it cannot account for means the two
      // views of this batch disagree, and silently preferring one is how a mis-placed root hides.
      await expect(
        applyCanvasCandidate({
          doc,
          page,
          candidate: candidate({ rootIds: ['draft:root', 'draft:ghost'] }),
          placement: placementAt(700),
          fonts,
        }),
      ).rejects.toThrow(/does not create at the top level.*draft:ghost/);

      expect(page.sceneGraph.getNode('draft:root')).toBeUndefined();
      expect(doc.undo.undoStackLength).toBe(0);
    } finally {
      await doc.destroy();
    }
  });

  it('installs the bundle fonts and images onto the doc', async () => {
    const doc = await openDoc();
    try {
      const page = doc.getPages()[0]!;
      const imageId = 'a'.repeat(40);
      const bundle = createNativeSceneResourceBundle({
        schemaVersion: 2,
        fonts: [
          {
            id: 'draft-inter-400-normal',
            family: 'Inter',
            weight: 400,
            style: 'normal',
            bytes: REAL_FONT_BYTES,
          },
        ],
        images: [
          {
            id: imageId,
            mimeType: 'image/png',
            width: 1,
            height: 1,
            bytes: [137, 80, 78, 71],
          },
        ],
        tokenSets: [],
        themes: [],
        themeGroups: [],
        activeThemes: [],
      });

      await applyCanvasCandidate({
        doc,
        page,
        candidate: candidate({ resources: bundle }),
        placement: placementAt(0),
        fonts,
      });

      expect(doc.getFont('draft-inter-400-normal')).toEqual({
        id: 'draft-inter-400-normal',
        family: 'Inter',
        weight: 400,
        italic: false,
        bytes: new Uint8Array(REAL_FONT_BYTES),
      });
      expect(doc.getImage(imageId)).toEqual(new Uint8Array([137, 80, 78, 71]));
      // Registering two resources did not add two more entries: the registries are content-
      // addressed byte caches that sit outside undo scope, so the draft is still one Cmd+Z.
      expect(doc.undo.undoStackLength).toBe(1);

      await doc.undo.undoAsync();

      expect(page.sceneGraph.getNode('draft:root')).toBeUndefined();
      expect(doc.getFont('draft-inter-400-normal')?.bytes).toEqual(
        new Uint8Array(REAL_FONT_BYTES),
      );
      expect(doc.getImage(imageId)).toEqual(new Uint8Array([137, 80, 78, 71]));
      expect(doc.undo.undoStackLength).toBe(0);
    } finally {
      await doc.destroy();
    }
  });

  it('installs one exact descriptor body for multiple logical font uses', async () => {
    const doc = await openDoc();
    try {
      const page = doc.getPages()[0]!;
      const bytes = Uint8Array.from(REAL_FONT_BYTES);
      const digest = rawDigest(bytes);
      const descriptorManifest = createCandidateResourceManifest({
        schemaVersion: 1,
        blobs: [
          { digest, byteLength: bytes.byteLength, mediaType: 'font/ttf' },
        ],
        fonts: [
          {
            id: 'inter-400-normal',
            family: 'Inter',
            weight: 400,
            style: 'normal',
            axes: { wght: 400 },
            blobDigest: digest,
          },
          {
            id: 'inter-700-normal',
            family: 'Inter',
            weight: 700,
            style: 'normal',
            axes: { wght: 700 },
            blobDigest: digest,
          },
        ],
        images: [],
        tokenSets: [],
        tokenSetOrder: [],
        tokenSetStatuses: {},
        themes: [],
        themeGroups: [],
        activeThemes: [],
      });
      const findByDigest = vi.fn(() => ({ digest, buffer: bytes.buffer }));
      const preparedResources = await createCandidateResourcePreparer({
        ensureResident: async () => {},
        findByDigest,
        findCanonicalDigest: () => digest,
        subscribeCanonicalRegistrations: () => () => {},
      }).prepare(descriptorManifest, {
        page,
        signal: new AbortController().signal,
      });

      const sameLengthCorruption = bytes.slice();
      sameLengthCorruption[sameLengthCorruption.byteLength - 1] ^= 0xff;
      const fontBodies = doc.ydoc.getMap<Uint8Array>('fontBodies');
      fontBodies.set(digest, sameLengthCorruption);

      await expect(
        applyPreparedCanvasCandidate({
          doc,
          page,
          candidate: candidate({
            resources: descriptorManifest,
            operations: [insertRoot('draft:root'), insertRoot('draft:root')],
          }),
          placement: placementAt(0),
          preparedResources,
          expectedRevision: doc.getRevision(),
          authorizeCommit: () => true,
        }),
      ).rejects.toThrow('Duplicate node id "draft:root"');
      expect(fontBodies.get(digest)).toBe(sameLengthCorruption);

      await applyPreparedCanvasCandidate({
        doc,
        page,
        candidate: candidate({ resources: descriptorManifest }),
        placement: placementAt(0),
        preparedResources,
        expectedRevision: doc.getRevision(),
        authorizeCommit: () => true,
      });

      expect(findByDigest).toHaveBeenCalledOnce();
      expect(fontBodies.get(digest)).not.toBe(sameLengthCorruption);
      expect(fontBodies.get(digest)).toEqual(bytes);
      expect(doc.getFont('inter-400-normal')?.bytes).toEqual(bytes);
      expect(doc.getFont('inter-700-normal')?.bytes).toEqual(bytes);
      preparedResources.dispose();
    } finally {
      await doc.destroy();
    }
  });

  it('uses digest identity without consulting a same-tuple alternative', async () => {
    const doc = await openDoc();
    try {
      const page = doc.getPages()[0]!;
      const exact = Uint8Array.from(REAL_FONT_BYTES);
      const digest = rawDigest(exact);
      const descriptorManifest = createCandidateResourceManifest({
        schemaVersion: 1,
        blobs: [
          { digest, byteLength: exact.byteLength, mediaType: 'font/ttf' },
        ],
        fonts: [
          {
            id: 'draft-inter-400-normal',
            family: 'Inter',
            weight: 400,
            style: 'normal',
            axes: {},
            blobDigest: digest,
          },
        ],
        images: [],
        tokenSets: [],
        tokenSetOrder: [],
        tokenSetStatuses: {},
        themes: [],
        themeGroups: [],
        activeThemes: [],
      });
      const preparedResources = await createCandidateResourcePreparer({
        ensureResident: async () => {},
        findByDigest: () => ({ digest, buffer: exact.buffer }),
        findCanonicalDigest: () => digest,
        subscribeCanonicalRegistrations: () => () => {},
      }).prepare(descriptorManifest, {
        page,
        signal: new AbortController().signal,
      });

      await applyPreparedCanvasCandidate({
        doc,
        page,
        candidate: candidate({ resources: descriptorManifest }),
        placement: placementAt(0),
        preparedResources,
        expectedRevision: doc.getRevision(),
        authorizeCommit: () => true,
      });
      expect(doc.getFont('draft-inter-400-normal')?.bytes).toEqual(exact);
      preparedResources.dispose();
    } finally {
      await doc.destroy();
    }
  });

  it('refuses an unavailable descriptor before any workspace mutation', async () => {
    const doc = await openDoc();
    try {
      const page = doc.getPages()[0]!;
      const digest = `sha256:${'d'.repeat(64)}` as CandidateResourceDigestV1;
      const descriptorManifest = createCandidateResourceManifest({
        schemaVersion: 1,
        blobs: [{ digest, byteLength: 6, mediaType: 'font/ttf' }],
        fonts: [
          {
            id: 'inter-missing',
            family: 'Inter',
            weight: 400,
            style: 'normal',
            axes: {},
            blobDigest: digest,
          },
        ],
        images: [],
        tokenSets: [],
        tokenSetOrder: [],
        tokenSetStatuses: {},
        themes: [],
        themeGroups: [],
        activeThemes: [],
      });

      await expect(
        createCandidateResourcePreparer({
          ensureResident: async () => {},
          findByDigest: () => null,
          findCanonicalDigest: () => digest,
          subscribeCanonicalRegistrations: () => () => {},
        }).prepare(descriptorManifest, {
          page,
          signal: new AbortController().signal,
        }),
      ).rejects.toMatchObject({
        code: 'missing-binary',
        digest,
      } satisfies Partial<CandidateResourcePreparationError>);

      expect(doc.getFont('inter-missing')).toBeNull();
      expect(doc.undo.undoStackLength).toBe(0);
    } finally {
      await doc.destroy();
    }
  });

  it('registers nothing when a synchronous placement refusal follows', async () => {
    const doc = await openDoc();
    try {
      const page = doc.getPages()[0]!;
      const bundle = createNativeSceneResourceBundle({
        schemaVersion: 2,
        fonts: [
          {
            id: 'draft-inter-400-normal',
            family: 'Inter',
            weight: 400,
            style: 'normal',
            bytes: REAL_FONT_BYTES,
          },
        ],
        images: [],
        tokenSets: [],
        themes: [],
        themeGroups: [],
        activeThemes: [],
      });

      // Same wound as the font check, one refusal later: a resource registered ahead of a throw is
      // one the user can neither see nor undo.
      await expect(
        applyCanvasCandidate({
          doc,
          page,
          candidate: candidate({
            resources: bundle,
            rootIds: ['draft:root', 'draft:ghost'],
          }),
          placement: placementAt(0),
          fonts,
        }),
      ).rejects.toThrow(/does not create at the top level/);

      expect(doc.getFont('draft-inter-400-normal')).toBeNull();
    } finally {
      await doc.destroy();
    }
  });

  it('throws with the diagnostic when the operations are refused', async () => {
    const doc = await openDoc();
    try {
      const page = doc.getPages()[0]!;

      await expect(
        applyCanvasCandidate({
          doc,
          page,
          candidate: candidate({
            operations: [insertRoot('draft:root'), insertRoot('draft:root')],
          }),
          placement: placementAt(0),
          fonts,
        }),
      ).rejects.toThrow('Duplicate node id "draft:root"');

      expect(page.sceneGraph.getNode('draft:root')).toBeUndefined();
      expect(doc.undo.undoStackLength).toBe(0);
    } finally {
      await doc.destroy();
    }
  });

  it('removes new binary resources when candidate execution is refused', async () => {
    const doc = await openDoc();
    try {
      const page = doc.getPages()[0]!;
      const imageId = 'b'.repeat(40);
      const fontId = 'draft-new-font';
      const bundle = createNativeSceneResourceBundle({
        schemaVersion: 2,
        fonts: [
          {
            id: fontId,
            family: 'Draft Sans',
            weight: 700,
            style: 'italic',
            bytes: REAL_FONT_BYTES_BOLD_ITALIC,
          },
        ],
        images: [
          {
            id: imageId,
            mimeType: 'image/png',
            width: 1,
            height: 1,
            bytes: [137, 80, 78, 71, 1],
          },
        ],
        tokenSets: [],
        themes: [],
        themeGroups: [],
        activeThemes: [],
      });

      await expect(
        applyCanvasCandidate({
          doc,
          page,
          candidate: candidate({
            resources: bundle,
            operations: [insertRoot('draft:root'), insertRoot('draft:root')],
          }),
          placement: placementAt(0),
          fonts,
        }),
      ).rejects.toThrow('Duplicate node id "draft:root"');

      expect(page.sceneGraph.getNode('draft:root')).toBeUndefined();
      expect(doc.getFont(fontId)).toBeNull();
      expect(doc.getImage(imageId)).toBeNull();
      expect(doc.ydoc.getMap<Uint8Array>('fontBodies').size).toBe(0);
      expect(doc.undo.undoStackLength).toBe(0);
    } finally {
      await doc.destroy();
    }
  });

  it('restores overwritten binary resources exactly when candidate execution is refused', async () => {
    const doc = await openDoc();
    try {
      const page = doc.getPages()[0]!;
      const imageId = 'c'.repeat(40);
      const fontId = 'shared-font-id';
      const existingFont = {
        id: fontId,
        family: 'Existing Serif',
        weight: 300,
        italic: false,
        bytes: new Uint8Array(REAL_FONT_BYTES),
      };
      const existingImage = new Uint8Array([9, 8, 7, 6]);
      doc.addFont(existingFont);
      doc.addImage(imageId, existingImage);
      doc.undo.clear();

      const bundle = createNativeSceneResourceBundle({
        schemaVersion: 2,
        fonts: [
          {
            id: fontId,
            family: 'Replacement Sans',
            weight: 700,
            style: 'italic',
            bytes: REAL_FONT_BYTES_BOLD_ITALIC,
          },
        ],
        images: [
          {
            id: imageId,
            mimeType: 'image/png',
            width: 1,
            height: 1,
            bytes: [137, 80, 78, 71, 2],
          },
        ],
        tokenSets: [],
        themes: [],
        themeGroups: [],
        activeThemes: [],
      });

      await expect(
        applyCanvasCandidate({
          doc,
          page,
          candidate: candidate({
            resources: bundle,
            operations: [insertRoot('draft:root'), insertRoot('draft:root')],
          }),
          placement: placementAt(0),
          fonts,
        }),
      ).rejects.toThrow('Duplicate node id "draft:root"');

      expect(page.sceneGraph.getNode('draft:root')).toBeUndefined();
      expect(doc.getFont(fontId)).toEqual(existingFont);
      expect(doc.getImage(imageId)).toEqual(existingImage);
      expect(doc.ydoc.getMap<Uint8Array>('fontBodies').size).toBe(1);
      expect(doc.undo.undoStackLength).toBe(0);
    } finally {
      await doc.destroy();
    }
  });

  it('accepts a bundle carrying generated variables', async () => {
    const doc = await openDoc();
    try {
      const page = doc.getPages()[0]!;
      const brand: Token = {
        name: 'brand',
        type: 'color',
        value: { type: 'color', source: '#ff0000' },
      };
      doc.tokenStore.addSet(
        identityKeyedTokenSet('draft-vars', 'draft', { brand }, [
          'draft-vars:brand' as TokenId,
        ]),
      );
      const bundle = createNativeSceneResourceBundle({
        schemaVersion: 2,
        fonts: [],
        images: [],
        tokenSets: [{ id: 'draft-vars', name: 'draft', tokens: { brand } }],
        themes: [],
        themeGroups: [],
        activeThemes: [],
      });

      // The dev harness refuses any bundle with a variable set outright. That is a harness
      // limitation, and the product must not inherit it.
      await expect(
        applyCanvasCandidate({
          doc,
          page,
          candidate: candidate({ resources: bundle }),
          placement: placementAt(0),
          fonts,
        }),
      ).resolves.toEqual(['draft:root']);
    } finally {
      await doc.destroy();
    }
  });

  it('creates variables the batch generates, with nothing in the bundle', async () => {
    const doc = await openDoc();
    try {
      const page = doc.getPages()[0]!;

      // This is the case the "install only fonts and images" rule actually rests on: a brand-new
      // variable never travels in the bundle, it arrives as operations, and the applier writes it.
      await applyCanvasCandidate({
        doc,
        page,
        candidate: candidate({
          operations: [
            insertRoot('draft:root'),
            {
              kind: 'createTokenSet' as const,
              set: { id: 'draft-generated', name: 'generated' },
            },
            {
              kind: 'setToken' as const,
              token: {
                setId: 'draft-generated',
                path: 'brand',
                definition: {
                  name: 'brand',
                  type: 'color',
                  value: { type: 'color', source: '#00ff00' },
                },
              },
            },
          ],
        }),
        placement: placementAt(0),
        fonts,
      });

      expect(
        doc.tokenStore.getTokenAtPath('draft-generated', 'brand'),
      ).toMatchObject({ kind: 'Found' });
      expect(doc.undo.undoStackLength).toBe(1);
    } finally {
      await doc.destroy();
    }
  });
});
