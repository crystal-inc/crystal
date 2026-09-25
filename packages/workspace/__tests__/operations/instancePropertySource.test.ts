import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { createTestNode } from '@repo/engine/testing';
import {
  canAcceptChildInGraph,
  setPlainTextOnYFragment,
} from '@repo/engine/nodes';
import {
  componentLayerId,
  getInstancePropertyOverride,
  resolveSceneTarget,
} from '@repo/engine/scene';
import { parseTokenId } from '@repo/engine/tokens';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import { WorkspaceTesting } from '../../src/testing';
import { WorkspaceActionRunner } from '../../src/mutations/WorkspaceActionRunner';
import { setPropertySource } from '../../src/operations/values/setPropertySource';
import { propagateValueSources } from '../../src/operations/values/propagateValueSources';

const WIDTH = {
  kind: 'component-field',
  component: 'transform',
  path: ['width'],
} as const;

const OPACITY = {
  kind: 'component-field',
  component: 'appearance',
  path: ['opacity'],
} as const;

const VISIBLE = {
  kind: 'component-field',
  component: 'appearance',
  path: ['visible'],
} as const;

async function instanceFixture(workspaceId: string) {
  const doc = await WorkspaceTesting.open({ workspaceId });
  const page = doc.getPages()[0]!;
  const graph = page.sceneGraph;
  const layerId = componentLayerId('card-layer');
  const componentSet = createTestNode('frame', {
    componentSet: { defaultVariantId: 'variant', variantAxes: [] },
  });
  componentSet.id = 'set';
  const variant = createTestNode('frame', {
    componentVariant: { coordinates: {} },
  });
  variant.id = 'variant';
  const child = createTestNode('rect', {
    componentLayer: { id: layerId },
    transform: { x: 0, y: 0, width: 100, height: 80, rotation: 0 },
  });
  child.id = 'component-child';
  const instance = createTestNode('frame', {
    instance: { componentSetId: componentSet.id, variantId: variant.id },
    instanceOverrides: { properties: [] },
  });
  instance.id = 'instance-a';
  const sibling = createTestNode('frame', {
    instance: { componentSetId: componentSet.id, variantId: variant.id },
    instanceOverrides: { properties: [] },
  });
  sibling.id = 'instance-b';
  await doc.atomic('Seed component instances', () => {
    graph.addNode(componentSet);
    graph.addNode(variant, componentSet.id);
    graph.addNode(child, variant.id);
    graph.addNode(instance);
    graph.addNode(sibling);
  });
  doc.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
  const tokenId = parseTokenId('card-size');
  const setToken = (source: string) =>
    doc.tokenStore.setToken('tokens', tokenId, {
      id: tokenId,
      setId: 'tokens',
      path: 'card.size',
      name: 'card.size',
      type: 'sizing',
      value: { type: 'sizing', source },
    });
  setToken('40px');
  return {
    doc,
    page,
    graph,
    layerId,
    componentSet,
    child,
    instance,
    sibling,
    tokenId,
    setToken,
  };
}

