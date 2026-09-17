import { createContext, use, useCallback, useMemo, useState } from 'react';

export type WorkSpaceView =
  | { readonly kind: 'tokens' }
  | { readonly kind: 'design-agent' };

export interface WorkSpaceValue {
  readonly open: boolean;
  readonly view: WorkSpaceView;
  showDesignAgent(): void;
  showTokens(): void;
}

interface WorkSpacePanelControls {
  readonly open: boolean;
  toggle(): void;
}

export const WorkSpaceContext = createContext<WorkSpaceValue | null>(null);

export function useWorkSpaceValue({
  open,
  toggle,
}: WorkSpacePanelControls): WorkSpaceValue {
  const [view, setView] = useState<WorkSpaceView>({ kind: 'tokens' });
  const ensureOpen = useCallback(() => {
    if (!open) toggle();
  }, [open, toggle]);
  const showDesignAgent = useCallback(() => {
    setView({ kind: 'design-agent' });
    ensureOpen();
  }, [ensureOpen]);
  const showTokens = useCallback(() => {
    if (open && view.kind === 'tokens') {
      toggle();
      return;
    }
    setView({ kind: 'tokens' });
    ensureOpen();
  }, [ensureOpen, open, toggle, view.kind]);

  return useMemo(
    () => ({
      open,
      view,
      showDesignAgent,
      showTokens,
    }),
    [open, view, showDesignAgent, showTokens],
  );
}

export function useWorkSpace(): WorkSpaceValue {
  const value = use(WorkSpaceContext);
  if (!value) {
    throw new Error('useWorkSpace must be used within the editor layout');
  }
  return value;
}
