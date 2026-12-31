import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { createTestNode } from '@repo/engine/testing';
import { parseTokenId } from '@repo/engine/tokens';
import { WorkspaceActionRunner } from '../../src/mutations/WorkspaceActionRunner';
import { reconcileAllPropertySourceDiagnostics } from '../../src/operations/values/propagateValueSources';
import { setPropertySource } from '../../src/operations/values/setPropertySource';
import { WorkspaceTesting } from '../../src/testing';

const TOKEN_ID = parseTokenId('card-size');

/**
 * A card with its width bound to `card.size`, a plain neighbour, an empty
 * history, and every binding just checked.
 */
async function openBoundCard(backend: 'yjs' | 'compact') {
  const options = { workspaceId: `refresh-diagnostics-${backend}` };
  const doc = await (backend === 'compact'
    ? WorkspaceTesting.openCompact(options)
    : WorkspaceTesting.open(options));
  const page = doc.getPages()[0]!;
  const graph = page.sceneGraph;
  for (const id of ['card', 'neighbour'])
    graph.addNode({ ...createTestNode('rect'), id });
  doc.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
  const setSize = (source: string) =>
    doc.tokenStore.setToken('tokens', TOKEN_ID, {
      id: TOKEN_ID,
      setId: 'tokens',
      path: 'card.size',
      name: 'card.size',
      type: 'sizing',
      value: { type: 'sizing', source },
    });
  setSize('40px');
  const address = {
    pageId: page.id,
    sceneTarget: { kind: 'node', nodeId: 'card' },
    bindingTarget: { kind: 'transform', field: 'width' },
  } as const;
  const bound = await new WorkspaceActionRunner(doc).run('Bind', (mutation) =>
    setPropertySource(doc, mutation, {
      ...address,
      authoredSource: '{card.size}',
    }),
  );
  expect(bound.ok).toBe(true);
  doc.undo.clear();
  reconcileAllPropertySourceDiagnostics(doc);
  // Every binding a check visits is asked for its source.
  const checks = vi.spyOn(doc.valueSourceIndex, 'getSource');
  const move = (x: number) =>
    doc.atomic('Move', () => graph.updateComponent('card', 'transform', { x }));
  return { doc, graph, address, setSize, checks, move };
}

describe.each(['yjs', 'compact'] as const)(
  'binding diagnostics after undo and redo (%s)',
  (backend) => {
    it('visits no binding when only transforms changed', async () => {
      const { doc, graph, checks, move } = await openBoundCard(backend);
      try {
        await move(120);
        await doc.atomic('Resize', () =>
          graph.updateComponent('neighbour', 'transform', { height: 77 }),
        );
        for (const step of ['undoAsync', 'redoAsync', 'undoAsync'] as const) {
          await doc.undo[step]();
          await doc.undo[step]();
        }
        expect(checks).not.toHaveBeenCalled();
        expect(doc.propertySourceDiagnostics.getAll()).toEqual([]);
      } finally {
        await doc.destroy();
      }
    });

    it('visits only the bindings a changed layer can reach', async () => {
      const { doc, graph, address, checks, move } =
        await openBoundCard(backend);
      try {
        const changes: Record<string, [() => void, boolean]> = {
          'another layer': [
            () =>
              graph.updateComponent('neighbour', 'appearance', {
                opacity: 0.5,
              }),
            false,
          ],
          'an added layer': [
            () => graph.addNode({ ...createTestNode('frame'), id: 'frame' }),
            false,
          ],
          'the bound layer': [
            () => graph.updateComponent('card', 'appearance', { opacity: 0.5 }),
            true,
          ],
          'its parent': [() => graph.moveNode('card', 'frame'), true],
          'what it does not inherit': [
            () =>
              graph.updateComponent('frame', 'appearance', { opacity: 0.5 }),
            false,
          ],
          'what it inherits': [
            () =>
              graph.updateComponent('frame', 'themeOverrides', {
                overrides: { scheme: 'dark' },
              }),
            true,
          ],
        };
        for (const [index, [name, [change, reaches]]] of Object.entries(
          changes,
        ).entries()) {
          await move(index + 1);
          doc.writeOutsideHistory(change);
          checks.mockClear();
          await doc.undo.undoAsync();
          expect(checks.mock.calls, name).toEqual(reaches ? [[address]] : []);
        }
      } finally {
        await doc.destroy();
      }
    });

    it('checks every binding once after a Token or page change, then stops', async () => {
      const { doc, setSize, checks, move } = await openBoundCard(backend);
      try {
        const changes: Record<string, () => void> = {
          'a Token': () => setSize('48px'),
          'the base font size': () => doc.tokenStore.setBaseFontSize(20),
          'an added page': () => void doc.addPage('Second'),
        };
        for (const [index, [name, change]] of Object.entries(
          changes,
        ).entries()) {
          await move(index + 1);
          doc.writeOutsideHistory(change);
          checks.mockClear();
          await doc.undo.undoAsync();
          expect(checks, name).toHaveBeenCalled();
          checks.mockClear();
          await doc.undo.redoAsync();
          expect(checks, name).not.toHaveBeenCalled();
        }
      } finally {
        await doc.destroy();
      }
    });

    it('finds what a direct write broke when the undo itself is only a move', async () => {
      const { doc, address, setSize, checks, move } =
        await openBoundCard(backend);
      try {
        await move(120);
        // A write that settles no binding, as one arriving from a peer.
        doc.writeOutsideHistory(() => setSize('50%'));
        expect(doc.propertySourceDiagnostics.get(address)).toBeUndefined();

        await doc.undo.undoAsync();
        expect(doc.propertySourceDiagnostics.get(address)).toMatchObject({
          code: 'missing-basis',
        });

        // While a binding is diagnosed, every undo checks again.
        checks.mockClear();
        await doc.undo.redoAsync();
        expect(checks).toHaveBeenCalled();
      } finally {
        await doc.destroy();
      }
    });

    it('checks once for a whole rolled-back action, however many steps it had', async () => {
      const { doc, graph, checks } = await openBoundCard(backend);
      try {
        const popped = vi.fn();
        doc.undo.on('stack-item-popped', popped);
        await expect(
          doc.atomic('Fails', async () => {
            for (const opacity of [0.2, 0.4, 0.6]) {
              graph.updateComponent('card', 'appearance', { opacity });
              doc.undo.stopCapturing();
              await Promise.resolve();
            }
            throw new Error('rejected');
          }),
        ).rejects.toThrow('rejected');
        expect(popped.mock.calls.length).toBeGreaterThan(0);
        expect(checks).toHaveBeenCalledTimes(1);
        expect(graph.getNode('card')?.components.appearance.opacity).toBe(1);
      } finally {
        await doc.destroy();
      }
    });
  },
);

it('checks again after a peer changed a Token or a layer', async () => {
  const { doc, address, checks, move } = await openBoundCard('yjs');
  const peer = await WorkspaceTesting.openFromUpdate(
    { workspaceId: 'refresh-diagnostics-yjs' },
    doc.captureSnapshot().update,
  );
  try {
    await move(120);
    const before = Y.encodeStateVector(peer.ydoc);
    peer.tokenStore.removeToken(TOKEN_ID);
    Y.applyUpdate(doc.ydoc, Y.encodeStateAsUpdate(peer.ydoc, before));

    checks.mockClear();
    await doc.undo.undoAsync();
    expect(checks).toHaveBeenCalled();
    expect(doc.propertySourceDiagnostics.get(address)).toMatchObject({
      code: 'missing-reference',
    });
  } finally {
    await peer.destroy();
    await doc.destroy();
  }
});
