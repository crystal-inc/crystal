import { useState, useCallback, useRef } from 'react';
import { useWindowEvent } from '../../hooks/useWindowEvent';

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

  const handlePointerDown = useCallback(
    (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (menuRef.current?.contains(target)) return;
      // Allow clicks inside portalled menu content (lives outside menuRef
      // but is logically part of the menu — e.g. SubContent).
      if (
        target.nodeType === 1 &&
        (target as Element).closest('[data-context-menu-portal]')
      ) {
        return;
      }
      close();
    },
    [close],
  );

  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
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
    },
    [close],
  );

  const handleScroll = useCallback(() => close(), [close]);
  const handleBlur = useCallback(() => close(), [close]);
  const handleContextMenu = useCallback(
    (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (menuRef.current?.contains(target)) return;
      if (
        target.nodeType === 1 &&
        (target as Element).closest('[data-context-menu-portal]')
      ) {
        return;
      }
      close();
    },
    [close],
  );

  useWindowEvent('pointerdown', handlePointerDown, state.isOpen);
  useWindowEvent('keydown', handleKeyDown, state.isOpen);
  useWindowEvent('scroll', handleScroll, state.isOpen, true);
  useWindowEvent('blur', handleBlur, state.isOpen);
  useWindowEvent('contextmenu', handleContextMenu, state.isOpen);

  return { state, menuRef, open, close };
}
