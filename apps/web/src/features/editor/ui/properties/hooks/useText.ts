import { useSceneStore, useSceneNodes } from '@/features/editor/core/stores/scene';
import { useEditSelection } from '@/features/editor/ui/properties/hooks/useEditSelection';
import { useNodeReader } from '@/features/editor/ui/properties/hooks/useNodeReader';
import type { NodeComponents, TextComponent } from '@repo/engine/nodes';

/**
 * Reactive text bindings for a selection. Mirrors `useAppearance`'s
 * single/multi-id branching for writes via `useEditSelection`.
 */
export function useText(ids: readonly string[]) {
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const edit = useEditSelection(ids);
  const nodes = useSceneNodes(ids);
  const read = useNodeReader(ids, nodes);

  const write = (
    label: string,
    partial: Partial<NonNullable<NodeComponents['text']>>,
  ) => edit(label, (id) => updateComponent(id, 'text', partial));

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
