/**
 * A patch that touches Token Sets re-resolves the consumers whose inputs it
 * moved; finding them costs those consumers, not the document.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { reconcileValueSources, type WorkspaceDoc } from '@repo/workspace';
import { createTestNode } from '@repo/engine/testing';
import { parseTokenId, type TokenSet } from '@repo/engine/tokens';
import { applyPatch } from '../../src/scene/applyPatch';

const BULK = 200;
const EXTRA = 5;

let doc: WorkspaceDoc;
afterEach(async () => {
  await doc?.destroy();
});

function numberSet(id: string, count: number, offset: number): TokenSet {
  return {
    id,
    name: id,
    tokens: Object.fromEntries(
      Array.from({ length: count }, (_, index) => {
        const tokenId = parseTokenId(`${id}-${index}`);
        return [
          tokenId,
          {
            id: tokenId,
            setId: id,
            path: `${id}.${index}`,
            name: `${index}`,
            type: 'number',
            value: { type: 'number', source: String(index + offset) },
          },
        ];
      }),
    ),
  } as TokenSet;
}

async function open(workspaceId: string) {
  doc = await WorkspaceTesting.open({ workspaceId });
  doc.tokenStore.addSet(numberSet('space', 20, 1));
  doc.tokenStore.addSet(numberSet('extra', 1, 100));
  const graph = doc.getPages()[0]!.sceneGraph;
  graph.batchUpdate(() => {
    for (let index = 0; index < BULK + EXTRA; index++) {
      const source =
        index === 0
          ? '2rem'
          : index <= EXTRA
            ? '{extra.0}'
            : `{space.${index % 20}}`;
      const node = createTestNode('rect', {
        valueSources: { sources: { 'transform:width': { source } } },
      });
      node.id = `n${index}`;
      graph.addNode(node);
    }
  });
  await doc.atomic('Settle', () => {
    reconcileValueSources(doc, { kind: 'environment' });
  });
  return graph;
}

describe('applyPatch Token propagation', () => {
  it('reads only the consumers of a Set whose status the patch changed', async () => {
    const graph = await open('patch-scoped-status');
    expect(graph.getNode('n1')?.components.transform.width).toBe(100);
    const reads = vi.spyOn(doc.tokenStore, 'getResolutionSnapshot');
    const result = await applyPatch(
      doc,
      [
        { op: 'tokenSet', action: 'update', id: 'extra', status: 'disabled' },
        {
          op: 'token',
          action: 'set',
          setId: 'space',
          token: {
            path: 'space.6',
            type: 'number',
            value: { type: 'number', source: '60' },
          },
        },
      ],
      { label: 'Agent', authority: { kind: 'agent' } },
    );
    expect(result.rejected).toEqual([]);
    expect(graph.getNode('n6')?.components.transform.width).toBe(60);
    // `extra` paths and `space.6` consumers, never the whole document.
    expect(reads.mock.calls.length).toBeLessThanOrEqual(
      2 * (EXTRA + BULK / 20 + 1),
    );
  });

  it('re-resolves every consumer when the base font size changes', async () => {
    const graph = await open('patch-base-font');
    expect(graph.getNode('n0')?.components.transform.width).toBe(32);
    const result = await applyPatch(doc, [{ op: 'baseFontSize', value: 20 }], {
      label: 'Agent',
    });
    expect(result.rejected).toEqual([]);
    expect(graph.getNode('n0')?.components.transform.width).toBe(40);
  });
});
