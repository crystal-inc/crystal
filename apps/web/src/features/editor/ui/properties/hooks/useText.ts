import { useMemo } from 'react';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import type { TextComponent } from '@repo/engine/nodes';

export function useText(nodeId: string) {
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const nodeVersion = useSceneStore((s) => s.getNodeVersion(nodeId));

  const text = useMemo(() => {
    return useSceneStore.getState().graph.getNode(nodeId)?.components.text;
  }, [nodeId, nodeVersion]);

  const update = (partial: Partial<TextComponent>) => updateComponent(nodeId, 'text', partial);

  return {
    text,
    exists: !!text,
    fontFamily: text?.fontFamily ?? '',
    fontSize: text?.fontSize ?? 16,
    fontWeight: text?.fontWeight ?? 400,
    lineHeight: text?.lineHeight ?? 'auto',
    textAlign: text?.textAlign ?? 'left',
    verticalAlign: text?.verticalAlign ?? 'top',
    autoResize: text?.autoResize ?? 'width',
    letterSpacing: text?.letterSpacing ?? 0,
    paragraphSpacing: text?.paragraphSpacing ?? 0,
    textDecoration: text?.textDecoration ?? 'none',
    textTransform: text?.textTransform ?? 'none',
    setFontFamily: (v: string) => update({ fontFamily: v }),
    setFontSize: (v: number) => update({ fontSize: v }),
    setFontWeight: (v: number) => update({ fontWeight: v }),
    setLineHeight: (v: number | 'auto') => update({ lineHeight: v }),
    setTextAlign: (v: TextComponent['textAlign']) => update({ textAlign: v }),
    setVerticalAlign: (v: TextComponent['verticalAlign']) => update({ verticalAlign: v }),
    setAutoResize: (v: TextComponent['autoResize']) => update({ autoResize: v }),
    setLetterSpacing: (v: number) => update({ letterSpacing: v }),
    setParagraphSpacing: (v: number) => update({ paragraphSpacing: v }),
    setTextDecoration: (v: TextComponent['textDecoration']) => update({ textDecoration: v }),
    setTextTransform: (v: TextComponent['textTransform']) => update({ textTransform: v }),
  };
}
