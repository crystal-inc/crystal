import { EDIT_LABEL } from '@/features/editor/core/constants';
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
    setFontFamily: (v: string) => write(EDIT_LABEL.fontFamily, { fontFamily: v }),
    setFontSize: (v: number) => write(EDIT_LABEL.fontSize, { fontSize: v }),
    setFontWeight: (v: number) => write(EDIT_LABEL.fontWeight, { fontWeight: v }),
    setLineHeight: (v: number | 'auto') =>
      write(EDIT_LABEL.lineHeight, { lineHeight: v }),
    setTextAlign: (v: TextComponent['textAlign']) =>
      write(EDIT_LABEL.textAlign, { textAlign: v }),
    setVerticalAlign: (v: TextComponent['verticalAlign']) =>
      write(EDIT_LABEL.verticalAlign, { verticalAlign: v }),
    setAutoResize: (v: TextComponent['autoResize']) =>
      write(EDIT_LABEL.autoResize, { autoResize: v }),
    setLetterSpacing: (v: number) =>
      write(EDIT_LABEL.letterSpacing, { letterSpacing: v }),
    setParagraphSpacing: (v: number) =>
      write(EDIT_LABEL.paragraphSpacing, { paragraphSpacing: v }),
    setTextDecoration: (v: TextComponent['textDecoration']) =>
      write(EDIT_LABEL.textDecoration, { textDecoration: v }),
    setTextTransform: (v: TextComponent['textTransform']) =>
      write(EDIT_LABEL.textTransform, { textTransform: v }),
  };
}
