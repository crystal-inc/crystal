import { redPixelPng } from '@repo/engine/testing';
import { expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { parse, unpack } from '@repo/crystal-format';
import { WorkspaceDoc } from '@repo/workspace';
import { exportCrystalDocument } from '@/features/crystal-file/exportCrystal';
import { createEditorSpace } from '@/features/editor/core/editor-space/editorSpace';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
import { mainCanvasSession } from '@/features/editor/core/workspace/currentMainCanvasSession';
import { save } from '../../_setup/clientHost';

it('embeds a loaded canvas image only for its live document, including when another document has the same ID', async () => {
  const owner = await WorkspaceDoc.createEphemeral({
    workspaceId: 'same',
    imageStore: null,
  });
  const other = await WorkspaceDoc.createEphemeral({
    workspaceId: 'same',
    imageStore: null,
  });
  const src = 'blob:https://editor.test/photo';
  const pixels = redPixelPng();
  for (const doc of [owner, other]) {
    doc.getPages()[0]!.sceneGraph.addNode({
      ...createNode('image', { image: { src, fit: 'fill' } }),
      id: 'photo',
    });
  }
  const view = createPageCanvasSession(
    owner,
    owner.getPages()[0]!,
    {
      viewId: 'photo',
      paneId: 'main',
      resource: { kind: 'canvas', key: owner.id },
    },
    () => true,
  );
  const space = createEditorSpace();
  const unregister = space.register(view.session.content);
  const unpublish = mainCanvasSession.publish({ session: view.session, space });
  const detach = view.session.attachRenderer(
    {
      id: 'photo',
      getLoadedImageBytes: (key) => (key === src ? pixels : undefined),
      beginReset: async () => {},
      endReset() {},
      resync() {},
      settleApplied: async () => true,
    },
    null,
  );
  async function exportPicture(doc: WorkspaceDoc) {
    save.mockResolvedValueOnce('saved');
    expect(await exportCrystalDocument(doc, 'Picture')).toBe('saved');
    const bytes = save.mock.lastCall?.[0];
    if (!(bytes instanceof Uint8Array)) throw new Error('Expected an archive');
    const result = unpack(bytes);
    if (!result.ok) throw new Error(result.error);
    const parsed = parse(result.bundle.text, { mode: 'strict' });
    return {
      key: parsed.doc.nodes.get('photo')?.attrs.src,
      images: result.bundle.images,
    };
  }
  try {
    const current = await exportPicture(owner);
    expect(typeof current.key).toBe('string');
    expect(current.images.get(String(current.key))).toEqual(pixels);
    expect(
      owner.getPages()[0]!.sceneGraph.getNode('photo')?.components.image?.src,
    ).toBe(src);
    const foreign = await exportPicture(other);
    expect(foreign.key).toBe(src);
    expect(foreign.images.size).toBe(0);
    detach();
    expect((await exportPicture(owner)).images.size).toBe(0);
  } finally {
    detach();
    unpublish();
    unregister();
    view.close();
    await Promise.all([owner.destroy(), other.destroy()]);
    save.mockClear();
  }
});
