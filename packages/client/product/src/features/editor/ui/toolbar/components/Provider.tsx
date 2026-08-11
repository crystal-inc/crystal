import { useCallback, useMemo, useState, type ReactNode } from 'react';
import {
  ToolbarContext,
  type ToolbarContextValue,
} from '../context/ToolbarContext';

interface ToolbarProviderProps {
  orientation: 'horizontal' | 'vertical';
  variant?: 'compact' | 'default';
  selectionOwner?: 'tool' | 'ai';
  /** Invalidates an open menu when the surrounding tool selection changes. */
  menuResetKey?: string;
  children: ReactNode;
}

interface OpenMenuState {
  id: string;
  resetKey?: string;
}

/** Provides toolbar layout and selection state to compound children. */
export function ToolbarProvider({
  orientation,
  variant = 'default',
  selectionOwner = 'tool',
  menuResetKey,
  children,
}: ToolbarProviderProps) {
  const [openMenu, setOpenMenu] = useState<OpenMenuState | null>(null);
  const openMenuId =
    openMenu && openMenu.resetKey === menuResetKey ? openMenu.id : null;
  const setOpenMenuId = useCallback(
    (id: string | null) =>
      setOpenMenu(id === null ? null : { id, resetKey: menuResetKey }),
    [menuResetKey],
  );

  const value = useMemo<ToolbarContextValue>(
    () => ({
      state: { orientation, variant, selectionOwner, openMenuId },
      actions: { setOpenMenuId },
      meta: {},
    }),
    [orientation, variant, selectionOwner, openMenuId, setOpenMenuId],
  );

  return <ToolbarContext value={value}>{children}</ToolbarContext>;
}
