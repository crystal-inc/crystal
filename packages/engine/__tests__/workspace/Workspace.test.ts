import { describe, it, expect, beforeEach } from 'vitest';
import { Workspace } from '../../src/workspace/Workspace';
import { serializeWorkspace, hydrateWorkspace, hydrateWorkspaceFromLegacy } from '../../src/workspace/serialization';
import { createNode } from '../../src/nodes/factory';
import { setIdGenerator } from '@repo/shared/utils/id';

let counter = 0;
beforeEach(() => {
  counter = 0;
  setIdGenerator(() => `id_${++counter}`);
});

describe('Workspace', () => {
  describe('constructor', () => {
    it('creates with a default page', () => {
      const ws = new Workspace();
      expect(ws.getPages()).toHaveLength(1);
      expect(ws.getActivePage()).toBeDefined();
      expect(ws.getActiveGraph()).toBeDefined();
    });

    it('creates with custom name and settings', () => {
      const ws = new Workspace({
        name: 'My Project',
        settings: { canvasBackground: { pattern: 'plain', color: '#ffffff' } },
      });
      expect(ws.name).toBe('My Project');
      expect(ws.settings.canvasBackground.pattern).toBe('plain');
    });
  });

  describe('page management', () => {
    it('addPage creates a new page', () => {
      const ws = new Workspace();
      const page = ws.addPage('Page 2');
      expect(ws.getPages()).toHaveLength(2);
      expect(page.name).toBe('Page 2');
    });

    it('addPage at specific index', () => {
      const ws = new Workspace();
      const page2 = ws.addPage('Page 2');
      const inserted = ws.addPage('Inserted', 1);
      const names = ws.getPages().map((p) => p.name);
      expect(names).toEqual(['Page 1', 'Inserted', 'Page 2']);
    });

    it('removePage removes the page', () => {
      const ws = new Workspace();
      ws.addPage('Page 2');
      const pageId = ws.getPages()[0]!.id;
      expect(ws.removePage(pageId)).toBe(true);
      expect(ws.getPages()).toHaveLength(1);
    });

    it('removePage cannot remove last page', () => {
      const ws = new Workspace();
      const pageId = ws.getPages()[0]!.id;
      expect(ws.removePage(pageId)).toBe(false);
      expect(ws.getPages()).toHaveLength(1);
    });

    it('removePage switches active page if current is removed', () => {
      const ws = new Workspace();
      const first = ws.getPages()[0]!;
      const second = ws.addPage('Page 2');
      ws.setActivePage(first.id);
      ws.removePage(first.id);
      expect(ws.getActivePageId()).toBe(second.id);
    });

    it('renamePage updates page name', () => {
      const ws = new Workspace();
      const page = ws.getPages()[0]!;
      ws.renamePage(page.id, 'Home');
      expect(ws.getPage(page.id)!.name).toBe('Home');
    });

    it('reorderPages changes page order', () => {
      const ws = new Workspace();
      const p1 = ws.getPages()[0]!;
      const p2 = ws.addPage('Page 2');
      const p3 = ws.addPage('Page 3');
      ws.reorderPages([p3.id, p1.id, p2.id]);
      const ids = ws.getPages().map((p) => p.id);
      expect(ids).toEqual([p3.id, p1.id, p2.id]);
    });

    it('setActivePage switches active page', () => {
      const ws = new Workspace();
      const p2 = ws.addPage('Page 2');
      ws.setActivePage(p2.id);
      expect(ws.getActivePageId()).toBe(p2.id);
    });

    it('setActivePage ignores invalid page IDs', () => {
      const ws = new Workspace();
      const original = ws.getActivePageId();
      ws.setActivePage('invalid');
      expect(ws.getActivePageId()).toBe(original);
    });

    it('getActiveGraph returns the active page graph', () => {
      const ws = new Workspace();
      const graph = ws.getActiveGraph();
      const node = createNode('rect');
      graph.addNode(node);
      expect(ws.getActiveGraph().getNode(node.id)).toBeDefined();
    });
  });

  describe('duplicatePage', () => {
    it('duplicates an empty page', () => {
      const ws = new Workspace();
      const sourceId = ws.getPages()[0]!.id;
      const dup = ws.duplicatePage(sourceId);
      expect(dup).toBeDefined();
      expect(ws.getPages()).toHaveLength(2);
      expect(dup!.name).toContain('(copy)');
    });

    it('duplicates a page with nodes', () => {
      const ws = new Workspace();
      const graph = ws.getActiveGraph();
      const frame = createNode('frame');
      graph.addNode(frame);
      const child = createNode('rect');
      graph.addNode(child, frame.id);

      const sourceId = ws.getPages()[0]!.id;
      const dup = ws.duplicatePage(sourceId);
      expect(dup).toBeDefined();

      // Duplicated page has new node IDs
      const dupGraph = dup!.graph;
      const dupRoots = dupGraph.getRootIds();
      expect(dupRoots).toHaveLength(1);
      expect(dupRoots[0]).not.toBe(frame.id);

      const dupFrame = dupGraph.getNode(dupRoots[0]!);
      expect(dupFrame).toBeDefined();
      expect(dupFrame!.type).toBe('frame');

      const dupChildren = dupGraph.getChildren(dupRoots[0]!);
      expect(dupChildren).toHaveLength(1);
      expect(dupChildren[0]!.id).not.toBe(child.id);
    });

    it('remaps instance and componentSet references within the same page', () => {
      const ws = new Workspace();
      const graph = ws.getActiveGraph();

      // Create componentSet with variant
      const componentSet = createNode('frame');
      graph.addNode(componentSet);
      const variant = createNode('frame');
      graph.addNode(variant, componentSet.id);
      graph.updateComponent(componentSet.id, 'componentSet', { defaultVariantId: variant.id });
      graph.updateComponent(componentSet.id, 'component', { isComponent: true });
      graph.updateComponent(variant.id, 'component', { isComponent: true });

      // Create instance referencing the componentSet
      const instance = createNode('frame');
      graph.addNode(instance);
      graph.updateComponent(instance.id, 'instance', {
        mainComponentId: componentSet.id,
        activeVariantId: variant.id,
      });

      const sourceId = ws.getPages()[0]!.id;
      const dup = ws.duplicatePage(sourceId);
      const dupGraph = dup!.graph;

      // Find the duplicated instance
      const dupNodes = [...dupGraph.getAllNodes().values()];
      const dupInstance = dupNodes.find((n) => n.components.instance);
      expect(dupInstance).toBeDefined();

      // References should be remapped to new IDs (not original IDs)
      expect(dupInstance!.components.instance!.mainComponentId).not.toBe(componentSet.id);
      expect(dupInstance!.components.instance!.activeVariantId).not.toBe(variant.id);

      // The remapped IDs should exist in the duplicated graph
      expect(dupGraph.getNode(dupInstance!.components.instance!.mainComponentId)).toBeDefined();
      expect(dupGraph.getNode(dupInstance!.components.instance!.activeVariantId)).toBeDefined();
    });

    it('places duplicate after source page', () => {
      const ws = new Workspace();
      ws.addPage('Page 2');
      ws.addPage('Page 3');
      const secondId = ws.getPages()[1]!.id;
      ws.duplicatePage(secondId);
      const names = ws.getPages().map((p) => p.name);
      expect(names[2]).toContain('(copy)');
    });

    it('returns undefined for non-existent page', () => {
      const ws = new Workspace();
      expect(ws.duplicatePage('missing')).toBeUndefined();
    });
  });

  describe('ComponentRegistry', () => {
    it('tracks componentSet nodes via hooks', () => {
      const ws = new Workspace();
      const graph = ws.getActiveGraph();
      const pageId = ws.getActivePageId();

      const frame = createNode('frame');
      graph.addNode(frame);
      graph.updateComponent(frame.id, 'componentSet', { defaultVariantId: 'v1' });
      graph.updateComponent(frame.id, 'component', { isComponent: true });

      const ids = ws.componentRegistry.getComponentSetIds(pageId);
      expect(ids.has(frame.id)).toBe(true);
    });

    it('removes entries when nodes are removed', () => {
      const ws = new Workspace();
      const graph = ws.getActiveGraph();
      const pageId = ws.getActivePageId();

      const frame = createNode('frame');
      graph.addNode(frame);
      graph.updateComponent(frame.id, 'componentSet', { defaultVariantId: 'v1' });
      graph.updateComponent(frame.id, 'component', { isComponent: true });

      graph.removeNode(frame.id);
      const ids = ws.componentRegistry.getComponentSetIds(pageId);
      expect(ids.has(frame.id)).toBe(false);
    });

    it('rebuildIndexes scans all pages', () => {
      const ws = new Workspace();
      const graph = ws.getActiveGraph();

      const frame = createNode('frame');
      graph.addNode(frame);

      // Manually set componentSet without hooks (simulating hydration)
      const node = graph.getNode(frame.id)!;
      (node.components as any).componentSet = { defaultVariantId: 'v1' };

      // Registry shouldn't have it yet (added without hooks awareness of componentSet)
      const pageId = ws.getActivePageId();

      // After rebuild, it should find it
      ws.rebuildIndexes();
      const ids = ws.componentRegistry.getComponentSetIds(pageId);
      expect(ids.has(frame.id)).toBe(true);
    });

    it('cleans up registry when page is removed', () => {
      const ws = new Workspace();
      const p1 = ws.getPages()[0]!;
      const graph1 = p1.graph;

      const frame = createNode('frame');
      graph1.addNode(frame);
      graph1.updateComponent(frame.id, 'componentSet', { defaultVariantId: 'v1' });
      graph1.updateComponent(frame.id, 'component', { isComponent: true });

      ws.addPage('Page 2');
      ws.removePage(p1.id);

      const ids = ws.componentRegistry.getComponentSetIds(p1.id);
      expect(ids.size).toBe(0);
    });
  });

  describe('BindingIndex (via hooks)', () => {
    it('tracks variable bindings when node with bindings is added', () => {
      const ws = new Workspace();
      const graph = ws.getActiveGraph();
      const pageId = ws.getActivePageId();

      const node = createNode('rect');
      node.components.variableBindings = {
        bindings: {
          'fill:0:paint': { variablePath: 'color.primary', expectedType: 'color' },
        },
      };
      graph.addNode(node);

      const refs = ws.bindingIndex.getNodesForVariable('color.primary');
      expect(refs).toEqual([{ pageId, nodeId: node.id }]);
    });

    it('untracks bindings when node is removed', () => {
      const ws = new Workspace();
      const graph = ws.getActiveGraph();

      const node = createNode('rect');
      node.components.variableBindings = {
        bindings: {
          'fill:0:paint': { variablePath: 'color.primary', expectedType: 'color' },
        },
      };
      graph.addNode(node);
      graph.removeNode(node.id);

      expect(ws.bindingIndex.getNodesForVariable('color.primary')).toHaveLength(0);
    });

    it('updates tracking when variableBindings component changes', () => {
      const ws = new Workspace();
      const graph = ws.getActiveGraph();
      const pageId = ws.getActivePageId();

      const node = createNode('rect');
      graph.addNode(node);

      // Add binding
      graph.updateComponent(node.id, 'variableBindings', {
        bindings: {
          'fill:0:paint': { variablePath: 'color.primary', expectedType: 'color' },
        },
      });
      expect(ws.bindingIndex.getNodesForVariable('color.primary')).toEqual([
        { pageId, nodeId: node.id },
      ]);

      // Change to different variable
      graph.updateComponent(node.id, 'variableBindings', {
        bindings: {
          'fill:0:paint': { variablePath: 'color.secondary', expectedType: 'color' },
        },
      });
      expect(ws.bindingIndex.getNodesForVariable('color.primary')).toHaveLength(0);
      expect(ws.bindingIndex.getNodesForVariable('color.secondary')).toEqual([
        { pageId, nodeId: node.id },
      ]);
    });

    it('tracks bindings across multiple pages', () => {
      const ws = new Workspace();
      const p1 = ws.getActivePage();
      const p2 = ws.addPage('Page 2');

      const node1 = createNode('rect');
      node1.components.variableBindings = {
        bindings: {
          'fill:0:paint': { variablePath: 'color.primary', expectedType: 'color' },
        },
      };
      p1.graph.addNode(node1);

      const node2 = createNode('rect');
      node2.components.variableBindings = {
        bindings: {
          'fill:0:paint': { variablePath: 'color.primary', expectedType: 'color' },
        },
      };
      p2.graph.addNode(node2);

      const refs = ws.bindingIndex.getNodesForVariable('color.primary');
      expect(refs).toHaveLength(2);
      expect(refs).toContainEqual({ pageId: p1.id, nodeId: node1.id });
      expect(refs).toContainEqual({ pageId: p2.id, nodeId: node2.id });
    });

    it('cleans up binding index when page is removed', () => {
      const ws = new Workspace();
      const p1 = ws.getPages()[0]!;
      const graph1 = p1.graph;

      const node = createNode('rect');
      node.components.variableBindings = {
        bindings: {
          'fill:0:paint': { variablePath: 'color.primary', expectedType: 'color' },
        },
      };
      graph1.addNode(node);

      ws.addPage('Page 2');
      ws.removePage(p1.id);

      expect(ws.bindingIndex.getNodesForVariable('color.primary')).toHaveLength(0);
    });

    it('rebuildIndexes picks up bindings added without hooks', () => {
      const ws = new Workspace();
      const graph = ws.getActiveGraph();
      const pageId = ws.getActivePageId();

      const node = createNode('rect');
      graph.addNode(node);

      // Manually set variableBindings without going through hooks
      const storedNode = graph.getNode(node.id)!;
      (storedNode.components as any).variableBindings = {
        bindings: {
          'fill:0:paint': { variablePath: 'color.primary', expectedType: 'color' },
        },
      };

      // Not tracked yet (bypassed hooks for the binding)
      // After rebuild, it should find it
      ws.rebuildIndexes();
      expect(ws.bindingIndex.getNodesForVariable('color.primary')).toEqual([
        { pageId, nodeId: node.id },
      ]);
    });

    it('both componentRegistry and bindingIndex hooks work together', () => {
      const ws = new Workspace();
      const graph = ws.getActiveGraph();
      const pageId = ws.getActivePageId();

      // Add a componentSet with variable bindings
      const frame = createNode('frame');
      frame.components.variableBindings = {
        bindings: {
          'fill:0:paint': { variablePath: 'color.primary', expectedType: 'color' },
        },
      };
      graph.addNode(frame);
      graph.updateComponent(frame.id, 'componentSet', { defaultVariantId: 'v1' });
      graph.updateComponent(frame.id, 'component', { isComponent: true });

      // Both indexes should be tracked
      expect(ws.componentRegistry.getComponentSetIds(pageId).has(frame.id)).toBe(true);
      expect(ws.bindingIndex.getNodesForVariable('color.primary')).toEqual([
        { pageId, nodeId: frame.id },
      ]);

      // Remove it — both should clean up
      graph.removeNode(frame.id);
      expect(ws.componentRegistry.getComponentSetIds(pageId).has(frame.id)).toBe(false);
      expect(ws.bindingIndex.getNodesForVariable('color.primary')).toHaveLength(0);
    });
  });

  describe('serialization roundtrip', () => {
    it('serializes and hydrates correctly', () => {
      const ws = new Workspace({ name: 'Test Project' });
      const graph = ws.getActiveGraph();
      const node = createNode('rect', { x: 10, y: 20, width: 100, height: 50 });
      graph.addNode(node);

      ws.addPage('Page 2');

      const { workspace: serialized, pages } = serializeWorkspace(ws);
      const hydrated = hydrateWorkspace(serialized, pages);

      expect(hydrated.name).toBe('Test Project');
      expect(hydrated.getPages()).toHaveLength(2);
      expect(hydrated.getActiveGraph().getNode(node.id)).toBeDefined();
      expect(hydrated.getActiveGraph().getNode(node.id)!.components.transform.x).toBe(10);
      expect(hydrated.getActiveGraph().getRootIds()).toContain(node.id);
    });

    it('preserves settings through serialization', () => {
      const ws = new Workspace({
        settings: { canvasBackground: { pattern: 'plain', color: '#ffffff' } },
      });

      const { workspace: serialized, pages } = serializeWorkspace(ws);
      const hydrated = hydrateWorkspace(serialized, pages);

      expect(hydrated.settings.canvasBackground.pattern).toBe('plain');
      expect(hydrated.settings.canvasBackground.color).toBe('#ffffff');
    });

    it('preserves active page through serialization', () => {
      const ws = new Workspace();
      const p2 = ws.addPage('Page 2');
      ws.setActivePage(p2.id);

      const { workspace: serialized, pages } = serializeWorkspace(ws);
      const hydrated = hydrateWorkspace(serialized, pages);

      expect(hydrated.getActivePageId()).toBe(p2.id);
    });

    it('preserves page order through serialization', () => {
      const ws = new Workspace();
      const p2 = ws.addPage('Page 2');
      const p3 = ws.addPage('Page 3');
      ws.reorderPages([p3.id, ws.getPages()[0]!.id, p2.id]);

      const { workspace: serialized, pages } = serializeWorkspace(ws);
      const hydrated = hydrateWorkspace(serialized, pages);

      const names = hydrated.getPages().map((p) => p.name);
      expect(names).toEqual(['Page 3', 'Page 1', 'Page 2']);
    });

    it('handles legacy canvasBackground at top level', () => {
      const legacyData = {
        id: 'ws1',
        name: 'Legacy',
        createdAt: 1000,
        updatedAt: 2000,
        activePageId: 'p1',
        pageIds: ['p1'],
        canvasBackground: { pattern: 'dots' as const, color: '#000000' },
      } as any;

      const pages = [{
        id: 'p1',
        workspaceId: 'ws1',
        name: 'Page 1',
        scene: { formatVersion: 1 as const, nodes: {}, rootIds: [] },
        viewport: { x: 0, y: 0, scale: 1 },
      }];

      const hydrated = hydrateWorkspace(legacyData, pages);
      expect(hydrated.settings.canvasBackground.pattern).toBe('dots');
      expect(hydrated.settings.canvasBackground.color).toBe('#000000');
    });

    it('serializes and hydrates workspace with variables', () => {
      const ws = new Workspace({ id: 'ws1', name: 'Test' });

      ws.variableStore.addSet({
        id: 'set1',
        name: 'global',
        variables: {
          'spacing.base': {
            name: 'spacing.base',
            type: 'dimension',
            value: { kind: 'raw', value: 8 },
          },
        },
      });

      ws.variableStore.addVariableThemeGroup({ id: 'g1', name: 'Color', themeIds: ['t1'] });
      ws.variableStore.addVariableTheme({
        id: 't1', name: 'Light', group: 'g1',
        selectedSets: [{ setId: 'set1', status: 'enabled' }],
      });
      ws.variableStore.setActiveVariableTheme('g1', 't1');

      const { workspace: wsData, pages } = serializeWorkspace(ws);

      expect(wsData.variables).toBeDefined();
      expect(wsData.variables!.sets['set1']).toBeDefined();
      expect(wsData.variables!.themes['t1']).toBeDefined();

      const restored = hydrateWorkspace(wsData, pages);

      expect(restored.variableStore.getSet('set1')?.name).toBe('global');
      expect(restored.variableStore.resolve('spacing.base')).toBe(8);
      expect(restored.variableStore.getActiveVariableThemes().get('g1')).toBe('t1');
    });

    it('hydrates workspace without variables (backward compat)', () => {
      const ws = new Workspace({ id: 'ws1', name: 'Test' });
      const { workspace: wsData, pages } = serializeWorkspace(ws);

      delete (wsData as any).variables;

      const restored = hydrateWorkspace(wsData, pages);
      expect(restored.variableStore.getSets().size).toBe(0);
    });

    it('rebuilds component registry after hydration', () => {
      const ws = new Workspace();
      const graph = ws.getActiveGraph();

      const componentSet = createNode('frame');
      graph.addNode(componentSet);
      graph.updateComponent(componentSet.id, 'componentSet', { defaultVariantId: 'v1' });
      graph.updateComponent(componentSet.id, 'component', { isComponent: true });

      const { workspace: serialized, pages } = serializeWorkspace(ws);
      const hydrated = hydrateWorkspace(serialized, pages);

      const pageId = hydrated.getActivePageId();
      const ids = hydrated.componentRegistry.getComponentSetIds(pageId);
      expect(ids.has(componentSet.id)).toBe(true);
    });
  });

  describe('hydrateWorkspaceFromLegacy', () => {
    it('handles single-page legacy format', () => {
      const node = createNode('rect', { x: 10, y: 20, width: 100, height: 50 });
      const legacy = {
        formatVersion: 1 as const,
        nodes: { [node.id]: node },
        rootIds: [node.id],
      };

      const ws = hydrateWorkspaceFromLegacy(legacy);
      expect(ws.getPages()).toHaveLength(1);
      expect(ws.getActiveGraph().getNode(node.id)).toBeDefined();
      expect(ws.getActiveGraph().getRootIds()).toContain(node.id);
    });

    it('handles multi-page legacy format', () => {
      const node1 = createNode('rect', { x: 0, y: 0, width: 50, height: 50 });
      const node2 = createNode('rect', { x: 100, y: 0, width: 50, height: 50 });
      const legacy = {
        formatVersion: 1 as const,
        nodes: { [node1.id]: node1, [node2.id]: node2 },
        rootIds: [],
        pages: [
          { id: 'page_1', name: 'Page 1' },
          { id: 'page_2', name: 'Page 2' },
        ],
        pageChildren: {
          page_1: [node1.id],
          page_2: [node2.id],
        },
        activePageId: 'page_1',
      };

      const ws = hydrateWorkspaceFromLegacy(legacy);
      expect(ws.getPages()).toHaveLength(2);
      expect(ws.getActivePageId()).toBe('page_1');

      ws.setActivePage('page_1');
      expect(ws.getActiveGraph().getNode(node1.id)).toBeDefined();

      ws.setActivePage('page_2');
      expect(ws.getPage('page_2')!.graph.getNode(node2.id)).toBeDefined();
    });
  });
});
