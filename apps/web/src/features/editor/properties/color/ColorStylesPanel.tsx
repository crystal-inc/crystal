import { useCallback, useRef, useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { rgbaToCss } from '@repo/engine';
import type { Paint, ColorStyle } from '@repo/engine';
import { MoreHorizontal } from 'lucide-react';
import { useSceneStore } from '../../scene/stores/scene';
import { ColorPickerPopover } from './ColorPickerPopover';

interface ColorStylesPanelProps {
  onApplyStyle: (paint: Paint, styleId: string) => void;
  currentPaint: Paint;
}

function paintPreviewCss(paint: Paint): string {
  if (paint.type === 'solid') return rgbaToCss(paint.color);
  const stops = paint.stops;
  if (stops.length >= 2) {
    return `linear-gradient(to right, ${stops.map((s) => `${rgbaToCss(s.color)} ${s.position * 100}%`).join(', ')})`;
  }
  return 'transparent';
}

interface ContextMenuProps {
  position: { x: number; y: number };
  onRename: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onClose: () => void;
}

function ContextMenu({ position, onRename, onEdit, onDelete, onClose }: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handle = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    document.addEventListener('pointerdown', handle);
    return () => document.removeEventListener('pointerdown', handle);
  }, [onClose]);

  const items = [
    { label: 'Rename', action: onRename },
    { label: 'Edit Style', action: onEdit },
    { label: 'Delete', action: onDelete },
  ];

  return createPortal(
    <div
      ref={menuRef}
      className="fixed z-[60] min-w-[120px] bg-surface border border-border rounded-md shadow-lg py-1"
      style={{ left: position.x, top: position.y }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {items.map((item) => (
        <button
          key={item.label}
          type="button"
          className="w-full text-left px-3 py-1 text-xs text-foreground hover:bg-surface-tertiary"
          onClick={() => {
            item.action();
            onClose();
          }}
        >
          {item.label}
        </button>
      ))}
    </div>,
    document.body,
  );
}

interface StyleSwatchProps {
  style: ColorStyle;
  onApply: () => void;
  onEdit: (rect: DOMRect) => void;
  onDelete: () => void;
}

function StyleSwatch({ style, onApply, onEdit, onDelete }: StyleSwatchProps) {
  const swatchRef = useRef<HTMLButtonElement>(null);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [renameName, setRenameName] = useState(style.name);
  const inputRef = useRef<HTMLInputElement>(null);
  const updateColorStyle = useSceneStore((s) => s.updateColorStyle);

  useEffect(() => {
    if (renaming && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [renaming]);

  const handleContextMenu = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    setContextMenu({ x: e.clientX, y: e.clientY });
  }, []);

  const handleOverflowClick = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setContextMenu({ x: rect.right, y: rect.bottom });
  }, []);

  const startRename = useCallback(() => {
    setRenameName(style.name);
    setRenaming(true);
  }, [style.name]);

  const commitRename = useCallback(() => {
    const trimmed = renameName.trim();
    if (trimmed && trimmed !== style.name) {
      updateColorStyle(style.id, { name: trimmed });
    }
    setRenaming(false);
  }, [renameName, style.id, style.name, updateColorStyle]);

  const handleRenameKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Enter') {
        commitRename();
      } else if (e.key === 'Escape') {
        setRenaming(false);
      }
    },
    [commitRename],
  );

  const handleEdit = useCallback(() => {
    if (swatchRef.current) {
      onEdit(swatchRef.current.getBoundingClientRect());
    }
  }, [onEdit]);

  return (
    <div className="flex items-center gap-1 group relative">
      <button
        ref={swatchRef}
        type="button"
        className="w-5 h-5 rounded-sm border border-border hover:border-foreground-muted"
        style={{ background: paintPreviewCss(style.paint) }}
        onClick={onApply}
        onContextMenu={handleContextMenu}
        title={style.name}
      />
      <button
        type="button"
        className="absolute -top-1 -right-1 w-3 h-3 rounded-full bg-surface border border-border flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
        onClick={handleOverflowClick}
        title="Style options"
      >
        <MoreHorizontal className="w-2.5 h-2.5 text-foreground-muted" />
      </button>
      {contextMenu && (
        <ContextMenu
          position={contextMenu}
          onRename={startRename}
          onEdit={handleEdit}
          onDelete={onDelete}
          onClose={() => setContextMenu(null)}
        />
      )}
      {renaming && createPortal(
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center"
          onPointerDown={(e) => {
            if (e.target === e.currentTarget) {
              commitRename();
            }
          }}
        >
          <div
            className="bg-surface border border-border rounded-md shadow-lg p-2"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <label className="text-[10px] text-foreground-muted block mb-1">Rename style</label>
            <input
              ref={inputRef}
              className="w-full text-xs bg-surface-secondary border border-border rounded px-1.5 py-0.5 text-foreground outline-none focus:border-foreground-muted"
              value={renameName}
              onChange={(e) => setRenameName(e.target.value)}
              onKeyDown={handleRenameKeyDown}
              onBlur={commitRename}
            />
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}

export function ColorStylesPanel({ onApplyStyle, currentPaint }: ColorStylesPanelProps) {
  const graph = useSceneStore((s) => s.graph);
  const addColorStyle = useSceneStore((s) => s.addColorStyle);
  const updateColorStyle = useSceneStore((s) => s.updateColorStyle);
  const removeColorStyle = useSceneStore((s) => s.removeColorStyle);

  const styles = Array.from(graph.getColorStyles().values());

  const [editingStyle, setEditingStyle] = useState<{ id: string; anchorRect: DOMRect } | null>(null);

  const editedStyle = editingStyle ? styles.find((s) => s.id === editingStyle.id) : null;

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
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between">
        <span className="text-[10px] text-foreground-muted uppercase">Color styles</span>
        <button type="button" onClick={handleCreate} className="text-foreground-muted hover:text-foreground text-xs">
          +
        </button>
      </div>
      {styles.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {styles.map((style) => (
            <StyleSwatch
              key={style.id}
              style={style}
              onApply={() => onApplyStyle(style.paint, style.id)}
              onEdit={(rect) => setEditingStyle({ id: style.id, anchorRect: rect })}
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
