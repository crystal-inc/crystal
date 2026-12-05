import { describe, expect, it, vi } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import { parseTokenId, serializeTokenStore } from '@repo/engine/tokens';
import { setPropertySource, WorkspaceActionRunner } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';

import {
  commitTokenImport,
  readTokenFile,
} from '@/features/tokens/shared/operations/importExport';
import { addTestSet } from '../../_tokenTestUtils';

describe('token import replacement preflight', () => {
  it('rejects a malformed canonical token export before deleting or notifying', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `tokens-import-${crypto.randomUUID()}`,
    });
    addTestSet(doc.tokenStore, {
      id: 'existing',
      name: 'Existing',
      tokens: {},
    });
    const listener = vi.fn();
    doc.tokenStore.subscribe(listener);

    const file = new File(
      [
        JSON.stringify({
          kind: 'crystal-token-store',
          schemaVersion: 1,
          sets: { imported: { name: 'Imported', tokens: null } },
          modes: {},
          collections: {},
          activeModes: {},
          setStatuses: { imported: 'enabled' },
        }),
      ],
      'tokens.tokens.json',
      { type: 'application/json' },
    );

    const read = await readTokenFile(file);
    const result = read.ok
      ? await commitTokenImport(doc, read.file, 'replace')
      : read;

    expect(result.ok).toBe(false);
    expect(doc.tokenStore.getSet('existing')?.name).toBe('Existing');
    expect(listener).not.toHaveBeenCalled();
    await doc.destroy();
  });

  it('accepts only the canonical Token schema and replaces in one undo entry', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `tokens-import-${crypto.randomUUID()}`,
    });
    addTestSet(doc.tokenStore, {
      id: 'existing',
      name: 'Existing',
      tokens: {},
    });
    const beforeUndo = doc.undo.undoStackLength;
    const file = new File(
      [
        JSON.stringify({
          kind: 'crystal-token-store',
          schemaVersion: 1,
          tokens: {},
          tokenSets: { imported: { id: 'imported', name: 'Imported' } },
          themes: {},
          themeGroups: {},
          activeThemes: {},
          tokenSetOrder: ['imported'],
          tokenSetStatuses: { imported: 'enabled' },
        }),
      ],
      'tokens.crystal.json',
      { type: 'application/json' },
    );

    const read = await readTokenFile(file);
    const result = read.ok
      ? await commitTokenImport(doc, read.file, 'replace')
      : read;

    expect(result).toEqual({ ok: true });
    expect(doc.tokenStore.getSetOrder()).toEqual(['imported']);
    expect(doc.undo.undoStackLength).toBe(beforeUndo + 1);
    await doc.destroy();
  });

  it('[AL-PROBE-063] replaces a library and settles its bound current Flex geometry', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `tokens-import-layout-${crypto.randomUUID()}`,
    });
    const imported = await WorkspaceTesting.open({
      workspaceId: `tokens-import-source-${crypto.randomUUID()}`,
    });
    const invalidImported = await WorkspaceTesting.open({
      workspaceId: `tokens-import-invalid-${crypto.randomUUID()}`,
    });
    try {
      const page = doc.getPages()[0]!;
      const graph = page.sceneGraph;
      const layout = {
        ...DEFAULT_FLEX_LAYOUT,
        distribution: { mode: 'packed' as const, gap: 8 },
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
      };
      const frame = createNode('frame', {
        children: { flexLayout: layout },
      });
      frame.id = 'import-frame';
      const first = createNode('rect', {
        transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      });
      first.id = 'import-first';
      const second = createNode('rect', {
        transform: { x: 18, y: 0, width: 10, height: 10, rotation: 0 },
      });
      second.id = 'import-second';
      graph.addNode(frame);
      graph.addNode(first, frame.id);
      graph.addNode(second, frame.id);

      const addGapToken = (target: typeof doc, source: string) => {
        target.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
        const tokenId = parseTokenId('layout-gap');
        target.tokenStore.setToken('tokens', tokenId, {
          id: tokenId,
          setId: 'tokens',
          path: 'layout.gap',
          name: 'layout.gap',
          type: 'spacing',
          value: { type: 'spacing', source },
        });
      };
      addGapToken(doc, '8');
      addGapToken(imported, '20');
      addGapToken(invalidImported, '1 / 0');
      await new WorkspaceActionRunner(doc).run(
        'Bind imported gap',
        (mutation) =>
          setPropertySource(doc, mutation, {
            pageId: page.id,
            sceneTarget: { kind: 'node', nodeId: frame.id },
            bindingTarget: { kind: 'layout', field: 'gap' },
            authoredSource: '{layout.gap}',
          }),
      );

      const file = new File(
        [JSON.stringify(serializeTokenStore(imported.tokenStore))],
        'replacement.tokens.json',
        { type: 'application/json' },
      );
      const read = await readTokenFile(file);
      const result = read.ok
        ? await commitTokenImport(doc, read.file, 'replace')
        : read;

      expect(result).toEqual({ ok: true });
      expect(graph.getNode(second.id)?.components.transform.x).toBe(30);
      expect(
        graph.getNode(frame.id)?.components.children?.flexLayout,
      ).toMatchObject({ distribution: { gap: 20 } });
      expect(
        graph.getNode(frame.id)?.components.valueSources?.sources['layout:gap'],
      ).toEqual({ source: '{layout.gap}' });

      const beforeInvalidVersion = graph.getVersion();
      const invalidFile = new File(
        [JSON.stringify(serializeTokenStore(invalidImported.tokenStore))],
        'invalid-replacement.tokens.json',
        { type: 'application/json' },
      );
      const invalidRead = await readTokenFile(invalidFile);
      const invalidResult = invalidRead.ok
        ? await commitTokenImport(doc, invalidRead.file, 'replace')
        : invalidRead;

      expect(invalidResult).toEqual({ ok: true });
      expect(graph.getVersion()).toBe(beforeInvalidVersion);
      expect(graph.getNode(second.id)?.components.transform.x).toBe(30);
      expect(
        graph.getNode(frame.id)?.components.children?.flexLayout,
      ).toMatchObject({ distribution: { gap: 20 } });
      expect(
        graph.getNode(frame.id)?.components.valueSources?.sources['layout:gap'],
      ).toEqual({ source: '{layout.gap}' });
    } finally {
      await invalidImported.destroy();
      await imported.destroy();
      await doc.destroy();
    }
  });
});
