import { describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { convertWebLayers } from '@/features/web-import/convert';
import { addWebImportToTarget } from '@/features/web-import/core/addWebImportToTarget';
import { sampleTree } from '../convert/fixtures/sampleTree';

describe('addWebImportToTarget', () => {
  it('inserts every converted node under the target page (parents-first)', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'add-web-import-1' });
    const page = doc.getPages()[0]!;
    const result = await convertWebLayers(sampleTree);

    await addWebImportToTarget(result, { doc, pageId: page.id });

    // Every converted node must be present in the scene graph.
    for (const node of result.nodes) {
      expect(page.sceneGraph.getNode(node.id)).toBeDefined();
    }
    // The root node is parented at the document root.
    expect(page.sceneGraph.getRootIds()).toContain(result.rootIds[0]);
  });

  it('lands the whole import as ONE undo step', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'add-web-import-undo' });
    const page = doc.getPages()[0]!;
    const result = await convertWebLayers(sampleTree);
    expect(result.nodes.length).toBeGreaterThan(1);

    const rootIdsBefore = [...page.sceneGraph.getRootIds()];

    await addWebImportToTarget(result, { doc, pageId: page.id });
    for (const node of result.nodes) {
      expect(page.sceneGraph.getNode(node.id)).toBeDefined();
    }

    // A single undo reverts the entire import.
    doc.undo.undo();

    for (const node of result.nodes) {
      expect(page.sceneGraph.getNode(node.id)).toBeUndefined();
    }
    expect([...page.sceneGraph.getRootIds()]).toEqual(rootIdsBefore);
  });

  it("preserves a text node's Y.XmlFragment across the cross-doc insert", async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'add-web-import-text' });
    const page = doc.getPages()[0]!;
    const result = await convertWebLayers(sampleTree);

    // The fixture has one text node carrying "Hello world".
    const textSource = result.nodes.find((n) => n.type === 'text');
    expect(textSource).toBeDefined();

    await addWebImportToTarget(result, { doc, pageId: page.id });

    const inserted = page.sceneGraph.getNode(textSource!.id);
    const fragment = inserted?.components.text?.doc;
    expect(fragment).toBeDefined();
    // The fragment now lives under the workspace Y.Doc; its serialized content
    // must still carry the captured characters.
    expect(fragment!.toString()).toContain('Hello world');
  });

  it('reparents root nodes under an explicit parentId when provided', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'add-web-import-parent' });
    const page = doc.getPages()[0]!;

    // A pre-existing frame to host the import.
    const { createNode } = await import('@repo/engine/nodes');
    const host = createNode('frame');
    await doc.atomic('seed host', () => {
      page.sceneGraph.addNode(host, null);
    });

    const result = await convertWebLayers(sampleTree);
    await addWebImportToTarget(result, { doc, pageId: page.id, parentId: host.id });

    const importedRoot = page.sceneGraph.getNode(result.rootIds[0]!);
    expect(importedRoot?.parentId).toBe(host.id);
  });
});
