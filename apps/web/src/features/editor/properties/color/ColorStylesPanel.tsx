import { useState, useCallback } from 'react';
import { rgbaToCss } from '@repo/engine';
import type { Paint, ColorStyle } from '@repo/engine';
import { useSceneStore } from '../../scene/stores/scene';

interface ColorStylesPanelProps {
  onApplyStyle: (paint: Paint, styleId: string) => void;
  currentPaint: Paint;
}

export function ColorStylesPanel({ onApplyStyle, currentPaint }: ColorStylesPanelProps) {
  const graph = useSceneStore((s) => s.graph);
  const addColorStyle = useSceneStore((s) => s.addColorStyle);
  const removeColorStyle = useSceneStore((s) => s.removeColorStyle);
  const updateColorStyle = useSceneStore((s) => s.updateColorStyle);
  const version = useSceneStore((s) => s.version);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');

  const styles = Array.from(graph.getColorStyles().values());

  const handleCreate = useCallback(() => {
    const id = crypto.randomUUID();
    const name = `Color ${styles.length + 1}`;
    addColorStyle({ id, name, paint: currentPaint });
  }, [currentPaint, styles.length, addColorStyle]);

  const handleRename = useCallback(
    (id: string) => {
      if (editName.trim()) updateColorStyle(id, { name: editName.trim() });
      setEditingId(null);
    },
    [editName, updateColorStyle],
  );

  const paintPreviewCss = (paint: Paint): string => {
    if (paint.type === 'solid') return rgbaToCss(paint.color);
    const stops = paint.stops;
    if (stops.length >= 2) {
      return `linear-gradient(to right, ${stops.map((s) => `${rgbaToCss(s.color)} ${s.position * 100}%`).join(', ')})`;
    }
    return 'transparent';
  };

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between">
        <span className="text-[10px] text-foreground-muted uppercase">Color styles</span>
        <button type="button" onClick={handleCreate} className="text-foreground-muted hover:text-foreground text-xs">+</button>
      </div>
      {styles.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {styles.map((style) => (
            <div key={style.id} className="flex items-center gap-1 group">
              <button
                type="button"
                className="w-5 h-5 rounded-sm border border-border hover:border-foreground-muted"
                style={{ background: paintPreviewCss(style.paint) }}
                onClick={() => onApplyStyle(style.paint, style.id)}
                title={style.name}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
