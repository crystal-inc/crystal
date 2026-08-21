import { createTestNode } from '@repo/engine/testing';
import { parseTokenId } from '@repo/engine/tokens';
import * as Y from 'yjs';
import { describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '../../src/testing';
import { WorkspaceActionRunner } from '../../src/mutations/WorkspaceActionRunner';
import {
  createTokenTheme,
  createTokenThemeGroup,
  deleteTokenTheme,
  deleteTokenThemeGroup,
  selectTokenTheme,
  setNodeTokenThemeOverride,
} from '../../src/operations/tokenThemes';
import {
  deleteTokenSet,
  setManualTokenSetStatus,
} from '../../src/operations/tokenSets';
import { setPropertySource } from '../../src/operations/values/setPropertySource';

describe('canonical Theme workspace operations', () => {
  it('applies a manual Set status by clearing every active Theme without creating Custom', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'theme-manual-status' });
    try {
      doc.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
      doc.tokenThemeStore.createGroup({ id: 'scheme', name: 'Scheme' });
      doc.tokenThemeStore.createGroup({ id: 'density', name: 'Density' });
      doc.tokenThemeStore.createTokenTheme({
        id: 'dark', name: 'Dark', groupId: 'scheme',
        sets: [{ setId: 'tokens', status: 'enabled' }],
      });
      doc.tokenThemeStore.createTokenTheme({
        id: 'compact', name: 'Compact', groupId: 'density',
        sets: [{ setId: 'tokens', status: 'enabled' }],
      });
      doc.tokenThemeStore.selectTokenTheme('scheme', 'dark');
      doc.tokenThemeStore.selectTokenTheme('density', 'compact');
      const runner = new WorkspaceActionRunner(doc);
      const beforeUndo = doc.undo.undoStackLength;

      const manual = await runner.run('Set manual status', (mutation) =>
        setManualTokenSetStatus(doc, mutation, 'tokens', 'reference-only'),
      );
      if (!manual.ok) throw manual.error.cause;
      expect(manual).toMatchObject({ ok: true, value: { ok: true } });
      expect(doc.tokenThemeStore.getActiveTokenThemes()).toEqual(new Map());
      expect(doc.tokenThemeStore.getEffectiveSetStatuses().get('tokens')).toBe('reference-only');
      expect([...doc.tokenThemeStore.getGroups().values()].map(({ name }) => name)).not.toContain('Custom');
      expect(doc.undo.undoStackLength).toBe(beforeUndo + 1);

      await doc.undo.undoAsync();
      expect(doc.tokenThemeStore.getActiveTokenThemes()).toEqual(new Map([
        ['scheme', 'dark'],
        ['density', 'compact'],
      ]));
    } finally {
      await doc.destroy();
    }
  });

  it('propagates one Theme change across valid and invalid consumers in one undo entry', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'theme-mixed-propagation' });
    try {
      const page = doc.getPages()[0]!;
      const widthNode = createTestNode('rect');
      widthNode.id = 'width';
      const opacityNode = createTestNode('rect');
      opacityNode.id = 'opacity';
      page.sceneGraph.addNode(widthNode);
      page.sceneGraph.addNode(opacityNode);
      doc.tokenStore.addSet({ id: 'light-set', name: 'Light', tokens: {} });
      doc.tokenStore.addSet({ id: 'dark-set', name: 'Dark', tokens: {} });
      const put = (setId: string, id: string, path: string, type: 'sizing' | 'opacity', source: string) =>
        doc.tokenStore.setToken(setId, parseTokenId(id), {
          id: parseTokenId(id), setId, path, name: path, type,
          value: { type, source },
        });
      put('light-set', 'light-width', 'layout.width', 'sizing', '10px');
      put('dark-set', 'dark-width', 'layout.width', 'sizing', '20px');
      put('light-set', 'light-opacity', 'surface.opacity', 'opacity', '0.4');
      put('dark-set', 'dark-opacity', 'surface.opacity', 'opacity', '2');
      doc.tokenThemeStore.createGroup({ id: 'scheme', name: 'Scheme' });
      doc.tokenThemeStore.createTokenTheme({
        id: 'light', name: 'Light', groupId: 'scheme',
        sets: [
          { setId: 'light-set', status: 'enabled' },
          { setId: 'dark-set', status: 'disabled' },
        ],
      });
      doc.tokenThemeStore.createTokenTheme({
        id: 'dark', name: 'Dark', groupId: 'scheme',
        sets: [
          { setId: 'light-set', status: 'disabled' },
          { setId: 'dark-set', status: 'enabled' },
        ],
      });
      doc.tokenThemeStore.selectTokenTheme('scheme', 'light');
      const runner = new WorkspaceActionRunner(doc);
      await runner.run('Bind consumers', (mutation) => {
        setPropertySource(doc, mutation, {
          pageId: page.id,
          sceneTarget: { kind: 'node', nodeId: widthNode.id },
          bindingTarget: { kind: 'transform', field: 'width' },
          authoredSource: '{layout.width}',
        });
        setPropertySource(doc, mutation, {
          pageId: page.id,
          sceneTarget: { kind: 'node', nodeId: opacityNode.id },
          bindingTarget: { kind: 'appearance', field: 'opacity' },
          authoredSource: '{surface.opacity}',
        });
      });
      const beforeSwitchUndo = doc.undo.undoStackLength;

      const switched = await runner.run('Switch theme', (mutation) =>
        selectTokenTheme(doc, mutation, 'scheme', 'dark'),
      );
      expect(switched.ok && switched.value).toEqual({ ok: true });
      expect(page.sceneGraph.getNode(widthNode.id)?.components.transform.width).toBe(20);
      expect(page.sceneGraph.getNode(opacityNode.id)?.components.appearance.opacity).toBe(0.4);
      expect(doc.propertySourceDiagnostics.get({
        pageId: page.id,
        sceneTarget: { kind: 'node', nodeId: opacityNode.id },
        bindingTarget: { kind: 'appearance', field: 'opacity' },
      })).toMatchObject({ code: 'out-of-range' });
      expect(doc.undo.undoStackLength).toBe(beforeSwitchUndo + 1);

      await doc.undo.undoAsync();
      expect(doc.tokenThemeStore.getActiveTokenThemes().get('scheme')).toBe('light');
      expect(page.sceneGraph.getNode(widthNode.id)?.components.transform.width).toBe(10);
      expect(doc.propertySourceDiagnostics.get({
        pageId: page.id,
        sceneTarget: { kind: 'node', nodeId: opacityNode.id },
        bindingTarget: { kind: 'appearance', field: 'opacity' },
      })).toBeUndefined();
    } finally {
      await doc.destroy();
    }
  });

  it('deletes Theme document and node selections atomically with undo and redo', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'theme-delete-atomic' });
    try {
      const page = doc.getPages()[0]!;
      const node = createTestNode('rect');
      node.id = 'card';
      page.sceneGraph.addNode(node);
      doc.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
      const runner = new WorkspaceActionRunner(doc);
      await runner.run('Create theme', (mutation) => {
        expect(createTokenThemeGroup(mutation, { id: 'scheme', name: 'Scheme' }).ok).toBe(true);
        expect(createTokenTheme(mutation, {
          id: 'dark',
          name: 'Dark',
          groupId: 'scheme',
          sets: [{ setId: 'tokens', status: 'enabled' }],
        }).ok).toBe(true);
        expect(selectTokenTheme(doc, mutation, 'scheme', 'dark').ok).toBe(true);
        expect(setNodeTokenThemeOverride(doc, mutation, {
          pageId: page.id,
          sceneTarget: { kind: 'node', nodeId: node.id },
          groupId: 'scheme',
          themeId: 'dark',
        }).ok).toBe(true);
      });
      const beforeDeleteUndo = doc.undo.undoStackLength;

      const deleted = await runner.run('Delete theme', (mutation) =>
        deleteTokenTheme(doc, mutation, 'dark'),
      );
      // `dark` was the Group's only Token Theme, so the Group goes with it — in the
      // SAME action, which is what lets one undo restore both.
      expect(deleted.ok && deleted.value).toEqual({
        ok: true,
        removedGroupId: 'scheme',
      });
      expect(doc.tokenThemeStore.getTokenTheme('dark')).toBeUndefined();
      expect(doc.tokenThemeStore.getGroups().has('scheme')).toBe(false);
      expect(doc.tokenThemeStore.getActiveTokenThemes().get('scheme')).toBeUndefined();
      // The node's override is keyed by GROUP, so it goes too rather than
      // surviving to name one that no longer exists.
      expect(page.sceneGraph.getNode(node.id)?.components.themeOverrides).toBeUndefined();
      expect(doc.undo.undoStackLength).toBe(beforeDeleteUndo + 1);

      await doc.undo.undoAsync();
      expect(doc.tokenThemeStore.getTokenTheme('dark')).toBeDefined();
      expect(doc.tokenThemeStore.getGroups().has('scheme')).toBe(true);
      expect(doc.tokenThemeStore.getActiveTokenThemes().get('scheme')).toBe('dark');
      expect(page.sceneGraph.getNode(node.id)?.components.themeOverrides?.overrides).toEqual({ scheme: 'dark' });
      await doc.undo.redoAsync();
      expect(doc.tokenThemeStore.getTokenTheme('dark')).toBeUndefined();
      expect(page.sceneGraph.getNode(node.id)?.components.themeOverrides).toBeUndefined();
    } finally {
      await doc.destroy();
    }
  });

  it('cascades Theme Group and Set deletion through every canonical reference', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'theme-cascade-delete' });
    try {
      const page = doc.getPages()[0]!;
      const node = createTestNode('rect', {
        themeOverrides: { overrides: { scheme: 'dark' } },
      });
      node.id = 'card';
      page.sceneGraph.addNode(node);
      doc.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
      doc.tokenThemeStore.createGroup({ id: 'scheme', name: 'Scheme' });
      doc.tokenThemeStore.createTokenTheme({
        id: 'dark', name: 'Dark', groupId: 'scheme',
        sets: [{ setId: 'tokens', status: 'enabled' }],
      });
      const runner = new WorkspaceActionRunner(doc);

      const removedSet = await runner.run('Delete set', (mutation) =>
        deleteTokenSet(doc, mutation, 'tokens'),
      );
      expect(removedSet.ok && removedSet.value).toEqual({ ok: true });
      expect(doc.tokenThemeStore.getTokenTheme('dark')?.sets).toEqual([]);
      await doc.undo.undoAsync();
      expect(doc.tokenThemeStore.getTokenTheme('dark')?.sets).toEqual([
        { setId: 'tokens', status: 'enabled' },
      ]);

      const removedGroup = await runner.run('Delete group', (mutation) =>
        deleteTokenThemeGroup(doc, mutation, 'scheme'),
      );
      expect(removedGroup.ok && removedGroup.value).toEqual({ ok: true });
      expect(doc.tokenThemeStore.getGroup('scheme')).toBeUndefined();
      expect(doc.tokenThemeStore.getTokenTheme('dark')).toBeUndefined();
      expect(page.sceneGraph.getNode(node.id)?.components.themeOverrides).toBeUndefined();
    } finally {
      await doc.destroy();
    }
  });

  it('does not clean node overrides when corrupt Theme ownership makes deletion fail', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'theme-delete-preflight' });
    try {
      const page = doc.getPages()[0]!;
      const node = createTestNode('rect', {
        themeOverrides: { overrides: { scheme: 'dark' } },
      });
      node.id = 'card';
      page.sceneGraph.addNode(node);
      doc.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
      doc.tokenThemeStore.createGroup({ id: 'scheme', name: 'Scheme' });
      doc.tokenThemeStore.createGroup({ id: 'density', name: 'Density' });
      doc.tokenThemeStore.createTokenTheme({
        id: 'dark', name: 'Dark', groupId: 'scheme',
        sets: [{ setId: 'tokens', status: 'enabled' }],
      });
      doc.tokenStore.updateTokenThemeGroup('density', { themeIds: ['dark'] });
      const before = Y.encodeStateAsUpdate(doc.ydoc);
      const beforeUndo = doc.undo.undoStackLength;
      const runner = new WorkspaceActionRunner(doc);

      const tokenThemeResult = await runner.run('Reject corrupt theme delete', (mutation) =>
        deleteTokenTheme(doc, mutation, 'dark'),
      );
      const groupResult = await runner.run('Reject corrupt group delete', (mutation) =>
        deleteTokenThemeGroup(doc, mutation, 'scheme'),
      );

      expect(tokenThemeResult.ok && tokenThemeResult.value).toMatchObject({
        ok: false, reason: 'DuplicateThemeMembership',
      });
      expect(groupResult.ok && groupResult.value).toMatchObject({
        ok: false, reason: 'DuplicateThemeMembership',
      });
      expect(Y.encodeStateAsUpdate(doc.ydoc)).toEqual(before);
      expect(doc.undo.undoStackLength).toBe(beforeUndo);
      expect(page.sceneGraph.getNode(node.id)?.components.themeOverrides?.overrides)
        .toEqual({ scheme: 'dark' });
    } finally {
      await doc.destroy();
    }
  });

  it('fails closed for missing, cross-group, dangling, and locked overrides', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'theme-fail-closed' });
    try {
      const page = doc.getPages()[0]!;
      const node = createTestNode('rect');
      node.id = 'card';
      const locked = createTestNode('rect', {
        appearance: { opacity: 1, visible: true, locked: true },
      });
      locked.id = 'locked';
      const dangling = createTestNode('rect', {
        themeOverrides: { overrides: { scheme: 'missing' } },
      });
      dangling.id = 'dangling';
      page.sceneGraph.addNode(node);
      page.sceneGraph.addNode(locked);
      page.sceneGraph.addNode(dangling);
      doc.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
      doc.tokenThemeStore.createGroup({ id: 'scheme', name: 'Scheme' });
      doc.tokenThemeStore.createGroup({ id: 'density', name: 'Density' });
      doc.tokenThemeStore.createTokenTheme({
        id: 'dark', name: 'Dark', groupId: 'scheme',
        sets: [{ setId: 'tokens', status: 'enabled' }],
      });
      const runner = new WorkspaceActionRunner(doc);
      const before = Y.encodeStateAsUpdate(doc.ydoc);
      const beforeUndo = doc.undo.undoStackLength;

      const results = await runner.run('Reject overrides', (mutation) => [
        setNodeTokenThemeOverride(doc, mutation, {
          pageId: 'missing', sceneTarget: { kind: 'node', nodeId: node.id },
          groupId: 'scheme', themeId: 'dark',
        }),
        setNodeTokenThemeOverride(doc, mutation, {
          pageId: page.id, sceneTarget: { kind: 'node', nodeId: node.id },
          groupId: 'density', themeId: 'dark',
        }),
        setNodeTokenThemeOverride(doc, mutation, {
          pageId: page.id, sceneTarget: { kind: 'node', nodeId: node.id },
          groupId: 'scheme', themeId: 'missing',
        }),
        setNodeTokenThemeOverride(doc, mutation, {
          pageId: page.id, sceneTarget: { kind: 'node', nodeId: locked.id },
          groupId: 'scheme', themeId: 'dark',
        }),
        setNodeTokenThemeOverride(doc, mutation, {
          pageId: page.id, sceneTarget: { kind: 'node', nodeId: dangling.id },
          groupId: 'scheme', themeId: 'dark',
        }),
      ]);
      expect(results.ok && results.value.map((result) => result.ok ? 'ok' : result.reason)).toEqual([
        'MissingPage', 'ThemeGroupMismatch', 'MissingTheme', 'Locked',
        'DanglingThemeOverride',
      ]);
      expect(Y.encodeStateAsUpdate(doc.ydoc)).toEqual(before);
      expect(doc.undo.undoStackLength).toBe(beforeUndo);
    } finally {
      await doc.destroy();
    }
  });
});
