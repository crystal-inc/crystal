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
  type ValueSource,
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
  it('propagates direct and transitive edits past malformed targets without touching unrelated bindings', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'prop-1' });
    try {
      const graph = doc.getPages()[0]!.sceneGraph;
      doc.tokenStore.addSet({ id: 's', name: 'S', tokens: {} });
      const setNumber = (path: string, value: string) =>
        setToken(doc, 's', path, {
          name: path,
          type: 'number',
          value: { type: 'number', source: value },
        });
      setNumber('spacing.base', '8');
      setNumber('primitive', '4');
      setNumber('semantic', '{primitive} * 2');

      const bindings: Record<string, Record<string, ValueSource>> = {
        direct: { 'transform:width': { source: '{spacing.base} * 2' } },
        transitive: { 'transform:width': { source: '{semantic}' } },
        malformed: {
          'bogus-target-key': { source: '{spacing.base}' },
          'transform:width': { source: '{spacing.base}' },
        },
        literal: { 'transform:width': { source: '25 + 3' } },
      };
      await doc.atomic('Bind', () => {
        for (const [id, sources] of Object.entries(bindings)) {
          graph.addNode(rect(id));
          graph.updateComponent(id, 'valueSources', { sources });
        }
      });
      const width = (id: string) =>
        graph.getNode(id)?.components.transform.width;
      const version = graph.getVersion();
      await propagate(doc, new Set(['anything']));
      expect(width('literal')).toBe(100);
      expect(graph.getVersion()).toBe(version);

      const changed = new Set(['spacing.base', 'primitive']);
      await propagate(doc, changed);
      expect(width('direct')).toBe(16);
      expect(width('transitive')).toBe(8);
      expect(width('malformed')).toBe(8);
      expect(width('literal')).toBe(100);
      setNumber('spacing.base', '10');
      setNumber('primitive', '6');
      await propagate(doc, changed);
      expect(width('direct')).toBe(20);
      expect(width('transitive')).toBe(12);
      expect(width('malformed')).toBe(10);
      expect(width('literal')).toBe(100);
    } finally {
      await doc.destroy();
    }
  });

  it('propagates tagged line height and composite Typography on separate text nodes', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'prop-2' });
    try {
      const graph = doc.getPages()[0]!.sceneGraph;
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
      setToken(doc, 's', 'lh.tight', {
        name: 'tight',
        type: 'dimension',
        value: { type: 'dimension', source: '120%' },
      });
      setToken(doc, 's', 'type.body', bodyVar('16'));
      const lineHeightNode = 'line-height';
      const typographyNode = 'typography';
      for (const id of [lineHeightNode, typographyNode]) {
        graph.addNode({ ...rect(id), type: 'text', name: 'Text' });
        seedTextRun(graph, id);
      }
      await doc.atomic('Bind', () => {
        graph.updateComponent(lineHeightNode, 'valueSources', {
          sources: { 'text:lineHeight': { source: '{lh.tight}' } },
        });
        graph.updateComponent(typographyNode, 'valueSources', {
          sources: {
            'text:fontSize': { source: '{type.body}', subField: 'fontSize' },
          },
        });
      });

      await propagate(doc, new Set(['lh.tight']));
      const lineHeight = { unit: 'percent', value: 120 };
      expect(readTextMarkValue(graph, lineHeightNode, 'lineHeight')).toEqual(
        lineHeight,
      );
      await propagate(doc, new Set(['type.body']));
      expect(readTextMarkValue(graph, typographyNode, 'fontSize')).toBe(16);
      setToken(doc, 's', 'type.body', bodyVar('24'));
      await propagate(doc, new Set(['type.body']));
      expect(readTextMarkValue(graph, typographyNode, 'fontSize')).toBe(24);
      expect(readTextMarkValue(graph, lineHeightNode, 'lineHeight')).toEqual(
        lineHeight,
      );
    } finally {
      await doc.destroy();
    }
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
