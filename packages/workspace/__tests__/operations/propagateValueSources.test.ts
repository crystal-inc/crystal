/**
 * `propagateValueSources` re-resolves a node's `valueSources` against the
 * current token store when the tokens (or active mode) change. These
 * tests drive the real workspace write path (`doc.atomic` → `updateComponent`)
 * so the value-source index is populated by the live hooks, then assert the
 * cached component value tracks the new resolution.
 */

import { describe, it, expect } from 'vitest';
import * as Y from 'yjs';
import {
  yXmlFragmentToProsemirrorJSON,
  prosemirrorJSONToYXmlFragment,
} from 'y-prosemirror';
import { WorkspaceTesting } from '../../src/testing';
import { propagateValueSources } from '../../src/operations/values/propagateValueSources';
import { WorkspaceActionRunner } from '../../src/mutations/WorkspaceActionRunner';
import {
  cloneNode,
  createNode,
  textSchema,
  type BaseNode,
} from '@repo/engine/nodes';
import type { SceneGraph } from '@repo/engine/scene';
import { parseTokenId, type Token } from '@repo/engine/tokens';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';

function setToken(
  doc: Awaited<ReturnType<typeof WorkspaceTesting.open>>,
  setId: string,
  path: string,
  token: Token,
): void {
  const tokenId = parseTokenId(`var-${path}`);
  doc.tokenStore.setToken(setId, tokenId, {
    ...token,
    id: tokenId,
    setId,
    path,
    name: path,
  });
}

function rect(id: string): BaseNode {
  return {
    id,
    type: 'rect',
    name: 'Rect',
    parentId: null,
    components: {
      transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
      appearance: {
        opacity: 1,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
    },
  };
}

async function propagate(
  doc: Awaited<ReturnType<typeof WorkspaceTesting.open>>,
  changedPaths: Set<string>,
): Promise<void> {
  const result = await new WorkspaceActionRunner(doc).run(
    'Propagate values',
    (mutation) => propagateValueSources(doc, mutation, changedPaths),
  );
  if (!result.ok) throw result.error.cause;
}

/**
 * Seed a text run on an existing text node so addMark has content to stamp.
 * Mirrors the engine's writeBack test helper: build a replacement fragment in
 * a throwaway Y.Doc, then hand it to `updateComponent` so the graph
 * round-trips it into its own Y.Doc fragment.
 */
function seedTextRun(graph: SceneGraph, nodeId: string): void {
  const tmpDoc = new Y.Doc();
  const tmpFragment = tmpDoc.get('f', Y.XmlFragment);
  prosemirrorJSONToYXmlFragment(
    textSchema,
    {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          attrs: { textAlign: 'left', paragraphSpacing: 0 },
          content: [{ type: 'text', text: 'Hello' }],
        },
      ],
    },
    tmpFragment,
  );
  graph.updateComponent(nodeId, 'text', { doc: tmpFragment });
}

function readTextMarkValue(
  graph: SceneGraph,
  nodeId: string,
  markType: string,
): unknown {
  const node = graph.getNode(nodeId);
  if (!node || !node.components.text) throw new Error('text not present');
  const json = yXmlFragmentToProsemirrorJSON(node.components.text.doc);
  const textRun = json.content?.[0]?.content?.[0];
  return textRun?.marks?.find(
    (m: { type: string; attrs?: Record<string, unknown> }) =>
      m.type === markType,
  )?.attrs?.value;
}

