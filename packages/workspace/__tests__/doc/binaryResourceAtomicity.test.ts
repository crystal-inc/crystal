import { spawnSync } from 'node:child_process';
import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { createNativeSceneResourceBundle } from '@repo/engine/serialization';
import {
  WorkspaceDoc,
  applyCandidateOperations,
  atomicWithBinaryResources,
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

describe('atomicWithBinaryResources', () => {
  it('keeps non-empty binary bodies out of the development deep-freeze walk', () => {
    const replay = (statement: string) =>
      spawnSync(process.execPath, ['--input-type=module', '-e', statement], {
        cwd: process.cwd(),
        env: { ...process.env, NODE_ENV: 'development' },
        encoding: 'utf8',
      });
    const nested = replay(
      "import * as Y from 'yjs'; const doc=new Y.Doc(); doc.getMap('root').set('font',{bytes:new Uint8Array([1,2,3])});",
    );
    const direct = replay(
      "import * as Y from 'yjs'; const doc=new Y.Doc(); doc.getMap('root').set('font',new Uint8Array([1,2,3])); Y.encodeStateAsUpdate(doc);",
    );

    expect(nested.status).toBe(1);
    expect(nested.stderr).toContain(
      'Cannot freeze array buffer views with elements',
    );
    expect(direct.status).toBe(0);
  });

  it('persists font bodies as direct Yjs binary values outside metadata', async () => {
    const doc = await WorkspaceDoc.createEphemeral({
      workspaceId: `font-body-layout-${crypto.randomUUID()}`,
    });
    try {
      const bytes = new Uint8Array([0, 1, 0, 0, 31]);
      doc.addFont({
        id: 'inter-400-normal',
        family: 'Inter',
        weight: 400,
        italic: false,
        bytes,
      });
      doc.addFont({
        id: 'inter-700-normal',
        family: 'Inter',
        weight: 700,
        italic: false,
        bytes,
      });

      const bodies = doc.ydoc.getMap<Uint8Array>('fontBodies');
      const fonts = doc.ydoc.getMap<{ bodyKey: string; bytes?: Uint8Array }>(
        'fonts',
      );
      expect(bodies.size).toBe(2);
      expect(
        new Set([...fonts.values()].map(({ bodyKey }) => bodyKey)).size,
      ).toBe(2);
      expect(
        [...fonts.values()].every(({ bytes }) => bytes === undefined),
      ).toBe(true);
      expect(() => Y.encodeStateAsUpdate(doc.ydoc)).not.toThrow();
      const reopened = await WorkspaceDoc.createEphemeralFromSnapshot(
        doc.captureSnapshot(),
      );
      try {
        expect(reopened.getFonts()).toEqual(doc.getFonts());
        expect(reopened.ydoc.getMap<Uint8Array>('fontBodies').size).toBe(2);
      } finally {
        await reopened.destroy();
      }
    } finally {
      await doc.destroy();
    }
  });
  it('refuses direct staging outside an active atomic before writing resources', async () => {
    const doc = await WorkspaceDoc.createEphemeral({
      workspaceId: `binary-resource-unowned-${crypto.randomUUID()}`,
    });
    try {
      expect(() =>
        doc.stageBinaryResourcesForAtomic({
          fonts: [
            {
              id: 'unowned-font',
              family: 'Unowned Sans',
              weight: 400,
              italic: false,
              bytes: new Uint8Array([0, 1, 0, 0, 50]),
            },
          ],
          images: [
            {
              id: 'c'.repeat(40),
              bytes: new Uint8Array([137, 80, 78, 71, 50]),
            },
          ],
        }),
      ).toThrow(/active atomic action/);

      expect(doc.getFont('unowned-font')).toBeNull();
      expect(doc.getImage('c'.repeat(40))).toBeNull();
      expect(doc.undo.undoStackLength).toBe(0);
    } finally {
      await doc.destroy();
    }
  });

  it('restores the state before the outermost staging when nested stages touch the same ids', async () => {
    const doc = await WorkspaceDoc.createEphemeral({
      workspaceId: `binary-resource-nested-${crypto.randomUUID()}`,
    });
    try {
      const existingFontId = 'nested-existing-font';
      const newFontId = 'nested-new-font';
      const existingImageId = 'a'.repeat(40);
      const newImageId = 'b'.repeat(40);
      const originalFont = {
        id: existingFontId,
        family: 'Original Serif',
        weight: 300,
        italic: false,
        bytes: new Uint8Array([0, 1, 0, 0, 10]),
      };
      const originalImage = new Uint8Array([10, 11, 12]);
      doc.addFont(originalFont);
      doc.addImage(existingImageId, originalImage);
      doc.undo.clear();

      const outerFonts = [
        {
          id: existingFontId,
          family: 'Outer Sans',
          weight: 400,
          italic: false,
          bytes: new Uint8Array([0, 1, 0, 0, 20]),
        },
        {
          id: newFontId,
          family: 'Outer New Sans',
          weight: 400,
          italic: false,
          bytes: new Uint8Array([0, 1, 0, 0, 21]),
        },
      ];
      const outerImages = [
        { id: existingImageId, bytes: new Uint8Array([20, 21, 22]) },
        { id: newImageId, bytes: new Uint8Array([23, 24, 25]) },
      ];
      const innerFonts = outerFonts.map((font, index) => ({
        ...font,
        family: `Inner Sans ${index}`,
        weight: 700,
        italic: true,
        bytes: new Uint8Array([79, 84, 84, 79, 30 + index]),
      }));
      const innerImages = outerImages.map((image, index) => ({
        id: image.id,
        bytes: new Uint8Array([30 + index, 31 + index, 32 + index]),
      }));

      await expect(
        atomicWithBinaryResources(
          doc,
          'Outer resources',
          { fonts: outerFonts, images: outerImages },
          async () => {
            expect(doc.getFont(existingFontId)).toEqual(outerFonts[0]);
            expect(doc.getImage(existingImageId)).toEqual(
              outerImages[0]!.bytes,
            );

            await atomicWithBinaryResources(
              doc,
              'Inner resources',
              { fonts: innerFonts, images: innerImages },
              () => {
                expect(doc.getFont(existingFontId)).toEqual(innerFonts[0]);
                expect(doc.getImage(existingImageId)).toEqual(
                  innerImages[0]!.bytes,
                );
              },
            );

            throw new Error('reject outer staging');
          },
        ),
      ).rejects.toThrow('reject outer staging');

      expect(doc.getFont(existingFontId)).toEqual(originalFont);
      expect(doc.getFont(newFontId)).toBeNull();
      expect(doc.getImage(existingImageId)).toEqual(originalImage);
      expect(doc.getImage(newImageId)).toBeNull();
      expect(doc.undo.undoStackLength).toBe(0);
    } finally {
      await doc.destroy();
    }
  });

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
        snapshot: { schemaVersion: 4, nodes: [], rootIds: [] },
        resources: createNativeSceneResourceBundle({
          schemaVersion: 2,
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
          tokenSets: [],
          themes: [],
          themeGroups: [],
          activeThemes: [],
        }),
      });
      const operations = parseCandidateOperations([
        insertRoot('draft:first', 0),
        insertRoot('draft:second', 120),
      ]);

      await expect(
        atomicWithBinaryResources(
          doc,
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

  it('restores staged resources and scene writes when atomic commit cleanup fails', async () => {
    const doc = await WorkspaceDoc.createEphemeral({
      workspaceId: `binary-resource-commit-${crypto.randomUUID()}`,
    });
    const removeTrackedOrigin = doc.undo.removeTrackedOrigin.bind(doc.undo);
    let injected = false;
    const removeSpy = vi
      .spyOn(doc.undo, 'removeTrackedOrigin')
      .mockImplementation((origin) => {
        if (!injected) {
          injected = true;
          throw new Error('commit cleanup failed');
        }
        removeTrackedOrigin(origin);
      });
    try {
      const page = doc.getPages()[0]!;
      const imageId = 'f'.repeat(40);
      const fontId = 'commit-font';

      await expect(
        atomicWithBinaryResources(
          doc,
          'Commit resources',
          {
            fonts: [
              {
                id: fontId,
                family: 'Commit Sans',
                weight: 400,
                italic: false,
                bytes: new Uint8Array([0, 1, 0, 0, 40]),
              },
            ],
            images: [
              { id: imageId, bytes: new Uint8Array([137, 80, 78, 71, 40]) },
            ],
          },
          () => page.sceneGraph.addNode(insertRoot('commit-root', 0).node),
        ),
      ).rejects.toThrow('commit cleanup failed');

      expect(page.sceneGraph.getNode('commit-root')).toBeUndefined();
      expect(doc.getFont(fontId)).toBeNull();
      expect(doc.getImage(imageId)).toBeNull();
      expect(doc.undo.undoStackLength).toBe(0);
    } finally {
      removeSpy.mockRestore();
      await doc.destroy();
    }
  });
});