describe('instance Property source ownership', () => {
  it('[AL-PROBE-064/093] propagates a main Flex gap through every instance and keeps an override local', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'instance-current-flex-gap-source',
    });
    try {
      const page = doc.getPages()[0]!;
      const graph = page.sceneGraph;
      const layout = {
        ...DEFAULT_FLEX_LAYOUT,
        direction: 'horizontal' as const,
        sizing: { horizontal: 'hug' as const, vertical: 'hug' as const },
        distribution: { mode: 'packed' as const, gap: 8 },
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
      };
      const set = createTestNode('frame', {
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      });
      set.id = 'set';
      const variant = createTestNode('frame', {
        componentVariant: { coordinates: {} },
        children: {
          flexLayout: layout,
        },
      });
      variant.id = 'variant';
      const firstLayerId = componentLayerId('first-layer');
      const secondLayerId = componentLayerId('second-layer');
      const first = createTestNode('rect', {
        componentLayer: { id: firstLayerId },
        transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      });
      first.id = 'first';
      const second = createTestNode('rect', {
        componentLayer: { id: secondLayerId },
        transform: { x: 18, y: 0, width: 10, height: 10, rotation: 0 },
      });
      second.id = 'second';
      const instance = createTestNode('frame', {
        instance: { componentSetId: set.id, variantId: variant.id },
        instanceOverrides: { properties: [] },
      });
      instance.id = 'instance';
      const sibling = createTestNode('frame', {
        instance: { componentSetId: set.id, variantId: variant.id },
        instanceOverrides: { properties: [] },
      });
      sibling.id = 'sibling';
      await doc.atomic('Seed current Flex instances', () => {
        graph.addNode(set);
        graph.addNode(variant, set.id);
        graph.addNode(first, variant.id);
        graph.addNode(second, variant.id);
        graph.addNode(instance);
        graph.addNode(sibling);
      });
      doc.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
      const mainTokenId = parseTokenId('main-gap');
      const setMainGap = (source: string) =>
        doc.tokenStore.setToken('tokens', mainTokenId, {
          id: mainTokenId,
          setId: 'tokens',
          path: 'layout.main-gap',
          name: 'layout.main-gap',
          type: 'spacing',
          value: { type: 'spacing', source },
        });
      setMainGap('20');
      const runner = new WorkspaceActionRunner(doc);
      await runner.run('Bind main gap', (mutation) =>
        setPropertySource(doc, mutation, {
          pageId: page.id,
          sceneTarget: { kind: 'node', nodeId: variant.id },
          bindingTarget: { kind: 'layout', field: 'gap' },
          authoredSource: '{layout.main-gap}',
        }),
      );

      const resolved = (nodeId: string) =>
        resolveSceneTarget({
          pageId: page.id,
          graph,
          components: doc.componentIndex,
          target: { kind: 'node', nodeId },
        })!;
      expect(
        resolved(instance.id).node.components.children?.flexLayout,
      ).toMatchObject({ distribution: { gap: 20 } });
      expect(resolved(instance.id).node.components.transform.width).toBe(40);
      expect(
        resolved(sibling.id).node.components.children?.flexLayout,
      ).toMatchObject({ distribution: { gap: 20 } });
      expect(resolved(sibling.id).node.components.transform.width).toBe(40);

      await runner.run('Update main gap', (mutation) => {
        setMainGap('30');
        return propagateValueSources(
          doc,
          mutation,
          new Set(['layout.main-gap']),
        );
      });
      expect(resolved(instance.id).node.components.transform.width).toBe(50);
      expect(resolved(sibling.id).node.components.transform.width).toBe(50);

      const reloaded = await WorkspaceTesting.openFromUpdate(
        { workspaceId: 'instance-current-flex-gap-source-reloaded' },
        Y.encodeStateAsUpdate(doc.ydoc),
      );
      try {
        const reloadedPage = reloaded.getPage(page.id)!;
        const reloadedResolved = (nodeId: string) =>
          resolveSceneTarget({
            pageId: page.id,
            graph: reloadedPage.sceneGraph,
            components: reloaded.componentIndex,
            target: { kind: 'node', nodeId },
          })!;
        expect(
          reloadedResolved(instance.id).node.components.children?.flexLayout,
        ).toMatchObject({ distribution: { gap: 30 } });
        expect(
          reloadedResolved(instance.id).node.components.transform.width,
        ).toBe(50);
        expect(
          reloadedResolved(sibling.id).node.components.transform.width,
        ).toBe(50);
      } finally {
        await reloaded.destroy();
      }

      const instanceTokenId = parseTokenId('instance-gap');
      const setInstanceGap = (source: string) =>
        doc.tokenStore.setToken('tokens', instanceTokenId, {
          id: instanceTokenId,
          setId: 'tokens',
          path: 'layout.instance-gap',
          name: 'layout.instance-gap',
          type: 'spacing',
          value: { type: 'spacing', source },
        });
      setInstanceGap('20');
      const paddingTokenId = parseTokenId('instance-padding');
      doc.tokenStore.setToken('tokens', paddingTokenId, {
        id: paddingTokenId,
        setId: 'tokens',
        path: 'layout.instance-padding',
        name: 'layout.instance-padding',
        type: 'spacing',
        value: { type: 'spacing', source: '12' },
      });
      await runner.run('Bind instance gap', (mutation) =>
        setPropertySource(doc, mutation, {
          pageId: page.id,
          sceneTarget: { kind: 'node', nodeId: instance.id },
          bindingTarget: { kind: 'layout', field: 'gap' },
          authoredSource: '{layout.instance-gap}',
        }),
      );
      await runner.run('Bind instance padding', (mutation) =>
        setPropertySource(doc, mutation, {
          pageId: page.id,
          sceneTarget: { kind: 'node', nodeId: instance.id },
          bindingTarget: { kind: 'layout', field: 'paddingLeft' },
          authoredSource: '{layout.instance-padding}',
        }),
      );

      expect(
        resolved(instance.id).node.components.children?.flexLayout,
      ).toMatchObject({ distribution: { gap: 20 }, padding: { left: 12 } });
      expect(
        graph.getNode(instance.id)?.components.instanceOverrides?.properties,
      ).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            property: expect.objectContaining({
              path: ['flexLayout', 'distribution', 'gap'],
            }),
          }),
          expect.objectContaining({
            property: expect.objectContaining({
              path: ['flexLayout', 'padding', 'left'],
            }),
          }),
        ]),
      );

      const inheritedAfterMainEdit = {
        ...graph.getNode(variant.id)!.components.children!.flexLayout!,
        alignment: { horizontal: 'end' as const, vertical: 'center' as const },
      };
      graph.updateComponent(variant.id, 'children', {
        flexLayout: inheritedAfterMainEdit,
      });
      expect(
        resolved(instance.id).node.components.children?.flexLayout,
      ).toMatchObject({
        distribution: { gap: 20 },
        padding: { left: 12 },
        alignment: { horizontal: 'end', vertical: 'center' },
      });
      expect(
        resolved(sibling.id).node.components.children?.flexLayout,
      ).toMatchObject({
        distribution: { gap: 30 },
        padding: { left: 0 },
        alignment: { horizontal: 'end', vertical: 'center' },
      });

      await runner.run('Update instance gap', (mutation) => {
        setInstanceGap('40');
        return propagateValueSources(
          doc,
          mutation,
          new Set(['layout.instance-gap']),
        );
      });
      expect(
        resolved(instance.id).node.components.children?.flexLayout,
      ).toMatchObject({ distribution: { gap: 40 } });
      expect(resolved(instance.id).node.components.transform.width).toBe(72);
      expect(resolved(sibling.id).node.components.transform.width).toBe(50);
    } finally {
      await doc.destroy();
    }
  });

  it('[AL-PROBE-076/080] propagates boolean visibility only to the addressed occurrence', async () => {
    const fixture = await instanceFixture(
      'instance-visibility-property-source',
    );
    const { doc, page, graph, layerId, child, instance, sibling } = fixture;
    try {
      const visibilityId = parseTokenId('card-visible');
      const setVisibility = (source: string) =>
        doc.tokenStore.setToken('tokens', visibilityId, {
          id: visibilityId,
          setId: 'tokens',
          path: 'card.visible',
          name: 'card.visible',
          type: 'boolean',
          value: { type: 'boolean', source },
        });
      setVisibility('true');
      const runner = new WorkspaceActionRunner(doc);
      await runner.run('Bind occurrence visibility', (mutation) =>
        setPropertySource(doc, mutation, {
          pageId: page.id,
          sceneTarget: {
            kind: 'instance-layer',
            instanceId: instance.id,
            layerPath: [layerId],
          },
          bindingTarget: { kind: 'appearance-visibility' },
          authoredSource: '{card.visible}',
        }),
      );
      await runner.run('Hide occurrence from token', (mutation) => {
        setVisibility('false');
        return propagateValueSources(doc, mutation, new Set(['card.visible']));
      });

      expect(
        getInstancePropertyOverride(
          graph.getNode(instance.id)!.components.instanceOverrides!.properties,
          [layerId],
          VISIBLE,
        )?.value,
      ).toMatchObject({
        kind: 'value',
        value: false,
        valueSource: { source: '{card.visible}' },
      });
      expect(graph.getNode(child.id)?.components.appearance.visible).toBe(true);
      expect(
        graph.getNode(sibling.id)?.components.instanceOverrides?.properties,
      ).toEqual([]);
    } finally {
      await doc.destroy();
    }
  });

  it('propagates an instance-root source in its empty-path override only', async () => {
    const fixture = await instanceFixture('instance-root-property-source');
    const { doc, page, graph, instance, sibling, setToken } = fixture;
    try {
      const runner = new WorkspaceActionRunner(doc);
      const bound = await runner.run('Bind instance width', (mutation) =>
        setPropertySource(doc, mutation, {
          pageId: page.id,
          sceneTarget: { kind: 'node', nodeId: instance.id },
          bindingTarget: { kind: 'transform', field: 'width' },
          authoredSource: '{card.size}',
        }),
      );
      if (!bound.ok) throw bound.error.cause;
      expect(bound.ok).toBe(true);
      expect(bound.value).toMatchObject({ ok: true });
      await runner.run('Update card size', (mutation) => {
        setToken('64px');
        return propagateValueSources(doc, mutation, new Set(['card.size']));
      });

      const rootOverride = getInstancePropertyOverride(
        graph.getNode(instance.id)!.components.instanceOverrides!.properties,
        [],
        WIDTH,
      );
      expect(rootOverride?.value).toMatchObject({
        kind: 'value',
        value: 64,
        valueSource: { source: '{card.size}' },
      });
      expect(
        graph.getNode(sibling.id)!.components.instanceOverrides!.properties,
      ).toEqual([]);
    } finally {
      await doc.destroy();
    }
  });

  it('propagates an instance descendant source without changing the component or sibling', async () => {
    const fixture = await instanceFixture(
      'instance-descendant-property-source',
    );
    const { doc, page, graph, layerId, child, instance, sibling } = fixture;
    try {
      const runner = new WorkspaceActionRunner(doc);
      const opacityId = parseTokenId('card-opacity');
      const setOpacity = (source: string) =>
        doc.tokenStore.setToken('tokens', opacityId, {
          id: opacityId,
          setId: 'tokens',
          path: 'card.opacity',
          name: 'card.opacity',
          type: 'opacity',
          value: { type: 'opacity', source },
        });
      setOpacity('0.4');
      const bound = await runner.run('Bind descendant opacity', (mutation) =>
        setPropertySource(doc, mutation, {
          pageId: page.id,
          sceneTarget: {
            kind: 'instance-layer',
            instanceId: instance.id,
            layerPath: [layerId],
          },
          bindingTarget: { kind: 'appearance', field: 'opacity' },
          authoredSource: '{card.opacity}',
        }),
      );
      if (!bound.ok) throw bound.error.cause;
      expect(bound.ok).toBe(true);
      expect(bound.value).toMatchObject({ ok: true });
      await runner.run('Update card opacity', (mutation) => {
        setOpacity('0.72');
        return propagateValueSources(doc, mutation, new Set(['card.opacity']));
      });

      const descendantOverride = getInstancePropertyOverride(
        graph.getNode(instance.id)!.components.instanceOverrides!.properties,
        [layerId],
        OPACITY,
      );
      expect(descendantOverride?.value).toMatchObject({
        kind: 'value',
        value: 0.72,
        valueSource: { source: '{card.opacity}' },
      });
      expect(graph.getNode(child.id)!.components.appearance.opacity).toBe(1);
      expect(
        graph.getNode(sibling.id)!.components.instanceOverrides!.properties,
      ).toEqual([]);
    } finally {
      await doc.destroy();
    }
  });

  it('retains and restores an exact invalid descendant binding through detach undo/redo and recovery', async () => {
    const fixture = await instanceFixture('instance-invalid-descendant');
    const { doc, page, graph, layerId, child, instance, sibling } = fixture;
    try {
      const runner = new WorkspaceActionRunner(doc);
      const opacityId = parseTokenId('invalid-instance-opacity');
      const setOpacity = (source: string) =>
        doc.tokenStore.setToken('tokens', opacityId, {
          id: opacityId,
          setId: 'tokens',
          path: 'instance.opacity',
          name: 'instance.opacity',
          type: 'opacity',
          value: { type: 'opacity', source },
        });
      setOpacity('0.4');
      const address = {
        pageId: page.id,
        sceneTarget: {
          kind: 'instance-layer',
          instanceId: instance.id,
          layerPath: [layerId],
        },
        bindingTarget: { kind: 'appearance', field: 'opacity' },
      } as const;
      await runner.run('Bind descendant opacity', (mutation) =>
        setPropertySource(doc, mutation, {
          ...address,
          authoredSource: '{instance.opacity}',
        }),
      );
      const invalid = await runner.run('Invalidate descendant', (mutation) => {
        setOpacity('2');
        return propagateValueSources(
          doc,
          mutation,
          new Set(['instance.opacity']),
        );
      });
      expect(invalid.ok && invalid.value).toMatchObject([
        { ok: false, error: { code: 'out-of-range' } },
      ]);
      expect(
        getInstancePropertyOverride(
          graph.getNode(instance.id)!.components.instanceOverrides!.properties,
          [layerId],
          OPACITY,
        )?.value,
      ).toMatchObject({
        kind: 'value',
        value: 0.4,
        valueSource: { source: '{instance.opacity}' },
      });
      expect(doc.propertySourceDiagnostics.get(address)).toMatchObject({
        code: 'out-of-range',
        consumerAddress: address,
      });

      await runner.run('Detach descendant', (mutation) =>
        setPropertySource(doc, mutation, {
          ...address,
          authoredSource: null,
        }),
      );
      expect(doc.valueSourceIndex.getSource(address)).toBeUndefined();
      expect(doc.propertySourceDiagnostics.get(address)).toBeUndefined();
      await doc.undo.undoAsync();
      expect(doc.valueSourceIndex.getSource(address)).toEqual({
        source: '{instance.opacity}',
      });
      expect(doc.propertySourceDiagnostics.get(address)).toMatchObject({
        code: 'out-of-range',
      });
      await doc.undo.redoAsync();
      expect(doc.valueSourceIndex.getSource(address)).toBeUndefined();
      expect(doc.propertySourceDiagnostics.get(address)).toBeUndefined();
      await doc.undo.undoAsync();

      const recovered = await runner.run('Recover descendant', (mutation) => {
        setOpacity('0.65');
        return propagateValueSources(
          doc,
          mutation,
          new Set(['instance.opacity']),
        );
      });
      expect(recovered.ok && recovered.value).toMatchObject([{ ok: true }]);
      expect(doc.propertySourceDiagnostics.get(address)).toBeUndefined();
      expect(
        getInstancePropertyOverride(
          graph.getNode(instance.id)!.components.instanceOverrides!.properties,
          [layerId],
          OPACITY,
        )?.value,
      ).toMatchObject({ kind: 'value', value: 0.65 });
      expect(graph.getNode(child.id)!.components.appearance.opacity).toBe(1);
      expect(
        graph.getNode(sibling.id)!.components.instanceOverrides!.properties,
      ).toEqual([]);
    } finally {
      await doc.destroy();
    }
  });

  it('uses the page-qualified descendant address when node IDs are duplicated', async () => {
    const fixture = await instanceFixture('instance-duplicate-page-ids');
    const { doc, graph: firstGraph, layerId, instance } = fixture;
    try {
      const duplicatePageId = doc.addPage('Duplicate IDs');
      const duplicatePage = doc.getPage(duplicatePageId)!;
      const duplicateGraph = duplicatePage.sceneGraph;
      const componentSet = createTestNode('frame', {
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      });
      componentSet.id = 'set';
      const variant = createTestNode('frame', {
        componentVariant: { coordinates: {} },
      });
      variant.id = 'variant';
      const child = createTestNode('rect', {
        componentLayer: { id: layerId },
      });
      child.id = 'component-child';
      const duplicateInstance = createTestNode('frame', {
        instance: { componentSetId: 'set', variantId: 'variant' },
        instanceOverrides: { properties: [] },
        themeOverrides: { overrides: { scheme: 'dark' } },
      });
      duplicateInstance.id = instance.id;
      await doc.atomic('Seed duplicate ID family', () => {
        duplicateGraph.addNode(componentSet);
        duplicateGraph.addNode(variant, componentSet.id);
        duplicateGraph.addNode(child, variant.id);
        duplicateGraph.addNode(duplicateInstance);
      });
      doc.tokenStore.addSet({ id: 'dark-tokens', name: 'Dark', tokens: {} });
      const opacityId = parseTokenId('duplicate-opacity');
      const setOpacity = (source: string) =>
        doc.tokenStore.setToken('dark-tokens', opacityId, {
          id: opacityId,
          setId: 'dark-tokens',
          path: 'duplicate.opacity',
          name: 'duplicate.opacity',
          type: 'opacity',
          value: { type: 'opacity', source },
        });
      const lightOpacityId = parseTokenId('duplicate-light-opacity');
      doc.tokenStore.setToken('tokens', lightOpacityId, {
        id: lightOpacityId,
        setId: 'tokens',
        path: 'duplicate.opacity',
        name: 'duplicate.opacity',
        type: 'opacity',
        value: { type: 'opacity', source: '0.2' },
      });
      setOpacity('0.8');
      doc.tokenThemeStore.createGroup({ id: 'scheme', name: 'Scheme' });
      doc.tokenThemeStore.createTokenTheme({
        id: 'light',
        name: 'Light',
        groupId: 'scheme',
        sets: [
          { setId: 'tokens', status: 'enabled' },
          { setId: 'dark-tokens', status: 'disabled' },
        ],
      });
      doc.tokenThemeStore.createTokenTheme({
        id: 'dark',
        name: 'Dark',
        groupId: 'scheme',
        sets: [
          { setId: 'tokens', status: 'disabled' },
          { setId: 'dark-tokens', status: 'enabled' },
        ],
      });
      doc.tokenThemeStore.selectTokenTheme('scheme', 'light');
      const runner = new WorkspaceActionRunner(doc);
      await runner.run('Bind duplicate-page descendant', (mutation) =>
        setPropertySource(doc, mutation, {
          pageId: duplicatePage.id,
          sceneTarget: {
            kind: 'instance-layer',
            instanceId: duplicateInstance.id,
            layerPath: [layerId],
          },
          bindingTarget: { kind: 'appearance', field: 'opacity' },
          authoredSource: '{duplicate.opacity}',
        }),
      );
      expect(
        getInstancePropertyOverride(
          duplicateGraph.getNode(instance.id)!.components.instanceOverrides!
            .properties,
          [layerId],
          OPACITY,
        )?.value,
      ).toMatchObject({ kind: 'value', value: 0.8 });
      await runner.run('Update duplicate-page descendant', (mutation) => {
        setOpacity('0.65');
        return propagateValueSources(
          doc,
          mutation,
          new Set(['duplicate.opacity']),
        );
      });

      expect(
        getInstancePropertyOverride(
          duplicateGraph.getNode(instance.id)!.components.instanceOverrides!
            .properties,
          [layerId],
          OPACITY,
        )?.value,
      ).toMatchObject({
        kind: 'value',
        value: 0.65,
        valueSource: { source: '{duplicate.opacity}' },
      });
      expect(
        firstGraph.getNode(instance.id)!.components.instanceOverrides!
          .properties,
      ).toEqual([]);
      expect(
        duplicateGraph.getNode(child.id)!.components.appearance.opacity,
      ).toBe(1);
    } finally {
      await doc.destroy();
    }
  });

  it('uses a logical component ancestor Theme override for an instance descendant', async () => {
    const fixture = await instanceFixture('instance-logical-theme-ancestor');
    const { doc, page, graph, child, instance, layerId } = fixture;
    try {
      const themedLayerId = componentLayerId('themed-frame');
      const themedFrame = createTestNode('frame', {
        componentLayer: { id: themedLayerId },
        themeOverrides: { overrides: { scheme: 'dark' } },
      });
      themedFrame.id = 'themed-frame';
      await doc.atomic('Nest component child under themed frame', () => {
        const variantId = graph.getNode(child.id)?.parentId;
        if (!variantId)
          throw new Error('Component child must belong to a variant');
        graph.addNode(themedFrame, variantId);
        if (!canAcceptChildInGraph(graph, themedFrame, child)) {
          throw new Error('The themed component frame must accept its child');
        }
        graph.moveNode(child.id, themedFrame.id, 0);
      });

      doc.tokenStore.addSet({ id: 'dark-tokens', name: 'Dark', tokens: {} });
      const lightId = parseTokenId('logical-light-opacity');
      const darkId = parseTokenId('logical-dark-opacity');
      doc.tokenStore.setToken('tokens', lightId, {
        id: lightId,
        setId: 'tokens',
        path: 'logical.opacity',
        name: 'logical.opacity',
        type: 'opacity',
        value: { type: 'opacity', source: '0.2' },
      });
      doc.tokenStore.setToken('dark-tokens', darkId, {
        id: darkId,
        setId: 'dark-tokens',
        path: 'logical.opacity',
        name: 'logical.opacity',
        type: 'opacity',
        value: { type: 'opacity', source: '0.8' },
      });
      doc.tokenThemeStore.createGroup({ id: 'scheme', name: 'Scheme' });
      doc.tokenThemeStore.createTokenTheme({
        id: 'light',
        name: 'Light',
        groupId: 'scheme',
        sets: [
          { setId: 'tokens', status: 'enabled' },
          { setId: 'dark-tokens', status: 'disabled' },
        ],
      });
      doc.tokenThemeStore.createTokenTheme({
        id: 'dark',
        name: 'Dark',
        groupId: 'scheme',
        sets: [
          { setId: 'tokens', status: 'disabled' },
          { setId: 'dark-tokens', status: 'enabled' },
        ],
      });
      doc.tokenThemeStore.selectTokenTheme('scheme', 'light');

      const sceneTarget = {
        kind: 'instance-layer',
        instanceId: instance.id,
        layerPath: [themedLayerId, layerId],
      } as const;
      const runner = new WorkspaceActionRunner(doc);
      const bound = await runner.run(
        'Bind themed descendant opacity',
        (mutation) =>
          setPropertySource(doc, mutation, {
            pageId: page.id,
            sceneTarget,
            bindingTarget: { kind: 'appearance', field: 'opacity' },
            authoredSource: '{logical.opacity}',
          }),
      );

      expect(bound.ok && bound.value).toMatchObject({
        ok: true,
        value: { resolvedValue: 0.8 },
      });
      expect(
        getInstancePropertyOverride(
          graph.getNode(instance.id)!.components.instanceOverrides!.properties,
          sceneTarget.layerPath,
          OPACITY,
        )?.value,
      ).toMatchObject({ kind: 'value', value: 0.8 });
    } finally {
      await doc.destroy();
    }
  });

  it('owns composite selectors and materialized values in one descendant override', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'instance-composite-property-source',
    });
    try {
      const page = doc.getPages()[0]!;
      const graph = page.sceneGraph;
      const layerId = componentLayerId('label-layer');
      const componentSet = createTestNode('frame', {
        componentSet: { defaultVariantId: 'label-variant', variantAxes: [] },
      });
      componentSet.id = 'label-set';
      const variant = createTestNode('frame', {
        componentVariant: { coordinates: {} },
      });
      variant.id = 'label-variant';
      const label = createTestNode('text', {
        componentLayer: { id: layerId },
      });
      label.id = 'label-child';
      setPlainTextOnYFragment(label.components.text!.doc, 'Label');
      const instance = createTestNode('frame', {
        instance: {
          componentSetId: componentSet.id,
          variantId: variant.id,
        },
        instanceOverrides: { properties: [] },
      });
      instance.id = 'label-instance';
      const sibling = createTestNode('frame', {
        instance: {
          componentSetId: componentSet.id,
          variantId: variant.id,
        },
        instanceOverrides: { properties: [] },
      });
      sibling.id = 'label-sibling';
      await doc.atomic('Seed label instances', () => {
        graph.addNode(componentSet);
        graph.addNode(variant, componentSet.id);
        graph.addNode(label, variant.id);
        graph.addNode(instance);
        graph.addNode(sibling);
      });
      doc.tokenStore.addSet({ id: 'type', name: 'Type', tokens: {} });
      const tokenId = parseTokenId('label-typography');
      const setTypography = (fontSize: string) =>
        doc.tokenStore.setToken('type', tokenId, {
          id: tokenId,
          setId: 'type',
          path: 'type.label',
          name: 'type.label',
          type: 'typography',
          value: {
            type: 'typography',
            parts: {
              fontFamily: 'Inter',
              fontSize,
              fontWeight: '600',
              lineHeight: '120%',
              letterSpacing: '0',
            },
          },
        });
      setTypography('16px');
      const runner = new WorkspaceActionRunner(doc);
      const applied = await runner.run('Bind label typography', (mutation) =>
        setPropertySource(doc, mutation, {
          pageId: page.id,
          sceneTarget: {
            kind: 'instance-layer',
            instanceId: instance.id,
            layerPath: [layerId],
          },
          bindingTarget: { kind: 'composite', property: 'text.typography' },
          authoredSource: '{type.label}',
        }),
      );
      if (!applied.ok) throw applied.error.cause;
      expect(applied).toMatchObject({ ok: true, value: { ok: true } });
      const initialOverrides = graph.getNode(instance.id)!.components
        .instanceOverrides!.properties;
      expect(
        initialOverrides.flatMap((override) =>
          override.layerPath[0] === layerId &&
          override.value.kind === 'value' &&
          override.value.valueSource?.subField !== undefined
            ? [override.value.valueSource.subField]
            : [],
        ),
      ).toEqual([
        'fontFamily',
        'fontSize',
        'fontWeight',
        'letterSpacing',
        'lineHeight',
      ]);
      const initialFontSize = getInstancePropertyOverride(
        initialOverrides,
        [layerId],
        { kind: 'text-field', field: 'fontSize' },
      );

      await runner.run('Update label typography', (mutation) => {
        setTypography('24px');
        return propagateValueSources(doc, mutation, new Set(['type.label']));
      });
      const updatedOverrides = graph.getNode(instance.id)!.components
        .instanceOverrides!.properties;
      const updatedFontSize = getInstancePropertyOverride(
        updatedOverrides,
        [layerId],
        { kind: 'text-field', field: 'fontSize' },
      );
      expect(updatedFontSize?.value).not.toEqual(initialFontSize?.value);
      expect(updatedFontSize?.value).toMatchObject({
        kind: 'value',
        valueSource: { source: '{type.label}', subField: 'fontSize' },
      });
      expect(label.components.valueSources).toBeUndefined();
      expect(
        graph.getNode(sibling.id)!.components.instanceOverrides!.properties,
      ).toEqual([]);

      const missing = await runner.run(
        'Delete label typography',
        (mutation) => {
          mutation.tokens().removeToken(tokenId);
          return propagateValueSources(doc, mutation, new Set(['type.label']));
        },
      );
      expect(missing.ok && missing.value).toMatchObject([
        { ok: false, error: { code: 'missing-reference' } },
      ]);
      const fontSizeAddress = {
        pageId: page.id,
        sceneTarget: {
          kind: 'instance-layer',
          instanceId: instance.id,
          layerPath: [layerId],
        },
        bindingTarget: { kind: 'text', field: 'fontSize' },
      } as const;
      expect(doc.propertySourceDiagnostics.get(fontSizeAddress)).toMatchObject({
        code: 'missing-reference',
        consumerAddress: fontSizeAddress,
      });
      expect(
        getInstancePropertyOverride(
          graph.getNode(instance.id)!.components.instanceOverrides!.properties,
          [layerId],
          { kind: 'text-field', field: 'fontSize' },
        )?.value,
      ).toEqual(updatedFontSize?.value);

      const recovered = await runner.run(
        'Restore label typography',
        (mutation) => {
          setTypography('32px');
          return propagateValueSources(doc, mutation, new Set(['type.label']));
        },
      );
      expect(recovered.ok && recovered.value).toMatchObject([{ ok: true }]);
      expect(
        doc.propertySourceDiagnostics.get(fontSizeAddress),
      ).toBeUndefined();
      expect(
        getInstancePropertyOverride(
          graph.getNode(instance.id)!.components.instanceOverrides!.properties,
          [layerId],
          { kind: 'text-field', field: 'fontSize' },
        )?.value,
      ).not.toEqual(updatedFontSize?.value);
    } finally {
      await doc.destroy();
    }
  });
});
