import { createTestNode } from '@repo/engine/testing';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
} from '@repo/engine/layout';
import { parseTokenId } from '@repo/engine/tokens';
import { uniformValue } from '@repo/shared';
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
  it('[AL-PROBE-045/076/100/101] switches inherited and explicit current layout quantities with exact locality', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'theme-auto-layout-bindings',
    });
    try {
      const page = doc.getPages()[0]!;
      const layout = {
        ...DEFAULT_FLEX_LAYOUT,
        direction: 'horizontal' as const,
        wrap: true,
      };
      const frame = createTestNode('frame', {
        children: {
          clipContent: false,
          flexLayout: layout,
        },
        layoutChild: { ...DEFAULT_FLEX_ITEM_LAYOUT },
        strokes: {
          strokes: [
            {
              referenceId: 'outline',
              paint: {
                type: 'solid',
                color: { r: 0, g: 0, b: 0, a: 1 },
              },
              weight: uniformValue(1),
              opacity: 1,
              position: 'inside',
              visible: true,
              dashPattern: [],
              dashCap: 'butt',
            },
          ],
        },
      });
      frame.id = 'frame';
      const child = createTestNode('rect');
      child.id = 'child';
      const unrelated = createTestNode('rect');
      unrelated.id = 'unrelated';
      page.sceneGraph.addNode(frame);
      page.sceneGraph.addNode(child, frame.id);
      page.sceneGraph.addNode(unrelated);
      doc.tokenStore.addSet({ id: 'light-set', name: 'Light', tokens: {} });
      doc.tokenStore.addSet({ id: 'dark-set', name: 'Dark', tokens: {} });
      doc.tokenStore.addSet({ id: 'stable-set', name: 'Stable', tokens: {} });
      const stableId = parseTokenId('stable-width');
      doc.tokenStore.setToken('stable-set', stableId, {
        id: stableId,
        setId: 'stable-set',
        path: 'stable.width',
        name: 'stable.width',
        type: 'sizing',
        value: { type: 'sizing', source: '40' },
      });
      const values = {
        light: {
          padding: '8',
          gap: '4',
          counter: '6',
          min: '80',
          max: '160',
          stroke: '1',
          visible: 'true',
        },
        dark: {
          padding: '24',
          gap: '12',
          counter: '18',
          min: '120',
          max: '100',
          stroke: '10',
          visible: 'false',
        },
      } as const;
      for (const [mode, setId] of [
        ['light', 'light-set'],
        ['dark', 'dark-set'],
      ] as const) {
        for (const [name, source] of Object.entries(values[mode])) {
          const type =
            name === 'visible'
              ? ('boolean' as const)
              : name === 'stroke'
                ? ('strokeWidth' as const)
                : ('number' as const);
          const id = parseTokenId(`${mode}-${name}`);
          doc.tokenStore.setToken(setId, id, {
            id,
            setId,
            path: `layout.${name}`,
            name: `layout.${name}`,
            type,
            value: { type, source } as never,
          });
        }
      }
      doc.tokenThemeStore.createGroup({ id: 'scheme', name: 'Scheme' });
      for (const [id, enabled, disabled] of [
        ['light', 'light-set', 'dark-set'],
        ['dark', 'dark-set', 'light-set'],
      ] as const) {
        doc.tokenThemeStore.createTokenTheme({
          id,
          name: id,
          groupId: 'scheme',
          sets: [
            { setId: enabled, status: 'enabled' },
            { setId: disabled, status: 'disabled' },
          ],
        });
      }
      doc.tokenThemeStore.selectTokenTheme('scheme', 'light');
      const runner = new WorkspaceActionRunner(doc);
      await runner.run('Bind Auto Layout values', (mutation) => {
        const bind = (
          bindingTarget: Parameters<
            typeof setPropertySource
          >[2]['bindingTarget'],
          path: string,
        ) =>
          setPropertySource(doc, mutation, {
            pageId: page.id,
            sceneTarget: { kind: 'node', nodeId: frame.id },
            bindingTarget,
            authoredSource: `{layout.${path}}`,
          });
        bind({ kind: 'layout', field: 'paddingLeft' }, 'padding');
        bind({ kind: 'layout', field: 'gap' }, 'gap');
        bind({ kind: 'layout', field: 'counterAxisSpacing' }, 'counter');
        bind({ kind: 'transform', field: 'minWidth' }, 'min');
        bind({ kind: 'transform', field: 'maxWidth' }, 'max');
        bind(
          { kind: 'stroke', strokeKey: 'outline', field: 'width' },
          'stroke',
        );
        bind({ kind: 'appearance-visibility' }, 'visible');
        setPropertySource(doc, mutation, {
          pageId: page.id,
          sceneTarget: { kind: 'node', nodeId: unrelated.id },
          bindingTarget: { kind: 'transform', field: 'width' },
          authoredSource: '{stable.width}',
        });
      });
      const beforeSwitchUndo = doc.undo.undoStackLength;
      const invalidated: string[] = [];
      const settledSnapshots: unknown[] = [];

      await runner.run('Switch all Auto Layout variables', (mutation) =>
        selectTokenTheme(doc, mutation, 'scheme', 'dark', {
          onConsumersResolved: (_pageId, _graph, consumers) => {
            invalidated.push(
              ...consumers.map(({ sceneTarget }) =>
                sceneTarget.kind === 'node'
                  ? sceneTarget.nodeId
                  : sceneTarget.instanceId,
              ),
            );
            const current = page.sceneGraph.getNode(frame.id)!;
            settledSnapshots.push({
              padding: current.components.children?.flexLayout?.padding.left,
              min: current.components.layoutChild?.bounds.horizontal.min,
              max: current.components.layoutChild?.bounds.horizontal.max,
              stroke: current.components.strokes?.strokes[0]?.weight,
            });
          },
        }),
      );

      const resolved = page.sceneGraph.getNode(frame.id)!;
      expect(resolved.components.children?.flexLayout).toMatchObject({
        distribution: { gap: 12 },
        counterAxis: { gap: 18 },
        padding: { left: 24 },
      });
      expect(resolved.components.layoutChild?.bounds.horizontal).toMatchObject({
        min: 120,
        max: 100,
      });
      expect(resolved.components.strokes?.strokes[0]?.weight).toEqual(
        uniformValue(10),
      );
      expect(resolved.components.appearance.visible).toBe(false);
      expect(
        page.sceneGraph.getNode(child.id)?.components.appearance.visible,
      ).toBe(true);
      expect(
        Object.keys(resolved.components.valueSources?.sources ?? {}),
      ).toHaveLength(7);
      expect(invalidated).toEqual(Array(7).fill(frame.id));
      expect(invalidated).not.toContain(unrelated.id);
      expect(settledSnapshots).toEqual([
        {
          padding: 24,
          min: 120,
          max: 100,
          stroke: uniformValue(10),
        },
      ]);
      expect(doc.undo.undoStackLength).toBe(beforeSwitchUndo + 1);

      await doc.undo.undoAsync();
      expect(
        page.sceneGraph.getNode(frame.id)?.components.children?.flexLayout,
      ).toMatchObject({
        distribution: { gap: 4 },
        counterAxis: { gap: 6 },
        padding: { left: 8 },
      });
      expect(
        page.sceneGraph.getNode(frame.id)?.components.appearance.visible,
      ).toBe(true);
      expect(
        page.sceneGraph.getNode(child.id)?.components.appearance.visible,
      ).toBe(true);
      expect(
        page.sceneGraph.getNode(frame.id)?.components.strokes?.strokes[0]
          ?.weight,
      ).toEqual(uniformValue(1));

      invalidated.length = 0;
      await runner.run('Use an explicit dark override', (mutation) =>
        setNodeTokenThemeOverride(
          doc,
          mutation,
          {
            pageId: page.id,
            sceneTarget: { kind: 'node', nodeId: frame.id },
            groupId: 'scheme',
            themeId: 'dark',
          },
          {
            onConsumersResolved: (_pageId, _graph, consumers) => {
              invalidated.push(
                ...consumers.map(({ sceneTarget }) =>
                  sceneTarget.kind === 'node'
                    ? sceneTarget.nodeId
                    : sceneTarget.instanceId,
                ),
              );
            },
          },
        ),
      );
      expect(
        page.sceneGraph.getNode(frame.id)?.components.children?.flexLayout,
      ).toMatchObject({ distribution: { gap: 12 }, padding: { left: 24 } });
      expect(
        page.sceneGraph.getNode(frame.id)?.components.appearance.visible,
      ).toBe(false);
      expect(invalidated).toEqual(Array(7).fill(frame.id));
      expect(invalidated).not.toContain(unrelated.id);

      await runner.run('Return to inherited light mode', (mutation) =>
        setNodeTokenThemeOverride(doc, mutation, {
          pageId: page.id,
          sceneTarget: { kind: 'node', nodeId: frame.id },
          groupId: 'scheme',
          themeId: null,
        }),
      );
      expect(
        page.sceneGraph.getNode(frame.id)?.components.children?.flexLayout,
      ).toMatchObject({ distribution: { gap: 4 }, padding: { left: 8 } });
      expect(
        page.sceneGraph.getNode(frame.id)?.components.appearance.visible,
      ).toBe(true);
    } finally {
      await doc.destroy();
    }
  });
  it('applies a manual Set status by clearing every active Theme without creating Custom', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'theme-manual-status',
    });
    try {
      doc.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
      doc.tokenThemeStore.createGroup({ id: 'scheme', name: 'Scheme' });
      doc.tokenThemeStore.createGroup({ id: 'density', name: 'Density' });
      doc.tokenThemeStore.createTokenTheme({
        id: 'dark',
        name: 'Dark',
        groupId: 'scheme',
        sets: [{ setId: 'tokens', status: 'enabled' }],
      });
      doc.tokenThemeStore.createTokenTheme({
        id: 'compact',
        name: 'Compact',
        groupId: 'density',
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
      expect(doc.tokenThemeStore.getEffectiveSetStatuses().get('tokens')).toBe(
        'reference-only',
      );
      expect(doc.tokenStore.getTokenSetStatus('tokens')).toBe('reference-only');
      expect(
        [...doc.tokenThemeStore.getGroups().values()].map(({ name }) => name),
      ).not.toContain('Custom');
      expect(doc.undo.undoStackLength).toBe(beforeUndo + 1);

      await doc.undo.undoAsync();
      expect(doc.tokenThemeStore.getActiveTokenThemes()).toEqual(
        new Map([
          ['scheme', 'dark'],
          ['density', 'compact'],
        ]),
      );
    } finally {
      await doc.destroy();
    }
  });

  it('propagates one Theme change across valid and invalid consumers in one undo entry', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'theme-mixed-propagation',
    });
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
      const put = (
        setId: string,
        id: string,
        path: string,
        type: 'sizing' | 'opacity',
        source: string,
      ) =>
        doc.tokenStore.setToken(setId, parseTokenId(id), {
          id: parseTokenId(id),
          setId,
          path,
          name: path,
          type,
          value: { type, source },
        });
      put('light-set', 'light-width', 'layout.width', 'sizing', '10px');
      put('dark-set', 'dark-width', 'layout.width', 'sizing', '20px');
      put('light-set', 'light-opacity', 'surface.opacity', 'opacity', '0.4');
      put('dark-set', 'dark-opacity', 'surface.opacity', 'opacity', '2');
      doc.tokenThemeStore.createGroup({ id: 'scheme', name: 'Scheme' });
      doc.tokenThemeStore.createTokenTheme({
        id: 'light',
        name: 'Light',
        groupId: 'scheme',
        sets: [
          { setId: 'light-set', status: 'enabled' },
          { setId: 'dark-set', status: 'disabled' },
        ],
      });
      doc.tokenThemeStore.createTokenTheme({
        id: 'dark',
        name: 'Dark',
        groupId: 'scheme',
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
      expect(
        page.sceneGraph.getNode(widthNode.id)?.components.transform.width,
      ).toBe(20);
      expect(
        page.sceneGraph.getNode(opacityNode.id)?.components.appearance.opacity,
      ).toBe(0.4);
      expect(
        doc.propertySourceDiagnostics.get({
          pageId: page.id,
          sceneTarget: { kind: 'node', nodeId: opacityNode.id },
          bindingTarget: { kind: 'appearance', field: 'opacity' },
        }),
      ).toMatchObject({ code: 'out-of-range' });
      expect(doc.undo.undoStackLength).toBe(beforeSwitchUndo + 1);

      await doc.undo.undoAsync();
      expect(doc.tokenThemeStore.getActiveTokenThemes().get('scheme')).toBe(
        'light',
      );
      expect(
        page.sceneGraph.getNode(widthNode.id)?.components.transform.width,
      ).toBe(10);
      expect(
        doc.propertySourceDiagnostics.get({
          pageId: page.id,
          sceneTarget: { kind: 'node', nodeId: opacityNode.id },
          bindingTarget: { kind: 'appearance', field: 'opacity' },
        }),
      ).toBeUndefined();
    } finally {
      await doc.destroy();
    }
  });

  it('deletes Theme document and node selections atomically with undo and redo', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'theme-delete-atomic',
    });
    try {
      const page = doc.getPages()[0]!;
      const node = createTestNode('rect');
      node.id = 'card';
      page.sceneGraph.addNode(node);
      doc.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
      const runner = new WorkspaceActionRunner(doc);
      await runner.run('Create theme', (mutation) => {
        expect(
          createTokenThemeGroup(mutation, { id: 'scheme', name: 'Scheme' }).ok,
        ).toBe(true);
        expect(
          createTokenTheme(mutation, {
            id: 'dark',
            name: 'Dark',
            groupId: 'scheme',
            sets: [{ setId: 'tokens', status: 'enabled' }],
          }).ok,
        ).toBe(true);
        expect(selectTokenTheme(doc, mutation, 'scheme', 'dark').ok).toBe(true);
        expect(
          setNodeTokenThemeOverride(doc, mutation, {
            pageId: page.id,
            sceneTarget: { kind: 'node', nodeId: node.id },
            groupId: 'scheme',
            themeId: 'dark',
          }).ok,
        ).toBe(true);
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
      expect(
        doc.tokenThemeStore.getActiveTokenThemes().get('scheme'),
      ).toBeUndefined();
      // The node's override is keyed by GROUP, so it goes too rather than
      // surviving to name one that no longer exists.
      expect(
        page.sceneGraph.getNode(node.id)?.components.themeOverrides,
      ).toBeUndefined();
      expect(doc.undo.undoStackLength).toBe(beforeDeleteUndo + 1);

      await doc.undo.undoAsync();
      expect(doc.tokenThemeStore.getTokenTheme('dark')).toBeDefined();
      expect(doc.tokenThemeStore.getGroups().has('scheme')).toBe(true);
      expect(doc.tokenThemeStore.getActiveTokenThemes().get('scheme')).toBe(
        'dark',
      );
      expect(
        page.sceneGraph.getNode(node.id)?.components.themeOverrides?.overrides,
      ).toEqual({ scheme: 'dark' });
      await doc.undo.redoAsync();
      expect(doc.tokenThemeStore.getTokenTheme('dark')).toBeUndefined();
      expect(
        page.sceneGraph.getNode(node.id)?.components.themeOverrides,
      ).toBeUndefined();
    } finally {
      await doc.destroy();
    }
  });

  it('cascades Theme Group and Set deletion through every canonical reference', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'theme-cascade-delete',
    });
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
        id: 'dark',
        name: 'Dark',
        groupId: 'scheme',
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
      expect(
        page.sceneGraph.getNode(node.id)?.components.themeOverrides,
      ).toBeUndefined();
    } finally {
      await doc.destroy();
    }
  });

  it('does not clean node overrides when corrupt Theme ownership makes deletion fail', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'theme-delete-preflight',
    });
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
        id: 'dark',
        name: 'Dark',
        groupId: 'scheme',
        sets: [{ setId: 'tokens', status: 'enabled' }],
      });
      doc.tokenStore.updateTokenThemeGroup('density', { themeIds: ['dark'] });
      const before = Y.encodeStateAsUpdate(doc.ydoc);
      const beforeUndo = doc.undo.undoStackLength;
      const runner = new WorkspaceActionRunner(doc);

      const tokenThemeResult = await runner.run(
        'Reject corrupt theme delete',
        (mutation) => deleteTokenTheme(doc, mutation, 'dark'),
      );
      const groupResult = await runner.run(
        'Reject corrupt group delete',
        (mutation) => deleteTokenThemeGroup(doc, mutation, 'scheme'),
      );

      expect(tokenThemeResult.ok && tokenThemeResult.value).toMatchObject({
        ok: false,
        reason: 'DuplicateThemeMembership',
      });
      expect(groupResult.ok && groupResult.value).toMatchObject({
        ok: false,
        reason: 'DuplicateThemeMembership',
      });
      expect(Y.encodeStateAsUpdate(doc.ydoc)).toEqual(before);
      expect(doc.undo.undoStackLength).toBe(beforeUndo);
      expect(
        page.sceneGraph.getNode(node.id)?.components.themeOverrides?.overrides,
      ).toEqual({ scheme: 'dark' });
    } finally {
      await doc.destroy();
    }
  });

  it('fails closed for missing, cross-group, dangling, and locked overrides', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'theme-fail-closed',
    });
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
        id: 'dark',
        name: 'Dark',
        groupId: 'scheme',
        sets: [{ setId: 'tokens', status: 'enabled' }],
      });
      const runner = new WorkspaceActionRunner(doc);
      const before = Y.encodeStateAsUpdate(doc.ydoc);
      const beforeUndo = doc.undo.undoStackLength;

      const results = await runner.run('Reject overrides', (mutation) => [
        setNodeTokenThemeOverride(doc, mutation, {
          pageId: 'missing',
          sceneTarget: { kind: 'node', nodeId: node.id },
          groupId: 'scheme',
          themeId: 'dark',
        }),
        setNodeTokenThemeOverride(doc, mutation, {
          pageId: page.id,
          sceneTarget: { kind: 'node', nodeId: node.id },
          groupId: 'density',
          themeId: 'dark',
        }),
        setNodeTokenThemeOverride(doc, mutation, {
          pageId: page.id,
          sceneTarget: { kind: 'node', nodeId: node.id },
          groupId: 'scheme',
          themeId: 'missing',
        }),
        setNodeTokenThemeOverride(doc, mutation, {
          pageId: page.id,
          sceneTarget: { kind: 'node', nodeId: locked.id },
          groupId: 'scheme',
          themeId: 'dark',
        }),
        setNodeTokenThemeOverride(doc, mutation, {
          pageId: page.id,
          sceneTarget: { kind: 'node', nodeId: dangling.id },
          groupId: 'scheme',
          themeId: 'dark',
        }),
      ]);
      expect(
        results.ok &&
          results.value.map((result) => (result.ok ? 'ok' : result.reason)),
      ).toEqual([
        'MissingPage',
        'ThemeGroupMismatch',
        'MissingTheme',
        'Locked',
        'DanglingThemeOverride',
      ]);
      expect(Y.encodeStateAsUpdate(doc.ydoc)).toEqual(before);
      expect(doc.undo.undoStackLength).toBe(beforeUndo);
    } finally {
      await doc.destroy();
    }
  });
});