describe('propagateValueSources', () => {
  it('re-resolves a source referencing a changed token', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'prop-1' });
    const page = doc.getPages()[0]!;
    const graph = page.sceneGraph;

    doc.tokenStore.addSet({ id: 's', name: 'S', tokens: {} });
    setToken(doc, 's', 'spacing.base', {
      name: 'base',
      type: 'number',
      value: { type: 'number', source: '8' },
    });

    graph.addNode(rect('n1'));
    await doc.atomic('Bind', () => {
      graph.updateComponent('n1', 'valueSources', {
        sources: { 'transform:width': { source: '{spacing.base} * 2' } },
      });
    });

    // Initial resolution: 8 * 2 = 16.
    await propagate(doc, new Set(['spacing.base']));
    expect(graph.getNode('n1')?.components.transform.width).toBe(16);

    // Change the token → propagate → 10 * 2 = 20.
    setToken(doc, 's', 'spacing.base', {
      name: 'base',
      type: 'number',
      value: { type: 'number', source: '10' },
    });
    await propagate(doc, new Set(['spacing.base']));
    expect(graph.getNode('n1')?.components.transform.width).toBe(20);

    await doc.destroy();
  });

  it('updates nodes through the reverse transitive token dependency closure', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'prop-transitive' });
    const graph = doc.getPages()[0]!.sceneGraph;
    doc.tokenStore.addSet({ id: 's', name: 'S', tokens: {} });
    setToken(doc, 's', 'primitive', {
      name: 'primitive',
      type: 'number',
      value: { type: 'number', source: '4' },
    });
    setToken(doc, 's', 'semantic', {
      name: 'semantic',
      type: 'number',
      value: { type: 'number', source: '{primitive} * 2' },
    });
    graph.addNode(rect('n1'));
    graph.updateComponent('n1', 'valueSources', {
      sources: { 'transform:width': { source: '{semantic}' } },
    });
    await propagate(doc, new Set(['primitive']));
    expect(graph.getNode('n1')?.components.transform.width).toBe(8);

    setToken(doc, 's', 'primitive', {
      name: 'primitive',
      type: 'number',
      value: { type: 'number', source: '6' },
    });
    await propagate(doc, new Set(['primitive']));
    expect(graph.getNode('n1')?.components.transform.width).toBe(12);
    await doc.destroy();
  });

  it('skips a malformed valueSources entry instead of aborting the page batch', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'prop-resilient' });
    const page = doc.getPages()[0]!;
    const graph = page.sceneGraph;

    doc.tokenStore.addSet({ id: 's', name: 'S', tokens: {} });
    setToken(doc, 's', 'spacing.base', {
      name: 'base',
      type: 'number',
      value: { type: 'number', source: '8' },
    });

    graph.addNode(rect('n1'));
    // A bad targetKey (parseBindingTargetKey throws on it) ordered BEFORE a valid
    // one. Pre-fix the throw aborted the whole page re-resolution; now the bad
    // entry is skipped and the valid sibling still applies.
    await doc.atomic('Bind', () => {
      graph.updateComponent('n1', 'valueSources', {
        sources: {
          'bogus-target-key': { source: '8' },
          'transform:width': { source: '{spacing.base}' },
        },
      });
    });

    await expect(
      propagate(doc, new Set(['spacing.base'])),
    ).resolves.toBeUndefined();
    expect(graph.getNode('n1')?.components.transform.width).toBe(8);

    await doc.destroy();
  });

  it('preserves percent fidelity on a tagged-unit text field through propagation', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'prop-2' });
    const page = doc.getPages()[0]!;
    const graph = page.sceneGraph;

    doc.tokenStore.addSet({ id: 's', name: 'S', tokens: {} });
    setToken(doc, 's', 'lh.tight', {
      name: 'tight',
      type: 'dimension',
      value: { type: 'dimension', source: '120%' },
    });

    const text: BaseNode = {
      id: 't1',
      type: 'text',
      name: 'Text',
      parentId: null,
      components: {
        transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
        appearance: {
          opacity: 1,
          visible: true,
          locked: false,
          blendMode: 'normal',
        },
      },
    };
    graph.addNode(text);
    seedTextRun(graph, 't1');

    await doc.atomic('Bind', () => {
      graph.updateComponent('t1', 'valueSources', {
        sources: { 'text:lineHeight': { source: '{lh.tight}' } },
      });
    });

    await propagate(doc, new Set(['lh.tight']));

    // The mark stays { unit: 'percent', value: 120 } — NOT the lossy 1.2px the
    // old resolved-value roundtrip produced.
    expect(readTextMarkValue(graph, 't1', 'lineHeight')).toEqual({
      unit: 'percent',
      value: 120,
    });

    await doc.destroy();
  });

  it('skips nodes whose sources do not reference the changed path', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'prop-3' });
    const page = doc.getPages()[0]!;
    const graph = page.sceneGraph;

    graph.addNode(rect('n1'));
    await doc.atomic('Bind', () => {
      graph.updateComponent('n1', 'valueSources', {
        sources: { 'transform:width': { source: '25 + 3' } },
      });
    });

    const before = graph.getNode('n1')?.components.transform.width;
    const version = graph.getVersion();

    // The node's source references no token path, so a propagation for an
    // unrelated path must leave it untouched (and emit no write).
    await propagate(doc, new Set(['anything']));

    expect(graph.getNode('n1')?.components.transform.width).toBe(before);
    expect(graph.getVersion()).toBe(version);

    await doc.destroy();
  });

  it('re-resolves a composite (typography) binding via subField', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'prop-4' });
    const page = doc.getPages()[0]!;
    const graph = page.sceneGraph;

    const bodyVar = (fontSize: string): Token => ({
      name: 'Body',
      type: 'typography',
      value: {
        type: 'typography',
        parts: {
          fontFamily: 'Inter',
          fontSize,
          fontWeight: '400',
          lineHeight: '24',
          letterSpacing: '0',
        },
      },
    });

    doc.tokenStore.addSet({ id: 's', name: 'S', tokens: {} });
    setToken(doc, 's', 'type.body', bodyVar('16'));

    const text: BaseNode = {
      id: 't1',
      type: 'text',
      name: 'Text',
      parentId: null,
      components: {
        transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
        appearance: {
          opacity: 1,
          visible: true,
          locked: false,
          blendMode: 'normal',
        },
      },
    };
    graph.addNode(text);
    seedTextRun(graph, 't1');

    await doc.atomic('Bind', () => {
      graph.updateComponent('t1', 'valueSources', {
        sources: {
          'text:fontSize': { source: '{type.body}', subField: 'fontSize' },
        },
      });
    });

    await propagate(doc, new Set(['type.body']));
    expect(readTextMarkValue(graph, 't1', 'fontSize')).toBe(16);

    // Change the composite's fontSize part → propagate → mark follows.
    setToken(doc, 's', 'type.body', bodyVar('24'));
    await propagate(doc, new Set(['type.body']));
    expect(readTextMarkValue(graph, 't1', 'fontSize')).toBe(24);

    await doc.destroy();
  });

  it('[AL-PROBE-054] preserves a copied gap binding across same, missing, and swapped token libraries', async () => {
    const sourceLayout = {
      ...DEFAULT_FLEX_LAYOUT,
      direction: 'horizontal' as const,
      distribution: { mode: 'packed' as const, gap: 12 },
      padding: { ...DEFAULT_FLEX_LAYOUT.padding, left: 3 },
    };
    const source = createNode('frame', {
      children: {
        flexLayout: sourceLayout,
      },
      valueSources: {
        sources: {
          'layout:gap': { source: '{layout.shared-gap}' },
          'layout:paddingLeft': { source: '{layout.shared-padding}' },
        },
      },
    });
    source.id = 'source-frame';

    const scenarios = [
      {
        name: 'same',
        gap: 20,
        padding: 9,
        expectedGap: 20,
        expectedPadding: 9,
      },
      {
        name: 'missing',
        gap: null,
        padding: null,
        expectedGap: 12,
        expectedPadding: 3,
      },
      {
        name: 'swapped',
        gap: 40,
        padding: 17,
        expectedGap: 40,
        expectedPadding: 17,
      },
    ] as const;

    for (const scenario of scenarios) {
      const doc = await WorkspaceTesting.open({
        workspaceId: `copy-layout-binding-${scenario.name}`,
      });
      try {
        const graph = doc.getPages()[0]!.sceneGraph;
        const copy = cloneNode(source, 'independent');
        copy.id = `copy-${scenario.name}`;
        await doc.atomic('Paste copied frame', () => graph.addNode(copy));

        if (scenario.gap !== null && scenario.padding !== null) {
          const setId = `${scenario.name}-library`;
          doc.tokenStore.addSet({ id: setId, name: setId, tokens: {} });
          setToken(doc, setId, 'layout.shared-gap', {
            name: 'shared-gap',
            type: 'spacing',
            value: {
              type: 'spacing',
              source: String(scenario.gap),
            },
          });
          setToken(doc, setId, 'layout.shared-padding', {
            name: 'shared-padding',
            type: 'spacing',
            value: {
              type: 'spacing',
              source: String(scenario.padding),
            },
          });
        }

        await propagate(
          doc,
          new Set(['layout.shared-gap', 'layout.shared-padding']),
        );

        const copied = graph.getNode(copy.id)!;
        expect(copied.components.children?.flexLayout?.distribution.gap).toBe(
          scenario.expectedGap,
        );
        expect(copied.components.children?.flexLayout?.padding.left).toBe(
          scenario.expectedPadding,
        );
        expect(copied.components.valueSources?.sources['layout:gap']).toEqual({
          source: '{layout.shared-gap}',
        });
        expect(
          copied.components.valueSources?.sources['layout:paddingLeft'],
        ).toEqual({ source: '{layout.shared-padding}' });
      } finally {
        await doc.destroy();
      }
    }
  });
});
