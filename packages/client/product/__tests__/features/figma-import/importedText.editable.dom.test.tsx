import { useResolvedNodeTargets } from '@test/_sceneTargetTestUtils';
import { describe, expect, it } from 'vitest';
import { renderHook } from '@testing-library/react';
import React, { type ReactNode } from 'react';
import { yXmlFragmentToProsemirrorJSON } from 'y-prosemirror';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc, SceneGraph } from '@repo/workspace';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useText } from '@/features/editor/ui/properties/hooks/useText';
import { useEditingStore } from '@/features/editor/core/stores/editing';
import { MIXED } from '@/features/editor/core/utils/mixed';
import { convertText } from '@/features/figma-import/convertText';
import type { FigmaNodeChange } from '@/features/figma-import/parseFigFile';

import { createTestNode } from '@repo/engine/testing';

/**
 * E-verify (Rule 1, layer E) — the SEAM between `.fig` import and the existing
 * text UI. It does NOT re-test the panel or editor (both are fully covered);
 * it proves that a doc PRODUCED by the importer (mixed per-run styles + lists)
 * is first-class in the UI a user already has: the property panel's two-level
 * MIXED reduction reads the imported runs, and the editor's list nodes are
 * present in the imported doc.
 */

interface Block {
  type: string;
  content?: Block[];
}

async function setup(): Promise<{
  doc: WorkspaceDoc;
  graph: SceneGraph;
  wrapper: ({ children }: { children: ReactNode }) => React.JSX.Element;
}> {
  const doc = await WorkspaceTesting.open({
    workspaceId: `t-${crypto.randomUUID()}`,
  });
  const page = doc.getPages()[0];
  attachSceneGraph(page.sceneGraph);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <WorkspaceDocProvider value={doc}>{children}</WorkspaceDocProvider>
  );
  // No active editor — the panel reduces over the whole doc.
  useEditingStore.setState({
    nodeId: null,
    cursorPos: 0,
    selectionStart: null,
    selectionEnd: null,
  });
  return { doc, graph: page.sceneGraph, wrapper };
}

/** Insert a text node whose doc comes straight from the `.fig` import path. */
function addImportedTextNode(
  graph: SceneGraph,
  id: string,
  figmaNode: FigmaNodeChange,
): void {
  const node = { ...createTestNode('text'), id };
  node.components.text = convertText(figmaNode);
  graph.addNode(node);
}

const BOLD = { family: 'Inter', style: 'Bold', postscript: 'Inter-Bold' };

describe('imported .fig text is editable in the existing UI', () => {
  it('mixed per-run styles surface as MIXED in the property panel (useText)', async () => {
    const { graph, wrapper } = await setup();
    // "Aa" — 'A' base weight 400, 'a' overridden to Bold (700).
    addImportedTextNode(graph, 't1', {
      type: 'TEXT',
      textData: {
        characters: 'Aa',
        characterStyleIDs: [0, 1],
        styleOverrideTable: [{ styleID: 1, fontName: BOLD }],
      },
    } as FigmaNodeChange);

    const { result } = renderHook(
      () => useText(useResolvedNodeTargets(['t1'])),
      { wrapper },
    );
    expect(result.current).not.toBeNull();
    // The panel's two-level reduction reads the two imported runs → MIXED weight.
    expect(result.current!.fontWeight).toBe(MIXED);
  });

  it('a uniform imported run reads a single concrete weight (not MIXED)', async () => {
    const { graph, wrapper } = await setup();
    addImportedTextNode(graph, 't1', {
      type: 'TEXT',
      textData: { characters: 'uniform' },
      fontName: BOLD,
    } as FigmaNodeChange);

    const { result } = renderHook(
      () => useText(useResolvedNodeTargets(['t1'])),
      { wrapper },
    );
    expect(result.current!.fontWeight).toBe(700);
  });

  it('imported list lines round-trip as bullet_list nodes the editor recognizes', async () => {
    const { graph } = await setup();
    addImportedTextNode(graph, 't1', {
      type: 'TEXT',
      textData: {
        characters: 'one\ntwo',
        lines: [{ lineType: 'UNORDERED_LIST' }, { lineType: 'UNORDERED_LIST' }],
      },
    } as FigmaNodeChange);

    // Read the LIVE node's doc (hydrated into the workspace Y.Doc by addNode).
    const live = graph.getNode('t1');
    const json = yXmlFragmentToProsemirrorJSON(
      live!.components.text!.doc,
    ) as Block;
    const list = json.content?.[0];
    expect(list?.type).toBe('bullet_list');
    expect(list?.content).toHaveLength(2);
    expect(list?.content?.[0]?.type).toBe('list_item');
  });
});
