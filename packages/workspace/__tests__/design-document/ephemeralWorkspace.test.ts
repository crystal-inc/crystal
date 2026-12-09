import { createNode } from '@repo/engine/nodes';
import { describe, expect, it } from 'vitest';
import { WorkspaceDoc } from '../../src';

describe('ephemeral workspace documents', () => {
  it('bootstraps independent ephemeral documents, even for the same ID across a destroy and reopen', async () => {
    const workspaceId = 'same-ephemeral-id';
    const [first, second] = await Promise.all([
      WorkspaceDoc.createEphemeral({ workspaceId }),
      WorkspaceDoc.createEphemeral({ workspaceId }),
    ]);
    try {
      expect(first).not.toBe(second);
      for (const doc of [first, second]) {
        expect(doc.hasPersistence()).toBe(false);
        expect(doc.getPages()).toHaveLength(1);
        expect(doc.undo.undoStackLength).toBe(0);
      }

      await first.destroy();
      await first.destroy();
      const reopened = await WorkspaceDoc.createEphemeral({ workspaceId });
      try {
        expect(reopened).not.toBe(first);
        expect(reopened).not.toBe(second);
        expect(reopened.getPages()).toHaveLength(1);
      } finally {
        await reopened.destroy();
      }
    } finally {
      await first.destroy();
      await second.destroy();
    }
  });

  it('owns image and font byte copies and keeps them after a real scene undo', async () => {
    const doc = await WorkspaceDoc.createEphemeral({
      workspaceId: 'ephemeral-resources',
    });
    try {
      const fontBytes = new Uint8Array([1, 2, 3, 4]);
      const imageBytes = new Uint8Array([9, 8, 7]);
      const font = {
        id: 'font-1',
        family: 'Inter',
        weight: 400,
        italic: false,
      };
      const scene = doc.getPages()[0]!.sceneGraph;
      const rect = createNode('rect');

      expect(doc.getFont('missing')).toBeNull();
      await doc.atomic('Add node and register its resources', () => {
        scene.addNode(rect);
        doc.addFont({ ...font, bytes: fontBytes });
        doc.addImage('img-1', imageBytes);
      });

      const readFont = doc.getFont(font.id);
      expect(readFont).toEqual({
        ...font,
        bytes: new Uint8Array([1, 2, 3, 4]),
      });
      fontBytes[0] = 99;
      readFont!.bytes[1] = 99;
      expect(doc.getFont(font.id)?.bytes).toEqual(new Uint8Array([1, 2, 3, 4]));
      expect(doc.getFonts()).toEqual([expect.objectContaining(font)]);

      imageBytes[0] = 0;
      const readImage = doc.getImage('img-1');
      expect(readImage).toEqual(new Uint8Array([9, 8, 7]));
      readImage![2] = 0;
      expect(doc.getImage('img-1')).toEqual(new Uint8Array([9, 8, 7]));

      expect(scene.getNode(rect.id)).toBeDefined();
      doc.undo.undo();
      expect(scene.getNode(rect.id)).toBeUndefined();
      expect(doc.getFont(font.id)?.bytes).toEqual(new Uint8Array([1, 2, 3, 4]));
      expect(doc.getImage('img-1')).toEqual(new Uint8Array([9, 8, 7]));
    } finally {
      await doc.destroy();
    }
  });
});
