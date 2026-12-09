/**
 * A lock stops the user editing a layer; it does not stop a value the document
 * already declares from re-resolving. A locked bound layer follows its Token
 * through Token edits, Theme switches and undo / redo, with no diagnostic.
 */
import { describe, expect, it } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import { parseTokenId } from '@repo/engine/tokens';
import { WorkspaceTesting } from '../../src/testing';
import { WorkspaceActionRunner } from '../../src/mutations/WorkspaceActionRunner';
import type { WorkspaceMutationContext } from '../../src/mutations';
import {
  captureValueSourceResolutions,
  propagateAllValueSources,
  propagateChangedValueSources,
} from '../../src/operations/values/propagateValueSources';

type Doc = Awaited<ReturnType<typeof WorkspaceTesting.open>>;

async function run(
  doc: Doc,
  fn: (mutation: WorkspaceMutationContext) => unknown,
): Promise<void> {
  const result = await new WorkspaceActionRunner(doc).run('Act', fn);
  if (!result.ok) throw result.error.cause;
}

/** `locked` binds its width to `size`: 10 under Light, 30 under Dark. */
async function build(
  workspaceId: string,
  backend: 'yjs' | 'compact',
): Promise<Doc> {
  const doc =
    backend === 'compact'
      ? await WorkspaceTesting.openCompact({ workspaceId })
      : await WorkspaceTesting.open({ workspaceId });
  for (const [setId, source] of [
    ['light-set', '10'],
    ['dark-set', '30'],
  ] as const) {
    doc.tokenStore.addSet({ id: setId, name: setId, tokens: {} });
    const tokenId = parseTokenId(`${setId}-size`);
    doc.tokenStore.setToken(setId, tokenId, {
      id: tokenId,
      setId,
      path: 'size',
      name: 'size',
      type: 'number',
      value: { type: 'number', source },
    });
  }
  doc.tokenThemeStore.createGroup({ id: 'scheme', name: 'Scheme' });
  for (const [id, on, off] of [
    ['light', 'light-set', 'dark-set'],
    ['dark', 'dark-set', 'light-set'],
  ] as const)
    doc.tokenThemeStore.createTokenTheme({
      id,
      name: id,
      groupId: 'scheme',
      sets: [
        { setId: on, status: 'enabled' },
        { setId: off, status: 'disabled' },
      ],
    });
  doc.tokenThemeStore.selectTokenTheme('scheme', 'light');
  const graph = doc.getPages()[0]!.sceneGraph;
  await doc.atomic('Seed', () => {
    graph.addNode(
      Object.assign(
        createTestNode('rect', {
          appearance: { locked: true },
          valueSources: {
            sources: { 'transform:width': { source: '{size}' } },
          },
        }),
        { id: 'locked' },
      ),
    );
  });
  await run(doc, (mutation) => propagateAllValueSources(doc, mutation));
  return doc;
}

const width = (doc: Doc) =>
  doc.getPages()[0]!.sceneGraph.getNode('locked')?.components.transform.width;

describe('a locked bound layer', () => {
  for (const backend of ['yjs', 'compact'] as const) {
    it(`follows Token edits, Theme switches and undo / redo, ${backend}`, async () => {
      const doc = await build(`locked-binding-${backend}`, backend);
      try {
        expect(width(doc)).toBe(10);
        await run(doc, (mutation) => {
          const before = captureValueSourceResolutions(doc);
          const tokenId = parseTokenId('light-set-size');
          mutation.tokens().setToken('light-set', tokenId, {
            id: tokenId,
            setId: 'light-set',
            path: 'size',
            name: 'size',
            type: 'number',
            value: { type: 'number', source: '20' },
          });
          propagateChangedValueSources(doc, mutation, before);
        });
        expect(width(doc)).toBe(20);
        await run(doc, (mutation) => {
          const before = captureValueSourceResolutions(doc);
          mutation.tokens().setActiveTokenTheme('scheme', 'dark');
          propagateChangedValueSources(doc, mutation, before);
        });
        expect(width(doc)).toBe(30);
        expect(doc.propertySourceDiagnostics.getAll()).toEqual([]);
        doc.undo.undo();
        expect(width(doc)).toBe(20);
        doc.undo.undo();
        expect(width(doc)).toBe(10);
        doc.undo.redo();
        expect(width(doc)).toBe(20);
        expect(doc.propertySourceDiagnostics.getAll()).toEqual([]);
        expect(
          doc.getPages()[0]!.sceneGraph.getNode('locked')?.components.appearance
            .locked,
        ).toBe(true);
      } finally {
        await doc.destroy();
      }
    });
  }
});
