import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  WorkspaceActionRunner,
  WorkspaceDoc,
  propagateValueSources,
  selectTokenTheme,
} from '@repo/workspace';
import { parseTokenId } from '@repo/engine/tokens';
import { componentLayerId, resolveSceneTarget } from '@repo/engine/scene';
import { computeImageHash } from '@repo/shared';
import { populateModernBench } from '@/features/editor/bench/modern/populateModernBench';

const docs: WorkspaceDoc[] = [];
const imageBytes = new Uint8Array(
  readFileSync(
    new URL('../../../src/assets/img/sample-profile.jpg', import.meta.url),
  ),
);
const imageId = computeImageHash(imageBytes);
const resources = { images: [{ id: imageId, bytes: imageBytes }], fonts: [] };

afterEach(async () => {
  await Promise.all(docs.splice(0).map((doc) => doc.destroy()));
});

async function fixture() {
  const doc = await WorkspaceTesting.open({
    workspaceId: `modern-test-${docs.length}`,
  });
  docs.push(doc);
  await populateModernBench(doc, 'modern-1k', resources);
  return {
    doc,
    graph: doc.getPages()[0]!.sceneGraph,
    pageId: doc.getPages()[0]!.id,
  };
}

describe('modern editable benchmark', () => {
  it('contains real assets, bindings, nested instances and editable layouts at the advertised size', async () => {
    const { doc, graph } = await fixture();
    const nodes = [...graph.getAllNodes().values()];
    expect(nodes).toHaveLength(1000);
    expect(nodes.filter((n) => n.components.componentSet)).toHaveLength(10);
    expect(nodes.filter((n) => n.components.componentVariant)).toHaveLength(20);
    expect(nodes.filter((n) => n.components.instance)).toHaveLength(144);
    expect(nodes.filter((n) => n.type === 'image')).toHaveLength(126);
    expect(nodes.filter((n) => n.components.children?.flexLayout)).toHaveLength(
      126,
    );
    for (const node of nodes.filter((n) => n.type === 'image')) {
      expect(doc.getImage(node.components.image!.src)).toEqual(imageBytes);
    }
    expect(
      graph.getNode('modern-board-0-card-0')?.components.valueSources?.sources[
        'transform:width'
      ],
    ).toEqual({ source: '{card.width}' });
  });

  it('updates token consumers through the real indexed propagation and restores them with undo', async () => {
    const { doc, graph } = await fixture();
    const runner = new WorkspaceActionRunner(doc);
    const result = await runner.run('Edit benchmark width', (mutation) => {
      doc.tokenStore.setToken('modern-base', parseTokenId('modern-width'), {
        id: parseTokenId('modern-width'),
        setId: 'modern-base',
        name: 'size.base',
        path: 'size.base',
        type: 'sizing',
        value: { type: 'sizing', source: '300px' },
      });
      return propagateValueSources(doc, mutation, new Set(['size.base']));
    });
    expect(result.ok).toBe(true);
    expect(
      graph.getNode('modern-board-0-card-0')?.components.transform.width,
    ).toBe(300);
    expect(
      graph.getNode('modern-board-8-card-13')?.components.transform.width,
    ).toBe(300);
    expect(graph.getNode('modern-board-0')?.components.transform.width).toBe(
      1300,
    );
    await doc.undo.undoAsync();
    expect(
      graph.getNode('modern-board-0-card-0')?.components.transform.width,
    ).toBe(260);
  });

  it('switches theme values and keeps local component overrides independent of the master', async () => {
    const { doc, graph, pageId } = await fixture();
    const runner = new WorkspaceActionRunner(doc);
    const switched = await runner.run('Switch benchmark theme', (mutation) =>
      selectTokenTheme(doc, mutation, 'modern-scheme', 'modern-dark'),
    );
    expect(switched.ok).toBe(true);
    expect(
      graph.getNode('modern-board-0-card-0')?.components.fills?.fills[0]?.paint,
    ).toMatchObject({
      type: 'solid',
      color: {
        r: 0.12549019607843137,
        g: 0.1568627450980392,
        b: 0.2196078431372549,
      },
    });
    await doc.atomic('Change master opacity', () =>
      graph.updateComponent('modern-set-1-default-title', 'appearance', {
        opacity: 0.25,
      }),
    );
    const title = (index: number) =>
      resolveSceneTarget({
        pageId,
        graph,
        components: doc.componentIndex,
        target: {
          kind: 'instance-layer',
          instanceId: `modern-board-0-card-${index}-instance`,
          layerPath: [componentLayerId('modern-title')],
        },
      })?.node;
    expect(title(1)?.components.appearance.opacity).toBe(0.25);
    expect(title(11)?.components.appearance.opacity).toBe(0.6);
  });

  it('builds 100k authored nodes with the same first board and valid parent/component references', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'modern-full-100k',
    });
    docs.push(doc);
    const graph = doc.getPages()[0]!.sceneGraph;
    await populateModernBench(doc, 'modern-100k', resources, {
      onProgress: (progress) => expect(graph.getAllNodes().size).toBe(progress),
      yieldControl: () => new Promise<void>((resolve) => setImmediate(resolve)),
    });
    const nodes = graph.getAllNodes();
    expect(nodes.size).toBe(100000);
    expect(
      graph.getNode('modern-board-998-card-13-image')?.components.image?.src,
    ).toBe(imageId);
    expect(
      graph.getNode('modern-board-0-card-0')?.components.transform.width,
    ).toBe(260);
    for (const node of nodes.values()) {
      if (node.parentId) expect(nodes.has(node.parentId)).toBe(true);
      if (node.components.instance)
        expect(nodes.has(node.components.instance.variantId)).toBe(true);
    }
  }, 120_000);

  it('restores an edited workspace when a reset is cancelled, then can rebuild the baseline', async () => {
    const { doc, graph } = await fixture();
    await doc.atomic('Edit fixture', () =>
      graph.updateComponent('modern-board-0-card-0', 'transform', {
        width: 310,
      }),
    );
    const controller = new AbortController();
    await expect(
      populateModernBench(doc, 'modern-1k', resources, {
        reset: true,
        signal: controller.signal,
        onProgress: () => controller.abort(),
      }),
    ).rejects.toThrow();
    expect(graph.getAllNodes().size).toBe(1000);
    expect(
      graph.getNode('modern-board-0-card-0')?.components.transform.width,
    ).toBe(310);
    expect(doc.tokenStore.getSets().size).toBe(3);
    expect(doc.getImage(imageId)).toEqual(imageBytes);

    await populateModernBench(doc, 'modern-1k', resources, { reset: true });
    expect(graph.getAllNodes().size).toBe(1000);
    expect(
      graph.getNode('modern-board-0-card-0')?.components.transform.width,
    ).toBe(260);
    expect(doc.tokenThemeStore.getGroups().size).toBe(1);
  });

  it('rolls back nodes, tokens and staged images when initial construction is cancelled', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'modern-cancelled',
    });
    docs.push(doc);
    const controller = new AbortController();
    await expect(
      populateModernBench(doc, 'modern-1k', resources, {
        signal: controller.signal,
        onProgress: (count) => {
          if (count === 1000) controller.abort();
        },
      }),
    ).rejects.toThrow();
    expect(doc.getPages()[0]!.sceneGraph.getAllNodes().size).toBe(0);
    expect(doc.tokenStore.getSets().size).toBe(0);
    expect(doc.tokenThemeStore.getGroups().size).toBe(0);
    expect(doc.getImage(imageId)).toBeNull();
  });

  it('reopens behind a cancelled build without treating its partial graph as saved edits', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'modern-reopen' });
    docs.push(doc);
    const controller = new AbortController();
    let resume = () => {};
    let began = () => {};
    const started = new Promise<void>((resolve) => {
      began = resolve;
    });
    const paused = new Promise<void>((resolve) => {
      resume = resolve;
    });
    const first = populateModernBench(doc, 'modern-1k', resources, {
      signal: controller.signal,
      yieldControl: () => {
        began();
        return paused;
      },
    });
    const cancelled = expect(first).rejects.toThrow();
    await started;
    controller.abort();
    const reopened = populateModernBench(doc, 'modern-1k', resources, {
      reuseExisting: true,
    });
    resume();
    await cancelled;
    await expect(reopened).resolves.toBe('created');
    expect(doc.getPages()[0]!.sceneGraph.getAllNodes().size).toBe(1000);
    await expect(
      populateModernBench(doc, 'modern-1k', resources, { reuseExisting: true }),
    ).resolves.toBe('reused');
  });

  it('rebuilds a hydrated partial build while preserving edits to a completed scene', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'modern-interrupted',
    });
    docs.push(doc);
    const controller = new AbortController();
    let partial = doc.captureSnapshot();
    await expect(
      populateModernBench(doc, 'modern-1k', resources, {
        signal: controller.signal,
        onProgress: () => {
          partial = doc.captureSnapshot();
          controller.abort();
        },
      }),
    ).rejects.toThrow();
    const restored = await WorkspaceDoc.createEphemeralFromSnapshot(partial);
    docs.push(restored);
    expect(restored.getPages()[0]!.sceneGraph.getAllNodes().size).toBe(100);
    await expect(
      populateModernBench(restored, 'modern-1k', resources, {
        reuseExisting: true,
      }),
    ).resolves.toBe('created');
    const graph = restored.getPages()[0]!.sceneGraph;
    expect(graph.getAllNodes().size).toBe(1000);
    await restored.atomic('Edit benchmark', () =>
      graph.removeNode('modern-board-0-card-0-title'),
    );
    const complete = await WorkspaceDoc.createEphemeralFromSnapshot(
      restored.captureSnapshot(),
    );
    docs.push(complete);
    await expect(
      populateModernBench(complete, 'modern-1k', resources, {
        reuseExisting: true,
      }),
    ).resolves.toBe('reused');
    expect(complete.getPages()[0]!.sceneGraph.getAllNodes().size).toBe(999);
  });
});
