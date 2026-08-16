import { describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { createNativeSceneResourceBundle } from '@repo/engine/serialization';
import type { Variable, VariableId } from '@repo/engine/variables';
import { identityKeyedVariableSet, type WorkspaceDoc } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { applyDraftCandidate } from '@/features/live-draft/applyDraftCandidate';
import type { LiveDraftCandidateV1 } from '@/features/live-draft/liveDraftRun';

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
    operations: [insertRoot('draft:root'), insertChild('draft:child', 'draft:root')],
    snapshot: { schemaVersion: 3, nodes: [], rootIds: [] },
    resources: EMPTY_BUNDLE,
    ...overrides,
  };
}

async function openDoc(): Promise<WorkspaceDoc> {
  return WorkspaceTesting.open({
    workspaceId: `live-draft-${crypto.randomUUID()}`,
  });
}

/**
 * An existing root wide enough that a re-derived placement (the dev harness's "right edge plus a
 * gap" rule) and the origin are both far from the `placementX` these tests pass.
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
        placementX: 900,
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
        placementX: 900,
      });

      expect(rootIds).toEqual(['draft:root']);
      expect(page.sceneGraph.getNode('draft:root')?.components.transform.x).toBe(
        900,
      );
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
        placementX: 1_500,
      });

      // 220 is the existing root's right edge, 300 what the dev harness's gap rule would give,
      // 10 the candidate's own x. All three are wrong answers to "where did the slots stand?".
      expect(page.sceneGraph.getNode('draft:root')?.components.transform.x).toBe(
        1_500,
      );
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
        placementX: 700,
      });

      const transform = page.sceneGraph.getNode('draft:root')?.components
        .transform;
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
        placementX: 700,
      });

      expect(rootIds).toEqual(['draft:root', 'draft:second']);
      expect(page.sceneGraph.getNode('draft:root')?.components.transform.x).toBe(
        700,
      );
      // 300 - 10 = 290 further along, so the design keeps its own internal spacing.
      expect(
        page.sceneGraph.getNode('draft:second')?.components.transform.x,
      ).toBe(990);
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
            bytes: [70, 48, 4, 0],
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
        placementX: 0,
      });

      expect(doc.getFont('draft-inter-400-normal')).toEqual({
        id: 'draft-inter-400-normal',
        family: 'Inter',
        weight: 400,
        italic: false,
        bytes: new Uint8Array([70, 48, 4, 0]),
      });
      expect(doc.getImage(imageId)).toEqual(new Uint8Array([137, 80, 78, 71]));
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
          placementX: 0,
        }),
      ).rejects.toThrow('Duplicate node id "draft:root"');

      expect(page.sceneGraph.getNode('draft:root')).toBeUndefined();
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
        variableSets: [{ id: 'draft-vars', name: 'draft', variables: { brand } }],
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
          placementX: 0,
        }),
      ).resolves.toEqual(['draft:root']);
    } finally {
      await doc.destroy();
    }
  });
});
