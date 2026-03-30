import { useState, useCallback, useEffect, useRef } from 'react';

interface ContextMenuState {
  isOpen: boolean;
  x: number;
  y: number;
}

export function useContextMenu() {
  const [state, setState] = useState<ContextMenuState>({ isOpen: false, x: 0, y: 0 });
  const menuRef = useRef<HTMLDivElement>(null);
  const focusIndexRef = useRef(-1);

  const open = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setState({ isOpen: true, x: e.clientX, y: e.clientY });
    focusIndexRef.current = -1;
  }, []);

  const close = useCallback(() => {
    setState((s) => ({ ...s, isOpen: false }));
    focusIndexRef.current = -1;
  }, []);

  useEffect(() => {
    if (!state.isOpen) return;

    const onPointerDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        close();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        close();
        return;
      }

      const items = menuRef.current?.querySelectorAll('[data-menu-item]:not([data-disabled])');
      if (!items || items.length === 0) return;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        focusIndexRef.current = Math.min(focusIndexRef.current + 1, items.length - 1);
        (items[focusIndexRef.current] as HTMLElement).focus();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        focusIndexRef.current = Math.max(focusIndexRef.current - 1, 0);
        (items[focusIndexRef.current] as HTMLElement).focus();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (focusIndexRef.current >= 0) {
          (items[focusIndexRef.current] as HTMLElement).click();
        }
      }
    };
    const onScroll = () => close();
    const onBlur = () => close();
    const onContextMenu = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        close();
      }
    };

    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('blur', onBlur);
    window.addEventListener('contextmenu', onContextMenu);

    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('contextmenu', onContextMenu);
    };
  }, [state.isOpen, close]);

  return { state, menuRef, open, close };
}
