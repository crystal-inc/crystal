import { expect, it } from 'vitest';
import { createInstanceNode, createNode } from '@repo/engine/nodes';
import { componentLayerId } from '@repo/engine/scene';
import { computeImageHash, base64ToBytes } from '@repo/shared';
import { WorkspaceDoc } from '@repo/workspace';
import { WebWorkspacePreviewRenderer } from '@/features/workspace-preview/generation/WebWorkspacePreviewRenderer';

it.each(['direct', 'nested'] as const)(
  'paints an inherited background image from another page into a %s instance preview',
  async (kind) => {
    const bytes = base64ToBytes(
      'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGP4z8DAwPAfAAcAAf9+CLHQAAAAAElFTkSuQmCC',
    );
    const key = computeImageHash(bytes);
    const doc = await WorkspaceDoc.createEphemeral({
      workspaceId: 'preview-variant-photo',
      backend: 'yjs',
    });
    const renderer = new WebWorkspacePreviewRenderer(undefined, {
      width: 128,
      height: 64,
    });
    try {
      doc.addImage(key, bytes);
      const source = doc.getPages()[0]!.sceneGraph;
      const variant = createNode('frame', {
        transform: { width: 128, height: 64 },
        componentVariant: { coordinates: {} },
        fills: {
          fills: [
            {
              paint: { type: 'image', imageHash: key, scaleMode: 'fill' },
              opacity: 1,
              visible: true,
            },
          ],
        },
      });
      const set = createNode('frame', {
        componentSet: { defaultVariantId: variant.id, variantAxes: [] },
      });
      source.addNode(set);
      source.addNode(variant, set.id);
      const page = doc.getPage(doc.addPage('Instances'))!;
      const photo = createInstanceNode({
        componentSetId: set.id,
        variantId: variant.id,
        transform: variant.components.transform,
      });
      if (kind === 'nested') {
        const wrapperVariant = createNode('frame', {
          transform: variant.components.transform,
          componentVariant: { coordinates: {} },
        });
        const wrapperSet = createNode('frame', {
          componentSet: {
            defaultVariantId: wrapperVariant.id,
            variantAxes: [],
          },
        });
        source.addNode(wrapperSet);
        source.addNode(wrapperVariant, wrapperSet.id);
        photo.components.componentLayer = { id: componentLayerId('photo') };
        source.addNode(photo, wrapperVariant.id);
        page.sceneGraph.addNode(
          createInstanceNode({
            componentSetId: wrapperSet.id,
            variantId: wrapperVariant.id,
            transform: wrapperVariant.components.transform,
          }),
        );
      } else {
        page.sceneGraph.addNode(photo);
      }
      const preview = await renderer.render({
        snapshot: await doc.captureEmbeddedSnapshot(),
        pageId: page.id,
        width: 128,
        height: 64,
        fillRatio: 1,
        maxScale: 1,
        background: '#ffffff',
        format: 'png',
      });
      // Make the same page the card target. A borrowed render must
      // resolve the same cross-page image without an embedded clone.
      doc.reorderPages([
        page.id,
        ...doc
          .getUserPages()
          .map((p) => p.id)
          .filter((id) => id !== page.id),
      ]);
      const live = await renderer.render({
        snapshot: {
          document: doc,
          workspaceId: doc.id,
          revision: doc.getRevision(),
        },
        width: 128,
        height: 64,
        fillRatio: 1,
        maxScale: 1,
        background: '#ffffff',
        format: 'png',
      });
      expect(live.bytes).toEqual(preview.bytes);
      const bitmap = await createImageBitmap(
        new Blob([new Uint8Array(preview.bytes)], { type: 'image/png' }),
      );
      const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext(
        '2d',
      )!;
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();
      const red = ctx.getImageData(16, 32, 1, 1).data;
      const blue = ctx.getImageData(112, 32, 1, 1).data;
      expect(red[0]! - red[2]!).toBeGreaterThan(128);
      expect(blue[2]! - blue[0]!).toBeGreaterThan(128);
    } finally {
      await renderer.destroy();
      await doc.destroy();
    }
  },
);
