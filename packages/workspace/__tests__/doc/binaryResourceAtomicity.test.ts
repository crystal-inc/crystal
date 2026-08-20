import { describe, expect, it } from 'vitest';
import { createNativeSceneResourceBundle } from '@repo/engine/serialization';
import {
  WorkspaceDoc,
  applyCandidateOperations,
  createCandidateImmutableResourceContext,
  parseCandidateOperations,
} from '../../src';

const appearance = {
  opacity: 1,
  visible: true,
  locked: false,
  blendMode: 'normal' as const,
};

function insertRoot(id: string, x: number) {
  return {
    kind: 'insertNode' as const,
    node: {
      id,
      type: 'frame' as const,
      name: id,
      parentId: null,
      components: {
        transform: { x, y: 0, width: 100, height: 100, rotation: 0 },
        appearance: { ...appearance },
      },
    },
  };
}

describe('WorkspaceDoc.atomicWithBinaryResources', () => {
  it('restores resources and scene writes when candidate execution fails partway', async () => {
    const doc = await WorkspaceDoc.createEphemeral({
      workspaceId: `binary-resource-atomicity-${crypto.randomUUID()}`,
    });
    try {
      const page = doc.getPages()[0]!;
      const overwrittenImageId = 'd'.repeat(40);
      const newImageId = 'e'.repeat(40);
      const overwrittenFontId = 'shared-font';
      const newFontId = 'new-font';
      const existingFont = {
        id: overwrittenFontId,
        family: 'Existing Serif',
        weight: 300,
        italic: false,
        bytes: new Uint8Array([0, 1, 0, 0, 1]),
      };
      const existingImage = new Uint8Array([9, 8, 7]);
      doc.addFont(existingFont);
      doc.addImage(overwrittenImageId, existingImage);
      doc.undo.clear();

      const fonts = [
        {
          id: overwrittenFontId,
          family: 'Replacement Sans',
          weight: 700,
          italic: true,
          bytes: new Uint8Array([79, 84, 84, 79, 2]),
        },
        {
          id: newFontId,
          family: 'New Sans',
          weight: 400,
          italic: false,
          bytes: new Uint8Array([0, 1, 0, 0, 3]),
        },
      ];
      const images = [
        {
          id: overwrittenImageId,
          bytes: new Uint8Array([137, 80, 78, 71, 4]),
        },
        { id: newImageId, bytes: new Uint8Array([137, 80, 78, 71, 5]) },
      ];
      const resources = createCandidateImmutableResourceContext({
        snapshot: { schemaVersion: 3, nodes: [], rootIds: [] },
        resources: createNativeSceneResourceBundle({
          schemaVersion: 1,
          fonts: fonts.map((font) => ({
            id: font.id,
            family: font.family,
            weight: font.weight,
            style: font.italic ? ('italic' as const) : ('normal' as const),
            bytes: Array.from(font.bytes),
          })),
          images: images.map((image) => ({
            id: image.id,
            mimeType: 'image/png' as const,
            width: 1,
            height: 1,
            bytes: Array.from(image.bytes),
          })),
          variableSets: [],
          variableModes: [],
          variableCollections: [],
          activeVariableModes: [],
        }),
      });
      const operations = parseCandidateOperations([
        insertRoot('draft:first', 0),
        insertRoot('draft:second', 120),
      ]);

      await expect(
        doc.atomicWithBinaryResources(
          'Apply draft candidate',
          { fonts, images },
          async () => {
            const result = await applyCandidateOperations(
              { workspace: doc, page, operations, resources },
              {
                afterTargetOperationApplied(operationIndex) {
                  if (operationIndex === 0) {
                    throw new Error('fail after the first target write');
                  }
                },
              },
            );
            if (!result.ok) throw new Error(result.diagnostics[0]!.message);
          },
        ),
      ).rejects.toThrow('fail after the first target write');

      expect(page.sceneGraph.getNode('draft:first')).toBeUndefined();
      expect(page.sceneGraph.getNode('draft:second')).toBeUndefined();
      expect(doc.getFont(overwrittenFontId)).toEqual(existingFont);
      expect(doc.getFont(newFontId)).toBeNull();
      expect(doc.getImage(overwrittenImageId)).toEqual(existingImage);
      expect(doc.getImage(newImageId)).toBeNull();
      expect(doc.undo.undoStackLength).toBe(0);
    } finally {
      await doc.destroy();
    }
  });
});
