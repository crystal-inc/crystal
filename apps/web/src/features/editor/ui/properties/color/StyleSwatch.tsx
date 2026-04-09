import { useCallback, useRef, useState, useEffect } from 'react';
import { Portal } from '@repo/ui-kit/overlays/Portal';
import type { ColorStyle } from '@repo/paint';
import { useRenameKeyDown } from '@/features/editor/core/hooks/useRenameKeyDown';
import { MoreHorizontal } from 'lucide-react';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { paintToCss } from '@repo/ui-kit/color';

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

  return (
    <Portal>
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
      </div>
    </Portal>
  );
}

export interface StyleSwatchProps {
  style: ColorStyle;
  onApply: () => void;
  onEdit: (rect: DOMRect) => void;
  onDelete: () => void;
}

export function StyleSwatch({ style, onApply, onEdit, onDelete }: StyleSwatchProps) {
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

  const cancelledRef = useRef(false);

  const startRename = useCallback(() => {
    cancelledRef.current = false;
    setRenameName(style.name);
    setRenaming(true);
  }, [style.name]);

  const commitRename = useCallback(() => {
    if (cancelledRef.current) return;
    const trimmed = renameName.trim();
    if (trimmed && trimmed !== style.name) {
      updateColorStyle(style.id, { name: trimmed });
    }
    setRenaming(false);
  }, [renameName, style.id, style.name, updateColorStyle]);

  const cancelRename = useCallback(() => {
    cancelledRef.current = true;
    setRenaming(false);
  }, []);

  const handleRenameKeyDown = useRenameKeyDown(commitRename, cancelRename);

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
        style={{ background: paintToCss(style.paint) }}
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
      {renaming && (
        <Portal>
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
          </div>
        </Portal>
      )}
    </div>
  );
}
