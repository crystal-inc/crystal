import { useCallback, useState } from 'react';
import type { Paint } from '@repo/paint';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { ColorPickerPopover } from '@repo/ui-kit/color';
import { StyleSwatch } from './StyleSwatch';

interface ColorStylesPanelProps {
  onApplyStyle: (paint: Paint, styleId: string) => void;
  currentPaint: Paint;
}

export function ColorStylesPanel({
  onApplyStyle,
  currentPaint,
}: ColorStylesPanelProps) {
  const graph = useSceneStore((s) => s.graph);
  useSceneStore((s) => s.version);
  const addColorStyle = useSceneStore((s) => s.addColorStyle);
  const updateColorStyle = useSceneStore((s) => s.updateColorStyle);
  const removeColorStyle = useSceneStore((s) => s.removeColorStyle);

  const styles = Array.from(graph.getColorStyles().values());

  const [editingStyle, setEditingStyle] = useState<{
    id: string;
    anchorRect: DOMRect;
  } | null>(null);

  const editedStyle = editingStyle
    ? styles.find((s) => s.id === editingStyle.id)
    : null;

  const handleCreate = useCallback(() => {
    const id = crypto.randomUUID();
    const name = `Color ${styles.length + 1}`;
    addColorStyle({ id, name, paint: currentPaint });
  }, [currentPaint, styles.length, addColorStyle]);

  const handleEditPaintChange = useCallback(
    (paint: Paint) => {
      if (editingStyle) {
        updateColorStyle(editingStyle.id, { paint });
      }
    },
    [editingStyle, updateColorStyle],
  );

  return (
    <div className='flex flex-col gap-1'>
      <div className='flex items-center justify-between'>
        <span className='text-[10px] text-foreground-muted uppercase'>
          Color styles
        </span>
        <button
          type='button'
          onClick={handleCreate}
          className='text-foreground-muted hover:text-foreground text-xs'
        >
          +
        </button>
      </div>
      {styles.length > 0 && (
        <div className='flex flex-wrap gap-1'>
          {styles.map((style) => (
            <StyleSwatch
              key={style.id}
              style={style}
              onApply={() => onApplyStyle(style.paint, style.id)}
              onEdit={(rect) =>
                setEditingStyle({ id: style.id, anchorRect: rect })
              }
              onDelete={() => removeColorStyle(style.id)}
            />
          ))}
        </div>
      )}
      {editedStyle && editingStyle && (
        <ColorPickerPopover
          paint={editedStyle.paint}
          opacity={1}
          onChange={(paint) => handleEditPaintChange(paint)}
          onClose={() => setEditingStyle(null)}
          anchorRect={editingStyle.anchorRect}
        />
      )}
    </div>
  );
}
