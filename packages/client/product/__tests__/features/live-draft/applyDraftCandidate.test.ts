import { describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import {
  createNativeSceneResourceBundle,
  encodeNativeSceneSnapshot,
} from '@repo/engine/serialization';
import type { Variable, VariableId } from '@repo/engine/variables';
import { identityKeyedVariableSet, type WorkspaceDoc } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  applyDraftCandidate,
  type DraftFontSourceV1,
} from '@/features/live-draft/applyDraftCandidate';
import type { DraftSlotPlacementV1 } from '@/features/live-draft/draftSlots';
import type { LiveDraftCandidateV1 } from '@/features/live-draft/liveDraftRun';

/**
 * The whole placement, as the run freezes it. Only `x` is applied — `y` and `width` describe the
 * slot column's chrome, not the generated design — so every case below varies `x` alone.
 */
const placementAt = (x: number): DraftSlotPlacementV1 => ({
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
  schemaVersion: 1,
  fonts: [],
  images: [],
  variableSets: [],
  variableModes: [],
  variableCollections: [],
  activeVariableModes: [],
});

/**
 * The candidate's own coordinates. Every placement assertion is measured against this, so a
 * shift is only visible if the applier actually moved the root off it.
 */
const CANDIDATE_ROOT_X = 10;

/** Opens with the TrueType signature `0x00010000`, which is all the applier's check reads. */
const REAL_FONT_BYTES = [0x00, 0x01, 0x00, 0x00, 0x11, 0x22];
/** A second, DIFFERENT real face, so a substitution cannot pass by resolving every tuple alike. */
const REAL_FONT_BYTES_BOLD_ITALIC = [0x4f, 0x54, 0x54, 0x4f, 0x33, 0x44];

/**
 * What the backend's layout adapter actually emits for every Inter face
 * (`dev-design-layout.adapter.ts`): `[70, 48, weight / 100, italic ? 1 : 0]`, described there as
 * "an immutable authority handle, not a font".
 */
const AUTHORITY_HANDLE_BYTES = [70, 48, 4, 0];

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
  overrides: Partial<LiveDraftCandidateV1> = {},
): LiveDraftCandidateV1 {
  return {
    kind: 'candidate',
    candidateId: 'draft-1',
    rootIds: ['draft:root'],
    operations: [
      insertRoot('draft:root'),
      insertChild('draft:child', 'draft:root'),
    ],
    snapshot: { schemaVersion: 3, nodes: [], rootIds: [] },
    resources: EMPTY_BUNDLE,
    ...overrides,
  };
}

/**
 * A stand-in for the editor's font residency. Keyed by tuple, so a case can say exactly which faces
 * exist — and `ensureCalls` pins that the applier awaits residency BEFORE it looks anything up, the
 * one ordering that decides whether a face the editor has not needed yet is found.
 */
