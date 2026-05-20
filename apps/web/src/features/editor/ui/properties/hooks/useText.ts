import { useMemo } from 'react';
import { useSceneStore, useSceneNodes } from '@/features/editor/core/stores/scene';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { commonOrMixed, type WithMixed } from '@/features/editor/core/utils/mixed';
import type { BaseNode, NodeComponents, TextComponent } from '@repo/engine/nodes';

/**
 * Reactive text bindings for a selection. Mirrors `useAppearance`'s
 * single/multi-id branching for writes.
 */
export function useText(ids: readonly string[]) {
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const doc = useWorkspaceDoc();
  const nodes = useSceneNodes(ids);

  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const read = <T,>(reader: (n: BaseNode) => T): WithMixed<T> | undefined =>
    commonOrMixed(ids, (id) => {
      const n = nodeById.get(id);
      return n ? reader(n) : (undefined as unknown as T);
    });

  const write = (
    label: string,
    partial: Partial<NonNullable<NodeComponents['text']>>,
  ) => {
    if (ids.length === 0) return;
    if (ids.length === 1) {
      updateComponent(ids[0], 'text', partial);
      return;
    }
    doc
      .atomic(label, () => {
        for (const id of ids) updateComponent(id, 'text', partial);
      })
      .catch((e: unknown) => console.error(`${label} failed:`, e));
  };

  const exists = nodes.length > 0 && nodes.every((n) => !!n.components.text);

  return {
    exists,
    fontFamily: read((n) => n.components.text?.fontFamily ?? ''),
    fontSize: read((n) => n.components.text?.fontSize ?? 16),
    fontWeight: read((n) => n.components.text?.fontWeight ?? 400),
    lineHeight: read<number | 'auto'>((n) => n.components.text?.lineHeight ?? 'auto'),
    textAlign: read((n) => n.components.text?.textAlign ?? 'left'),
    verticalAlign: read((n) => n.components.text?.verticalAlign ?? 'top'),
    autoResize: read((n) => n.components.text?.autoResize ?? 'width'),
    letterSpacing: read((n) => n.components.text?.letterSpacing ?? 0),
    paragraphSpacing: read((n) => n.components.text?.paragraphSpacing ?? 0),
    textDecoration: read((n) => n.components.text?.textDecoration ?? 'none'),
    textTransform: read((n) => n.components.text?.textTransform ?? 'none'),
    setFontFamily: (v: string) => write('Edit selection: Font family', { fontFamily: v }),
    setFontSize: (v: number) => write('Edit selection: Font size', { fontSize: v }),
    setFontWeight: (v: number) => write('Edit selection: Font weight', { fontWeight: v }),
    setLineHeight: (v: number | 'auto') =>
      write('Edit selection: Line height', { lineHeight: v }),
    setTextAlign: (v: TextComponent['textAlign']) =>
      write('Edit selection: Text align', { textAlign: v }),
    setVerticalAlign: (v: TextComponent['verticalAlign']) =>
      write('Edit selection: Vertical align', { verticalAlign: v }),
    setAutoResize: (v: TextComponent['autoResize']) =>
      write('Edit selection: Auto resize', { autoResize: v }),
    setLetterSpacing: (v: number) =>
      write('Edit selection: Letter spacing', { letterSpacing: v }),
    setParagraphSpacing: (v: number) =>
      write('Edit selection: Paragraph spacing', { paragraphSpacing: v }),
    setTextDecoration: (v: TextComponent['textDecoration']) =>
      write('Edit selection: Text decoration', { textDecoration: v }),
    setTextTransform: (v: TextComponent['textTransform']) =>
      write('Edit selection: Text transform', { textTransform: v }),
  };
}
