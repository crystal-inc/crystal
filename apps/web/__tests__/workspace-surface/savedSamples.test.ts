import { describe, it, expect } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createNode } from '@repo/engine/nodes';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { createSavedSamples, SAMPLES_PAGE_NAME, visiblePages } from '../../src/features/workspace-surface/savedSamples';

async function setup() {
  const doc = await WorkspaceTesting.open({ workspaceId: `ss-${Math.random()}` });
  const page = doc.getPages()[0]!;
  useActivePageStore.getState().setActivePageId(page.id);
  const g = page.sceneGraph;
  const frame = createNode('frame', { transform: { x: 40, y: 80, width: 200, height: 120 } });
  frame.name = 'Card';
  g.addNode(frame, null);
  g.addNode(createNode('text'), frame.id);
  g.addNode(createNode('rect'), frame.id);
  return { doc, frameId: frame.id, page };
}

describe('savedSamples', () => {
  it('save clones the selection onto a lazily-created hidden __samples__ page', async () => {
    const { doc, frameId } = await setup();
    const ss = createSavedSamples(doc);
    const meta = await ss.save(frameId);
    expect(meta).not.toBeNull();
    expect(meta!.name).toBe('Card');
    const samplesPage = doc.getPages().find((p) => p.name === SAMPLES_PAGE_NAME);
    expect(samplesPage).toBeDefined();
    const roots = samplesPage!.sceneGraph.getRootIds();
    expect(roots).toHaveLength(1);
    const cloneRoot = samplesPage!.sceneGraph.getNode(roots[0]!)!;
    expect(cloneRoot.components.transform).toMatchObject({ x: 40, y: 80, width: 200, height: 120 });
    expect(samplesPage!.sceneGraph.getChildIds(roots[0]!)).toHaveLength(2);
  });

  it('keeps the instance marker but strips component/componentSet from the clone', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: `ss-${Math.random()}` });
    const page = doc.getPages()[0]!;
    useActivePageStore.getState().setActivePageId(page.id);
    const g = page.sceneGraph;
    const frame = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100 } });
    frame.name = 'Btn';
    // Instance pointing at a variant that lives elsewhere on the page — its
    // content is rendered by InstanceRenderer from the live variant, so the
    // marker is KEPT (stripping it dropped the instance's visible content).
    frame.components.instance = { mainComponentId: 'orig-comp', activeVariantId: 'orig-variant' };
    frame.components.componentSet = { property: 'state' } as never;
    g.addNode(frame, null);
    g.addNode(createNode('text'), frame.id);

    const ss = createSavedSamples(doc);
    const meta = await ss.save(frame.id);
    const samplesPage = doc.getPages().find((p) => p.name === SAMPLES_PAGE_NAME)!;
    const cloneRoot = samplesPage.sceneGraph.getNode(meta!.id)!;
    expect(cloneRoot.components.instance).toMatchObject({ activeVariantId: 'orig-variant' });
    expect(cloneRoot.components.componentSet).toBeUndefined();
    expect(samplesPage.sceneGraph.getChildIds(meta!.id)).toHaveLength(1);

    // instantiate keeps the instance marker too (covers any sample path)
    const newId = await ss.instantiate(meta!.id);
    expect(page.sceneGraph.getNode(newId!)!.components.instance).toMatchObject({
      activeVariantId: 'orig-variant',
    });
  });

  it('list returns the samples page roots; delete removes one', async () => {
    const { doc, frameId } = await setup();
    const ss = createSavedSamples(doc);
    const meta = await ss.save(frameId);
    expect(await ss.list()).toEqual([{ id: meta!.id, name: 'Card' }]);
    await ss.delete(meta!.id);
    expect(await ss.list()).toEqual([]);
  });

  it('instantiate clones onto the ACTIVE page at the original position (new root id)', async () => {
    const { doc, frameId, page } = await setup();
    const ss = createSavedSamples(doc);
    const meta = await ss.save(frameId);
    const before = page.sceneGraph.getRootIds().length;
    const newId = await ss.instantiate(meta!.id);
    expect(newId).not.toBeNull();
    expect(newId).not.toBe(meta!.id);
    expect(page.sceneGraph.getRootIds().length).toBe(before + 1);
    const inst = page.sceneGraph.getNode(newId!)!;
    expect(inst.components.transform).toMatchObject({ x: 40, y: 80 });
    expect(page.sceneGraph.getChildIds(newId!)).toHaveLength(2);
  });

  it('save returns null for a missing node', async () => {
    const { doc } = await setup();
    expect(await createSavedSamples(doc).save('nope')).toBeNull();
  });

  it('visiblePages excludes the samples page', async () => {
    const { doc, frameId } = await setup();
    await createSavedSamples(doc).save(frameId);
    expect(doc.getPages().some((p) => p.name === SAMPLES_PAGE_NAME)).toBe(true);
    expect(visiblePages(doc).some((p) => p.name === SAMPLES_PAGE_NAME)).toBe(false);
  });

  it('surface reads.getPages excludes the samples page', async () => {
    const { doc, frameId } = await setup();
    await createSavedSamples(doc).save(frameId);
    const { createPageReads } = await import('../../src/features/workspace-surface/reads/page');
    const pages = await createPageReads(doc).getPages();
    expect(pages.some((p) => p.name === SAMPLES_PAGE_NAME)).toBe(false);
  });
});
