import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { createNode, setPlainTextOnYFragment } from '@repo/engine/nodes';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import { parseTokenId } from '@repo/engine/tokens';
import { createDefaultStroke } from '@repo/paint';
import {
  setActiveTextLayoutMetricsProvider,
  type TextLayoutMetricsRequest,
} from '@repo/renderer/text-metrics';
import { uniformValue } from '@repo/shared';
import {
  propagateValueSources,
  setPropertySource,
  WorkspaceActionRunner,
} from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { setNumericPropertySource } from '@/features/editor/core/operations/values';
import { TOKEN_GEOMETRY_PROPAGATION } from '@/features/editor/core/tokens/tokenGeometryPropagation';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { applyToken as applyTokenOperation } from '@/features/editor/core/operations/values/applyToken';
import {
  removeToken as removeTokenOperation,
  setActiveTokenTheme as setActiveTokenThemeOperation,
  setToken as setTokenOperation,
} from '@/features/editor/core/operations/values/authoring';

describe('token-driven Auto Layout geometry', () => {
  it('[AL-PROBE-063/081] settles and freezes current Flex geometry with the binding lifecycle', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'token-auto-layout-initial-binding',
    });
    try {
      const page = doc.getPages()[0]!;
      const graph = page.sceneGraph;
      const layout = {
        ...DEFAULT_FLEX_LAYOUT,
        distribution: { mode: 'packed' as const, gap: 8 },
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
        sizing: { horizontal: 'fixed' as const, vertical: 'fixed' as const },
      };
      const frame = createNode('frame', {
        transform: { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
        children: { flexLayout: layout },
      });
      frame.id = 'frame';
      const first = createNode('rect', {
        transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      });
      first.id = 'first';
      const second = createNode('rect', {
        transform: { x: 18, y: 0, width: 10, height: 10, rotation: 0 },
      });
      second.id = 'second';
      graph.addNode(frame);
      graph.addNode(first, frame.id);
      graph.addNode(second, frame.id);
      doc.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
      const tokenId = parseTokenId('layout-gap');
      const token = (source: string) => ({
        id: tokenId,
        setId: 'tokens',
        path: 'layout.gap',
        name: 'layout.gap',
        type: 'spacing' as const,
        value: { type: 'spacing' as const, source },
      });
      doc.tokenStore.setToken('tokens', tokenId, token('20'));
      const beforeUndo = doc.undo.undoStackLength;

      const result = await setNumericPropertySource({
        doc,
        pageId: page.id,
        sceneTarget: { kind: 'node', nodeId: frame.id },
        target: { kind: 'layout', field: 'gap' },
        text: '{layout.gap}',
      });

      expect(result.ok).toBe(true);
      expect(
        graph.getNode(frame.id)?.components.children?.flexLayout?.distribution
          .gap,
      ).toBe(20);
      expect(
        graph.getNode(frame.id)?.components.children?.flexLayout?.distribution
          .gap,
      ).toBe(20);
      expect(graph.getNode(second.id)?.components.transform.x).toBe(30);
      expect(doc.undo.undoStackLength).toBe(beforeUndo + 1);

      const unbound = await setNumericPropertySource({
        doc,
        pageId: page.id,
        sceneTarget: { kind: 'node', nodeId: frame.id },
        target: { kind: 'layout', field: 'gap' },
        text: null,
      });
      expect(unbound.ok).toBe(true);
      await new WorkspaceActionRunner(doc).run(
        'Update detached token',
        (mutation) => {
          mutation.tokens().setToken('tokens', tokenId, token('40'));
          propagateValueSources(
            doc,
            mutation,
            new Set(['layout.gap']),
            TOKEN_GEOMETRY_PROPAGATION,
          );
        },
      );
      expect(
        graph.getNode(frame.id)?.components.children?.flexLayout?.distribution
          .gap,
      ).toBe(20);
      expect(graph.getNode(second.id)?.components.transform.x).toBe(30);
      expect(
        graph.getNode(frame.id)?.components.valueSources?.sources['layout:gap'],
      ).toBeUndefined();

      await doc.undo.undoAsync();
      expect(
        graph.getNode(frame.id)?.components.children?.flexLayout?.distribution
          .gap,
      ).toBe(20);
      await doc.undo.undoAsync();
      expect(
        graph.getNode(frame.id)?.components.valueSources?.sources['layout:gap'],
      ).toEqual({ source: '{layout.gap}' });
      await doc.undo.undoAsync();
      expect(
        graph.getNode(frame.id)?.components.children?.flexLayout?.distribution
          .gap,
      ).toBe(8);
      expect(graph.getNode(second.id)?.components.transform.x).toBe(18);
      expect(
        graph.getNode(frame.id)?.components.valueSources?.sources['layout:gap'],
      ).toBeUndefined();
    } finally {
      await doc.destroy();
    }
  });

  it('[AL-PROBE-078] retains the last valid current geometry when a token becomes non-finite', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'token-auto-layout-atomic',
    });
    try {
      const page = doc.getPages()[0]!;
      const graph = page.sceneGraph;
      const layout = {
        ...DEFAULT_FLEX_LAYOUT,
        distribution: { mode: 'packed' as const, gap: 8 },
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
        sizing: { horizontal: 'fixed' as const, vertical: 'fixed' as const },
      };
      const frame = createNode('frame', {
        transform: { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
        children: { flexLayout: layout },
      });
      frame.id = 'frame';
      const first = createNode('rect', {
        transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      });
      first.id = 'first';
      const second = createNode('rect', {
        transform: { x: 18, y: 0, width: 10, height: 10, rotation: 0 },
      });
      second.id = 'second';
      graph.addNode(frame);
      graph.addNode(first, frame.id);
      graph.addNode(second, frame.id);
      doc.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
      const tokenId = parseTokenId('layout-gap');
      const token = (source: string) => ({
        id: tokenId,
        setId: 'tokens',
        path: 'layout.gap',
        name: 'layout.gap',
        type: 'spacing' as const,
        value: { type: 'spacing' as const, source },
      });
      doc.tokenStore.setToken('tokens', tokenId, token('8'));
      const runner = new WorkspaceActionRunner(doc);
      await runner.run('Bind gap', (mutation) =>
        setPropertySource(doc, mutation, {
          pageId: page.id,
          sceneTarget: { kind: 'node', nodeId: frame.id },
          bindingTarget: { kind: 'layout', field: 'gap' },
          authoredSource: '{layout.gap}',
        }),
      );
      const beforeUndo = doc.undo.undoStackLength;

      await runner.run('Update gap token', (mutation) => {
        mutation.tokens().setToken('tokens', tokenId, token('20'));
        propagateValueSources(
          doc,
          mutation,
          new Set(['layout.gap']),
          TOKEN_GEOMETRY_PROPAGATION,
        );
      });

      expect(
        graph.getNode(frame.id)?.components.children?.flexLayout?.distribution
          .gap,
      ).toBe(20);
      expect(graph.getNode(second.id)?.components.transform.x).toBe(30);
      expect(doc.undo.undoStackLength).toBe(beforeUndo + 1);

      await runner.run('Reject non-finite gap token', (mutation) => {
        mutation.tokens().setToken('tokens', tokenId, token('1 / 0'));
        propagateValueSources(
          doc,
          mutation,
          new Set(['layout.gap']),
          TOKEN_GEOMETRY_PROPAGATION,
        );
      });
      expect(
        graph.getNode(frame.id)?.components.children?.flexLayout?.distribution
          .gap,
      ).toBe(20);
      expect(
        graph.getNode(frame.id)?.components.children?.flexLayout?.distribution
          .gap,
      ).toBe(20);
      expect(graph.getNode(second.id)?.components.transform.x).toBe(30);
      expect(
        graph.getNode(frame.id)?.components.valueSources?.sources['layout:gap'],
      ).toEqual({ source: '{layout.gap}' });

      await doc.undo.undoAsync();
      expect(
        graph.getNode(frame.id)?.components.children?.flexLayout?.distribution
          .gap,
      ).toBe(20);

      await doc.undo.undoAsync();
      expect(
        graph.getNode(frame.id)?.components.children?.flexLayout?.distribution
          .gap,
      ).toBe(8);
      expect(graph.getNode(second.id)?.components.transform.x).toBe(18);
      expect(
        graph.getNode(frame.id)?.components.valueSources?.sources['layout:gap'],
      ).toEqual({ source: '{layout.gap}' });
    } finally {
      await doc.destroy();
    }
  });

  it('[AL-PROBE-076/080] excludes a token-hidden child from gap and Hug without mutating descendants', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'token-auto-layout-visibility',
    });
    const page = doc.getPages()[0]!;
    const graph = page.sceneGraph;
    const detach = attachSceneGraph(graph);
    setCurrentDoc(doc);
    try {
      const layout = {
        ...DEFAULT_FLEX_LAYOUT,
        distribution: { mode: 'packed' as const, gap: 8 },
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
        wrap: true,
        counterAxis: { mode: 'auto' as const, gap: 8 },
        sizing: { horizontal: 'fixed' as const, vertical: 'hug' as const },
      };
      const frame = createNode('frame', {
        transform: { x: 0, y: 0, width: 28, height: 28, rotation: 0 },
        children: { flexLayout: layout },
      });
      frame.id = 'visibility-frame';
      const first = createNode('rect', {
        transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      });
      first.id = 'visibility-first';
      const middle = createNode('frame', {
        transform: { x: 18, y: 0, width: 10, height: 10, rotation: 0 },
        themeOverrides: { overrides: { scheme: 'hidden' } },
      });
      middle.id = 'visibility-middle';
      const descendant = createNode('rect', {
        transform: { x: 0, y: 0, width: 4, height: 4, rotation: 0 },
      });
      descendant.id = 'visibility-descendant';
      const last = createNode('rect', {
        transform: { x: 0, y: 18, width: 10, height: 10, rotation: 0 },
      });
      last.id = 'visibility-last';
      graph.addNode(frame);
      graph.addNode(first, frame.id);
      graph.addNode(middle, frame.id);
      graph.addNode(descendant, middle.id);
      graph.addNode(last, frame.id);

      doc.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
      doc.tokenStore.addSet({
        id: 'hidden-tokens',
        name: 'Hidden Tokens',
        tokens: {},
      });
      const tokenId = parseTokenId('item-visible');
      const hiddenTokenId = parseTokenId('item-hidden');
      const token = (setId: string, id: typeof tokenId, source: string) => ({
        id,
        setId,
        path: 'item.visible',
        name: 'item.visible',
        type: 'boolean' as const,
        value: { type: 'boolean' as const, source },
      });
      doc.tokenStore.setToken(
        'tokens',
        tokenId,
        token('tokens', tokenId, 'true'),
      );
      doc.tokenStore.setToken(
        'hidden-tokens',
        hiddenTokenId,
        token('hidden-tokens', hiddenTokenId, 'false'),
      );
      doc.tokenStore.addTokenThemeGroup({
        id: 'scheme',
        name: 'Scheme',
        themeIds: ['shown', 'hidden'],
      });
      doc.tokenStore.addTokenTheme({
        id: 'shown',
        name: 'Shown',
        groupId: 'scheme',
        sets: [
          { setId: 'tokens', status: 'enabled' },
          { setId: 'hidden-tokens', status: 'disabled' },
        ],
      });
      doc.tokenStore.addTokenTheme({
        id: 'hidden',
        name: 'Hidden',
        groupId: 'scheme',
        sets: [
          { setId: 'tokens', status: 'disabled' },
          { setId: 'hidden-tokens', status: 'enabled' },
        ],
      });
      doc.tokenStore.setActiveTokenTheme('scheme', 'shown');

      const applied = await applyTokenOperation({
        nodeId: middle.id,
        tokenPath: 'item.visible',
        tokenSetId: 'tokens',
        target: { kind: 'appearance-visibility' },
      });

      expect(applied).toEqual({ ok: true });
      expect(graph.getNode(middle.id)?.components.appearance.visible).toBe(
        false,
      );
      expect(graph.getNode(last.id)?.components.transform.x).toBe(18);
      expect(graph.getNode(last.id)?.components.transform.y).toBe(0);
      expect(graph.getNode(frame.id)?.components.transform.height).toBe(10);
      expect(graph.getNode(descendant.id)?.components.appearance.visible).toBe(
        true,
      );
      expect(
        graph.getNode(middle.id)?.components.valueSources?.sources[
          'appearance-visibility'
        ],
      ).toEqual({ source: '{item.visible}' });

      await doc.undo.undoAsync();
      expect(graph.getNode(middle.id)?.components.appearance.visible).toBe(
        true,
      );
      expect(graph.getNode(last.id)?.components.transform.x).toBe(0);
      expect(graph.getNode(last.id)?.components.transform.y).toBe(18);
      expect(graph.getNode(frame.id)?.components.transform.height).toBe(28);
    } finally {
      detach();
      setCurrentDoc(null);
      await doc.destroy();
    }
  });

  it('[AL-PROBE-063] settles public apply, update, and removal in their labeled actions', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'public-token-auto-layout',
    });
    const page = doc.getPages()[0]!;
    const graph = page.sceneGraph;
    const detach = attachSceneGraph(graph);
    setCurrentDoc(doc);
    try {
      const layout = {
        ...DEFAULT_FLEX_LAYOUT,
        distribution: { mode: 'packed' as const, gap: 8 },
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
        sizing: { horizontal: 'fixed' as const, vertical: 'fixed' as const },
      };
      const frame = createNode('frame', {
        transform: { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
        children: { flexLayout: layout },
      });
      frame.id = 'public-frame';
      const first = createNode('rect', {
        transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      });
      first.id = 'public-first';
      const second = createNode('rect', {
        transform: { x: 18, y: 0, width: 10, height: 10, rotation: 0 },
      });
      second.id = 'public-second';
      graph.addNode(frame);
      graph.addNode(first, frame.id);
      graph.addNode(second, frame.id);
      doc.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
      doc.tokenStore.addSet({
        id: 'dark-tokens',
        name: 'Dark Tokens',
        tokens: {},
      });
      const tokenId = parseTokenId('public-gap');
      const darkTokenId = parseTokenId('public-gap-dark');
      const token = (setId: string, id: typeof tokenId, source: string) => ({
        id,
        setId,
        path: 'layout.public-gap',
        name: 'layout.public-gap',
        type: 'spacing' as const,
        value: { type: 'spacing' as const, source },
      });
      doc.tokenStore.setToken(
        'tokens',
        tokenId,
        token('tokens', tokenId, '20'),
      );
      doc.tokenStore.setToken(
        'dark-tokens',
        darkTokenId,
        token('dark-tokens', darkTokenId, '48'),
      );
      doc.tokenStore.addTokenThemeGroup({
        id: 'scheme',
        name: 'Scheme',
        themeIds: ['light', 'dark'],
      });
      doc.tokenStore.addTokenTheme({
        id: 'light',
        name: 'Light',
        groupId: 'scheme',
        sets: [
          { setId: 'tokens', status: 'enabled' },
          { setId: 'dark-tokens', status: 'disabled' },
        ],
      });
      doc.tokenStore.addTokenTheme({
        id: 'dark',
        name: 'Dark',
        groupId: 'scheme',
        sets: [
          { setId: 'tokens', status: 'disabled' },
          { setId: 'dark-tokens', status: 'enabled' },
        ],
      });
      doc.tokenStore.setActiveTokenTheme('scheme', 'light');

      const applied = await applyTokenOperation({
        nodeId: frame.id,
        tokenPath: 'layout.public-gap',
        tokenSetId: 'tokens',
        target: { kind: 'layout', field: 'gap' },
      });
      expect(applied).toEqual({ ok: true });
      expect(graph.getNode(second.id)?.components.transform.x).toBe(30);
      expect(
        graph.getNode(frame.id)?.components.children?.flexLayout,
      ).toMatchObject({ distribution: { gap: 20 } });

      const updated = await setTokenOperation({
        setId: 'tokens',
        tokenId,
        path: 'layout.public-gap',
        token: token('tokens', tokenId, '32'),
      });
      expect(updated.ok).toBe(true);
      expect(graph.getNode(second.id)?.components.transform.x).toBe(42);
      expect(
        graph.getNode(frame.id)?.components.children?.flexLayout,
      ).toMatchObject({ distribution: { gap: 32 } });

      const switched = await setActiveTokenThemeOperation({
        themeGroupId: 'scheme',
        themeId: 'dark',
      });
      expect(switched.ok).toBe(true);
      expect(graph.getNode(second.id)?.components.transform.x).toBe(58);
      expect(
        graph.getNode(frame.id)?.components.children?.flexLayout,
      ).toMatchObject({ distribution: { gap: 48 } });

      const removed = await removeTokenOperation({ tokenId });
      expect(removed.ok).toBe(true);
      expect(graph.getNode(second.id)?.components.transform.x).toBe(58);
      expect(
        graph.getNode(frame.id)?.components.valueSources?.sources['layout:gap'],
      ).toEqual({ source: '{layout.public-gap}' });
    } finally {
      detach();
      setCurrentDoc(null);
      await doc.destroy();
    }
  });

  it('[AL-PROBE-063/078] rejects an invalid public binding without semantic or geometry writes', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'public-invalid-layout-token',
    });
    const page = doc.getPages()[0]!;
    const graph = page.sceneGraph;
    const detach = attachSceneGraph(graph);
    setCurrentDoc(doc);
    try {
      const layout = {
        ...DEFAULT_FLEX_LAYOUT,
        distribution: { mode: 'packed' as const, gap: 8 },
      };
      const frame = createNode('frame', {
        children: { flexLayout: layout },
      });
      frame.id = 'invalid-frame';
      graph.addNode(frame);
      doc.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
      const tokenId = parseTokenId('invalid-gap');
      doc.tokenStore.setToken('tokens', tokenId, {
        id: tokenId,
        setId: 'tokens',
        path: 'layout.invalid-gap',
        name: 'layout.invalid-gap',
        type: 'spacing',
        value: { type: 'spacing', source: '1 / 0' },
      });
      const beforeVersion = graph.getVersion();
      const beforeUndo = doc.undo.undoStackLength;

      const result = await applyTokenOperation({
        nodeId: frame.id,
        tokenPath: 'layout.invalid-gap',
        tokenSetId: 'tokens',
        target: { kind: 'layout', field: 'gap' },
      });

      expect(result.ok).toBe(false);
      expect(graph.getVersion()).toBe(beforeVersion);
      expect(doc.undo.undoStackLength).toBe(beforeUndo);
      expect(
        graph.getNode(frame.id)?.components.children?.flexLayout?.distribution
          .gap,
      ).toBe(8);
      expect(
        graph.getNode(frame.id)?.components.valueSources?.sources['layout:gap'],
      ).toBeUndefined();
    } finally {
      detach();
      setCurrentDoc(null);
      await doc.destroy();
    }
  });

  it('[AL-PROBE-045] reflows sibling position and Hug width after a theme-driven text metric change', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'theme-text-metric-reflow',
    });
    const page = doc.getPages()[0]!;
    const graph = page.sceneGraph;
    const detach = attachSceneGraph(graph);
    setCurrentDoc(doc);
    try {
      const layout = {
        ...DEFAULT_FLEX_LAYOUT,
        distribution: { mode: 'packed' as const, gap: 4 },
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
        sizing: { horizontal: 'hug' as const, vertical: 'hug' as const },
      };
      const frame = createNode('frame', {
        transform: { x: 0, y: 0, width: 21, height: 20, rotation: 0 },
        children: { flexLayout: layout },
      });
      frame.id = 'text-metric-frame';
      const text = createNode('text', {
        transform: { x: 0, y: 0, width: 7, height: 10, rotation: 0 },
      });
      text.id = 'metric-text';
      setPlainTextOnYFragment(text.components.text!.doc, 'MMMM');
      const sibling = createNode('rect', {
        transform: { x: 11, y: 0, width: 10, height: 10, rotation: 0 },
      });
      sibling.id = 'metric-sibling';
      graph.addNode(frame);
      graph.addNode(text, frame.id);
      graph.addNode(sibling, frame.id);

      for (const [mode, source] of [
        ['small', '10'],
        ['large', '30'],
      ] as const) {
        const setId = `${mode}-tokens`;
        const tokenId = parseTokenId(`${mode}-font-size`);
        doc.tokenStore.addSet({ id: setId, name: setId, tokens: {} });
        doc.tokenStore.setToken(setId, tokenId, {
          id: tokenId,
          setId,
          path: 'text.metric-size',
          name: 'text.metric-size',
          type: 'fontSize',
          value: { type: 'fontSize', source },
        });
      }
      doc.tokenStore.addTokenThemeGroup({
        id: 'scale',
        name: 'Scale',
        themeIds: ['small', 'large'],
      });
      for (const mode of ['small', 'large'] as const) {
        const other = mode === 'small' ? 'large' : 'small';
        doc.tokenStore.addTokenTheme({
          id: mode,
          name: mode,
          groupId: 'scale',
          sets: [
            { setId: `${mode}-tokens`, status: 'enabled' },
            { setId: `${other}-tokens`, status: 'disabled' },
          ],
        });
      }
      doc.tokenStore.setActiveTokenTheme('scale', 'small');
      const measuredRevisions: number[] = [];
      setActiveTextLayoutMetricsProvider({
        internFont: () => 0,
        measureText: (request: TextLayoutMetricsRequest) => {
          measuredRevisions.push(request.revision);
          const width = request.revision === 0 ? 24 : 72;
          return {
            revision: request.revision,
            logicalSize: { width, height: 10 },
            firstLine: { blockSize: 10, baselineFromTop: 8 },
          };
        },
      });
      await new WorkspaceActionRunner(doc).run('Bind text metric', (mutation) =>
        setPropertySource(
          doc,
          mutation,
          {
            pageId: page.id,
            sceneTarget: { kind: 'node', nodeId: text.id },
            bindingTarget: { kind: 'text', field: 'fontSize' },
            authoredSource: '{text.metric-size}',
          },
          TOKEN_GEOMETRY_PROPAGATION,
        ),
      );
      const smallTextWidth = graph.getNode(text.id)!.components.transform.width;
      const smallSiblingX = graph.getNode(sibling.id)!.components.transform.x;
      const smallFrameWidth = graph.getNode(frame.id)!.components.transform
        .width;

      const switched = await setActiveTokenThemeOperation({
        themeGroupId: 'scale',
        themeId: 'large',
      });

      expect(switched.ok).toBe(true);
      expect(
        graph.getNode(text.id)!.components.transform.width,
      ).toBeGreaterThan(smallTextWidth);
      expect(graph.getNode(sibling.id)!.components.transform.x).toBeGreaterThan(
        smallSiblingX,
      );
      expect(
        graph.getNode(frame.id)!.components.transform.width,
      ).toBeGreaterThan(smallFrameWidth);
      expect(
        graph.getNode(text.id)?.components.valueSources?.sources[
          'text:fontSize'
        ],
      ).toEqual({ source: '{text.metric-size}' });
      expect(measuredRevisions).toEqual([0, 1]);
    } finally {
      setActiveTextLayoutMetricsProvider(null);
      detach();
      setCurrentDoc(null);
      await doc.destroy();
    }
  });

  it('[AL-PROBE-100/101] atomically settles mode-driven bounds, padding, and included stroke across reload', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'public-theme-hard-minimum',
    });
    const page = doc.getPages()[0]!;
    const graph = page.sceneGraph;
    const detach = attachSceneGraph(graph);
    setCurrentDoc(doc);
    try {
      const layout = {
        ...DEFAULT_FLEX_LAYOUT,
        padding: { top: 0, right: 5, bottom: 0, left: 5 },
        strokesIncludedInLayout: true,
        sizing: { horizontal: 'fixed' as const, vertical: 'fixed' as const },
      };
      const frame = createNode('frame', {
        transform: { x: 0, y: 0, width: 50, height: 20, rotation: 0 },
        children: { flexLayout: layout },
        strokes: {
          strokes: [
            {
              ...createDefaultStroke(),
              referenceId: 'outline',
              position: 'inside',
              weight: uniformValue(1),
            },
          ],
        },
      });
      frame.id = 'hard-min-frame';
      graph.addNode(frame);

      const values = {
        light: {
          paddingLeft: ['spacing', '5'],
          paddingRight: ['spacing', '5'],
          minWidth: ['sizing', '30'],
          maxWidth: ['sizing', '80'],
          stroke: ['strokeWidth', '1'],
        },
        dark: {
          paddingLeft: ['spacing', '60'],
          paddingRight: ['spacing', '60'],
          minWidth: ['sizing', '120'],
          maxWidth: ['sizing', '100'],
          stroke: ['strokeWidth', '10'],
        },
      } as const;
      for (const mode of ['light', 'dark'] as const) {
        const setId = `${mode}-tokens`;
        doc.tokenStore.addSet({ id: setId, name: setId, tokens: {} });
        for (const [name, [type, source]] of Object.entries(values[mode])) {
          const tokenId = parseTokenId(`${mode}-${name}`);
          doc.tokenStore.setToken(setId, tokenId, {
            id: tokenId,
            setId,
            path: `layout.${name}`,
            name: `layout.${name}`,
            type,
            value: { type, source } as never,
          });
        }
      }
      doc.tokenStore.addTokenThemeGroup({
        id: 'scheme',
        name: 'Scheme',
        themeIds: ['light', 'dark'],
      });
      for (const mode of ['light', 'dark'] as const) {
        const other = mode === 'light' ? 'dark' : 'light';
        doc.tokenStore.addTokenTheme({
          id: mode,
          name: mode,
          groupId: 'scheme',
          sets: [
            { setId: `${mode}-tokens`, status: 'enabled' },
            { setId: `${other}-tokens`, status: 'disabled' },
          ],
        });
      }
      doc.tokenStore.setActiveTokenTheme('scheme', 'light');
      const runner = new WorkspaceActionRunner(doc);
      await runner.run('Bind hard-minimum inputs', (mutation) => {
        const bind = (
          bindingTarget: Parameters<
            typeof setPropertySource
          >[2]['bindingTarget'],
          path: string,
        ) =>
          setPropertySource(
            doc,
            mutation,
            {
              pageId: page.id,
              sceneTarget: { kind: 'node', nodeId: frame.id },
              bindingTarget,
              authoredSource: `{layout.${path}}`,
            },
            TOKEN_GEOMETRY_PROPAGATION,
          );
        bind({ kind: 'layout', field: 'paddingLeft' }, 'paddingLeft');
        bind({ kind: 'layout', field: 'paddingRight' }, 'paddingRight');
        bind({ kind: 'transform', field: 'minWidth' }, 'minWidth');
        bind({ kind: 'transform', field: 'maxWidth' }, 'maxWidth');
        bind(
          { kind: 'stroke', strokeKey: 'outline', field: 'width' },
          'stroke',
        );
      });
      expect(graph.getNode(frame.id)?.components.transform.width).toBe(50);
      const beforeSwitchUndo = doc.undo.undoStackLength;

      const switched = await setActiveTokenThemeOperation({
        themeGroupId: 'scheme',
        themeId: 'dark',
      });

      expect(switched.ok).toBe(true);
      expect(doc.undo.undoStackLength).toBe(beforeSwitchUndo + 1);
      const dark = graph.getNode(frame.id)!;
      expect(dark.components.transform.width).toBe(140);
      expect(dark.components.children?.flexLayout?.padding).toMatchObject({
        left: 60,
        right: 60,
      });
      expect(dark.components.layoutChild?.bounds.horizontal).toMatchObject({
        min: 120,
        max: 100,
      });
      expect(dark.components.strokes?.strokes[0]?.weight).toEqual(
        uniformValue(10),
      );
      expect(
        Object.keys(dark.components.valueSources?.sources ?? {}),
      ).toHaveLength(5);

      const reloaded = await WorkspaceTesting.openFromUpdate(
        { workspaceId: 'public-theme-hard-minimum-reloaded' },
        Y.encodeStateAsUpdate(doc.ydoc),
      );
      try {
        const restored = reloaded
          .getPage(page.id)!
          .sceneGraph.getNode(frame.id)!;
        expect(restored.components.transform.width).toBe(140);
        expect(restored.components.children?.flexLayout?.padding).toMatchObject(
          {
            left: 60,
            right: 60,
          },
        );
        expect(
          restored.components.layoutChild?.bounds.horizontal,
        ).toMatchObject({
          min: 120,
          max: 100,
        });
        expect(restored.components.strokes?.strokes[0]?.weight).toEqual(
          uniformValue(10),
        );
        expect(
          Object.keys(restored.components.valueSources?.sources ?? {}),
        ).toHaveLength(5);
      } finally {
        await reloaded.destroy();
      }

      await doc.undo.undoAsync();
      const light = graph.getNode(frame.id)!;
      expect(light.components.transform.width).toBe(50);
      expect(light.components.children?.flexLayout?.padding).toMatchObject({
        left: 5,
        right: 5,
      });
      expect(light.components.layoutChild?.bounds.horizontal).toMatchObject({
        min: 30,
        max: 80,
      });
      expect(light.components.strokes?.strokes[0]?.weight).toEqual(
        uniformValue(1),
      );
      expect(
        Object.keys(light.components.valueSources?.sources ?? {}),
      ).toHaveLength(5);
    } finally {
      detach();
      setCurrentDoc(null);
      await doc.destroy();
    }
  });
});