interface StubFontSource extends DraftFontSourceV1 {
  ensureCalls: number;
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

async function openDoc(): Promise<WorkspaceDoc> {
  return WorkspaceTesting.open({
    workspaceId: `live-draft-${crypto.randomUUID()}`,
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
function seedComponentSet(doc: WorkspaceDoc): LiveDraftCandidateV1['snapshot'] {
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

describe('applyDraftCandidate', () => {
  it('lands the candidate as ONE undo step', async () => {
    const doc = await openDoc();
    try {
      seedExistingRoot(doc);
      const page = doc.getPages()[0]!;

      await applyDraftCandidate({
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

      const rootIds = await applyDraftCandidate({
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

      await applyDraftCandidate({
        doc,
        page,
        candidate: candidate(),
        placement: placementAt(1_500),
        fonts,
      });

      // 220 is the existing root's right edge, 300 what the dev harness's gap rule would give,
      // 10 the candidate's own x. All three are wrong answers to "where did the slots stand?".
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

      await applyDraftCandidate({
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
      // carried onto the column the slots stood in.
      const rootIds = await applyDraftCandidate({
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
        applyDraftCandidate({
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

      const rootIds = await applyDraftCandidate({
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
        applyDraftCandidate({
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
        schemaVersion: 1,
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
        variableSets: [],
        variableModes: [],
        variableCollections: [],
        activeVariableModes: [],
      });

      await applyDraftCandidate({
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

  it('substitutes the resident face for a bundle font that is not a font', async () => {
    const doc = await openDoc();
    try {
      const page = doc.getPages()[0]!;
      const source = fontSource({
        'Inter:400:false': REAL_FONT_BYTES,
        'Inter:700:true': REAL_FONT_BYTES_BOLD_ITALIC,
        // A resident face under a tuple whose bundle entry is ALREADY real, and deliberately
        // different from it.
        'Courier:400:false': REAL_FONT_BYTES_BOLD_ITALIC,
      });
      const bundle = createNativeSceneResourceBundle({
        schemaVersion: 1,
        fonts: [
          {
            id: 'frontier-dev-inter-400-normal',
            family: 'Inter',
            weight: 400,
            style: 'normal',
            bytes: AUTHORITY_HANDLE_BYTES,
          },
          {
            id: 'frontier-dev-inter-700-italic',
            family: 'Inter',
            weight: 700,
            style: 'italic',
            bytes: [70, 48, 7, 1],
          },
          {
            id: 'draft-courier-400-normal',
            family: 'Courier',
            weight: 400,
            style: 'normal',
            bytes: REAL_FONT_BYTES,
          },
        ],
        images: [],
        variableSets: [],
        variableModes: [],
        variableCollections: [],
        activeVariableModes: [],
      });

      await expect(
        applyDraftCandidate({
          doc,
          page,
          candidate: candidate({ resources: bundle }),
          placement: placementAt(0),
          fonts: source,
        }),
      ).resolves.toEqual(['draft:root']);

      // What lands under each tuple is the REAL face — the same one `collectPreviewResources` would
      // have resolved from residency — not the four-byte authority handle the server sent.
      expect(doc.getFont('frontier-dev-inter-400-normal')?.bytes).toEqual(
        new Uint8Array(REAL_FONT_BYTES),
      );
      expect(doc.getFont('frontier-dev-inter-700-italic')?.bytes).toEqual(
        new Uint8Array(REAL_FONT_BYTES_BOLD_ITALIC),
      );
      // Per FONT, not per bundle: a face that is already real keeps its own bytes even while a
      // sibling in the same bundle is being repaired.
      expect(doc.getFont('draft-courier-400-normal')?.bytes).toEqual(
        new Uint8Array(REAL_FONT_BYTES),
      );
      expect(source.ensureCalls).toBe(1);
    } finally {
      await doc.destroy();
    }
  });

  it('does not touch a bundle whose fonts are already real', async () => {
    const doc = await openDoc();
    try {
      const page = doc.getPages()[0]!;
      const source = fontSource({
        'Inter:400:false': REAL_FONT_BYTES_BOLD_ITALIC,
      });
      const bundle = createNativeSceneResourceBundle({
        schemaVersion: 1,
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
        variableSets: [],
        variableModes: [],
        variableCollections: [],
        activeVariableModes: [],
      });

      await applyDraftCandidate({
        doc,
        page,
        candidate: candidate({ resources: bundle }),
        placement: placementAt(0),
        fonts: source,
      });

      // Substitution is a repair, not a policy: bytes that ARE a font are the bundle's own business,
      // and residency is not even awaited for them.
      expect(doc.getFont('draft-inter-400-normal')?.bytes).toEqual(
        new Uint8Array(REAL_FONT_BYTES),
      );
      expect(source.ensureCalls).toBe(0);
    } finally {
      await doc.destroy();
    }
  });

  it('refuses when no resident face exists for a bundle font that is not a font', async () => {
    const doc = await openDoc();
    try {
      const page = doc.getPages()[0]!;
      const imageId = 'a'.repeat(40);
      const bundle = createNativeSceneResourceBundle({
        schemaVersion: 1,
        fonts: [
          {
            id: 'frontier-dev-inter-400-normal',
            family: 'Inter',
            weight: 400,
            style: 'normal',
            bytes: AUTHORITY_HANDLE_BYTES,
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
        variableSets: [],
        variableModes: [],
        variableCollections: [],
        activeVariableModes: [],
      });

      // `fonts` is the empty source: nothing resident to substitute, so the fallback fires. This is
      // the last line of defence and it has to stay — registering the handle is the whole wound.
      await expect(
        applyDraftCandidate({
          doc,
          page,
          candidate: candidate({ resources: bundle }),
          placement: placementAt(0),
          fonts,
        }),
      ).rejects.toThrow(
        /no resident face was found.*frontier-dev-inter-400-normal/,
      );

      // The registries are content-addressed and outside undo scope, so anything written before the
      // refusal would survive every Cmd+Z the user has. Nothing is written.
      expect(doc.getFont('frontier-dev-inter-400-normal')).toBeNull();
      expect(doc.getImage(imageId)).toBeNull();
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
        schemaVersion: 1,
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
        variableSets: [],
        variableModes: [],
        variableCollections: [],
        activeVariableModes: [],
      });

      // Same wound as the font check, one refusal later: a resource registered ahead of a throw is
      // one the user can neither see nor undo.
      await expect(
        applyDraftCandidate({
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
        applyDraftCandidate({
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
        schemaVersion: 1,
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
        variableSets: [],
        variableModes: [],
        variableCollections: [],
        activeVariableModes: [],
      });

      await expect(
        applyDraftCandidate({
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
        schemaVersion: 1,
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
        variableSets: [],
        variableModes: [],
        variableCollections: [],
        activeVariableModes: [],
      });

      await expect(
        applyDraftCandidate({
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
      expect(doc.undo.undoStackLength).toBe(0);
    } finally {
      await doc.destroy();
    }
  });

  it('accepts a bundle carrying generated variables', async () => {
    const doc = await openDoc();
    try {
      const page = doc.getPages()[0]!;
      const brand: Variable = {
        name: 'brand',
        type: 'color',
        value: { type: 'color', source: '#ff0000' },
      };
      doc.variableStore.addSet(
        identityKeyedVariableSet('draft-vars', 'draft', { brand }, [
          'draft-vars:brand' as VariableId,
        ]),
      );
      const bundle = createNativeSceneResourceBundle({
        schemaVersion: 1,
        fonts: [],
        images: [],
        variableSets: [
          { id: 'draft-vars', name: 'draft', variables: { brand } },
        ],
        variableModes: [],
        variableCollections: [],
        activeVariableModes: [],
      });

      // The dev harness refuses any bundle with a variable set outright. That is a harness
      // limitation, and the product must not inherit it.
      await expect(
        applyDraftCandidate({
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
      await applyDraftCandidate({
        doc,
        page,
        candidate: candidate({
          operations: [
            insertRoot('draft:root'),
            {
              kind: 'createVariableSet' as const,
              set: { id: 'draft-generated', name: 'generated' },
            },
            {
              kind: 'setVariable' as const,
              variable: {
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
        doc.variableStore.getVariableAtPath('draft-generated', 'brand'),
      ).toMatchObject({ kind: 'Found' });
      expect(doc.undo.undoStackLength).toBe(1);
    } finally {
      await doc.destroy();
    }
  });
});
