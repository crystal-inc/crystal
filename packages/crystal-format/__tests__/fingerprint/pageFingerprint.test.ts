import { afterEach, describe, expect, it } from 'vitest';
import { createInstanceNode, createNode } from '@repo/engine/nodes';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { pagePreviewBackground, type WorkspaceDoc } from '@repo/workspace';
import { workspacePageFingerprint, workspacePageFingerprints } from '../../src/fingerprint/pageFingerprint';

let doc: WorkspaceDoc;
afterEach(async () => {
  await doc?.destroy();
});

/** Three pages: A instances the set on B, C holds a plain rect and a bound rect only when asked. */
async function seed(): Promise<{ a: string; b: string; c: string }> {
  doc = await WorkspaceTesting.open({ workspaceId: 'fp' });
  const a = doc.getPages()[0]!.id;
  const b = doc.addPage('B');
  const c = doc.addPage('C');
  await doc.atomic('seed', () => {
    const set = createNode('frame', {
      transform: { x: 0, y: 0, width: 200, height: 100 },
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    });
    set.id = 'set';
    doc.getPage(b)!.sceneGraph.addNode(set, null);
    const variant = createNode('frame', {
      transform: { x: 20, y: 20, width: 160, height: 60 },
      componentVariant: { coordinates: {} },
    });
    variant.id = 'variant';
    doc.getPage(b)!.sceneGraph.addNode(variant, 'set');
    const label = createNode('rect', { transform: { x: 0, y: 0, width: 10, height: 10 } });
    label.id = 'label';
    doc.getPage(b)!.sceneGraph.addNode(label, 'variant');

    const instance = createInstanceNode({
      transform: { x: 0, y: 0, width: 160, height: 60, rotation: 0 },
      componentSetId: 'set',
      variantId: 'variant',
    });
    instance.id = 'instance';
    doc.getPage(a)!.sceneGraph.addNode(instance, null);

    const box = createNode('rect', { transform: { x: 0, y: 0, width: 40, height: 40 } });
    box.id = 'box';
    doc.getPage(c)!.sceneGraph.addNode(box, null);
  });
  return { a, b, c };
}

describe('workspacePageFingerprint', () => {
  it('is versioned and null for a missing page', async () => {
    const { a } = await seed();
    expect(workspacePageFingerprint(doc, a)).toMatch(/^pf1:[0-9a-f]{64}$/);
    expect(workspacePageFingerprint(doc, 'nope')).toBeNull();
  });

  it('edit on another page leaves the fingerprint unchanged', async () => {
    const { a, c } = await seed();
    const before = workspacePageFingerprint(doc, a);
    await doc.atomic('move', () => doc.getPage(c)!.sceneGraph.updateComponent('box', 'transform', { x: 1 }));
    expect(workspacePageFingerprint(doc, a)).toBe(before);
  });

  it('edit on the page changes it', async () => {
    const { c } = await seed();
    const before = workspacePageFingerprint(doc, c);
    await doc.atomic('move', () => doc.getPage(c)!.sceneGraph.updateComponent('box', 'transform', { x: 1 }));
    expect(workspacePageFingerprint(doc, c)).not.toBe(before);
  });

  it('rename does not change it', async () => {
    const { c } = await seed();
    const before = workspacePageFingerprint(doc, c);
    await doc.atomic('rename', () => doc.renamePage(c, 'Renamed'));
    expect(doc.getPage(c)!.name).toBe('Renamed');
    expect(workspacePageFingerprint(doc, c)).toBe(before);
  });

  it('editing a component set on page B changes page A that instances it', async () => {
    const { a, b } = await seed();
    const before = workspacePageFingerprint(doc, a);
    await doc.atomic('edit set', () => doc.getPage(b)!.sceneGraph.updateComponent('label', 'transform', { x: 5 }));
    expect(workspacePageFingerprint(doc, a)).not.toBe(before);
  });

  it('editing a component set on page B does not change page C without instances', async () => {
    const { b, c } = await seed();
    const before = workspacePageFingerprint(doc, c);
    await doc.atomic('edit set', () => doc.getPage(b)!.sceneGraph.updateComponent('label', 'transform', { x: 5 }));
    expect(workspacePageFingerprint(doc, c)).toBe(before);
  });

  it('token edit changes only pages with bindings', async () => {
    const { a, c } = await seed();
    await doc.atomic('tokens', () => {
      doc.tokenStore.addSet({ id: 'core', name: 'Core', tokens: {} });
      const [tokenId] = doc.tokenStore.allocateTokenIdentities(1);
      doc.tokenStore.setToken('core', tokenId!, {
        path: 'size.box',
        name: 'box',
        type: 'dimension',
        value: { type: 'dimension', source: '40' },
      });
      doc.getPage(c)!.sceneGraph.updateComponent('box', 'valueSources', {
        sources: { 'transform.width': { source: '{size.box}' } },
      });
    });
    const beforeA = workspacePageFingerprint(doc, a);
    const beforeC = workspacePageFingerprint(doc, c);
    await doc.atomic('token', () => {
      const [tokenId] = doc.tokenStore.allocateTokenIdentities(1);
      doc.tokenStore.setToken('core', tokenId!, {
        path: 'size.other',
        name: 'other',
        type: 'dimension',
        value: { type: 'dimension', source: '8' },
      });
    });
    expect(workspacePageFingerprint(doc, a)).toBe(beforeA);
    expect(workspacePageFingerprint(doc, c)).not.toBe(beforeC);
  });

  it('canvas background change changes it', async () => {
    const { c } = await seed();
    const before = workspacePageFingerprint(doc, c);
    await doc.atomic('background', () => doc.setPageCanvasBackground(c, { color: '#101010', pattern: 'plain' }));
    expect(workspacePageFingerprint(doc, c)).not.toBe(before);
  });

  it('fingerprints every page in one call, equal to one page at a time', async () => {
    const { a, b, c } = await seed();
    const all = workspacePageFingerprints(doc);
    expect([...all.keys()]).toEqual([a, b, c]);
    for (const id of [a, b, c]) expect(all.get(id)).toBe(workspacePageFingerprint(doc, id));
    expect([...workspacePageFingerprints(doc, [c, 'nope']).keys()]).toEqual([c]);
  });
});

describe('pagePreviewBackground', () => {
  it("is '#fafafa' when unset", () => {
    expect(pagePreviewBackground({ canvasBackground: null })).toBe('#fafafa');
    expect(pagePreviewBackground(undefined)).toBe('#fafafa');
    expect(pagePreviewBackground({ canvasBackground: { color: '#123456', pattern: 'dots' } })).toBe('#123456');
  });
});
