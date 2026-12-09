import { useCallback, useRef, useState } from 'react';
import { useMountEffect } from '@repo/shared/react';

export type EditorDevtoolsTab =
  | 'performance'
  | 'logs'
  | 'autocomplete'
  | 'animations'
  | 'onboarding'
  | 'tour';

export interface EditorDevtoolsState {
  open: boolean;
  activeTab: EditorDevtoolsTab;
  toggle: () => void;
  close: () => void;
  selectTab: (tab: EditorDevtoolsTab) => void;
  isVisible: (tab: EditorDevtoolsTab) => boolean;
}

export type VisibleTabChangeHandler = (tab: EditorDevtoolsTab | null) => void;

export function useEditorDevtools(
  onVisibleTabChange: VisibleTabChangeHandler,
): EditorDevtoolsState {
  const [open, setOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<EditorDevtoolsTab>('performance');
  const openRef = useRef(false);
  const activeTabRef = useRef<EditorDevtoolsTab>('performance');

  const toggle = useCallback(() => {
    const next = !openRef.current;
    openRef.current = next;
    onVisibleTabChange(next ? activeTabRef.current : null);
    setOpen(next);
  }, [onVisibleTabChange]);

  const close = useCallback(() => {
    openRef.current = false;
    onVisibleTabChange(null);
    setOpen(false);
  }, [onVisibleTabChange]);

  const selectTab = useCallback(
    (tab: EditorDevtoolsTab) => {
      activeTabRef.current = tab;
      onVisibleTabChange(openRef.current ? tab : null);
      setActiveTab(tab);
    },
    [onVisibleTabChange],
  );

  const isVisible = useCallback(
    (tab: EditorDevtoolsTab) => openRef.current && activeTabRef.current === tab,
    [],
  );

  useMountEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (
        (event.metaKey || event.ctrlKey) &&
        event.shiftKey &&
        event.key.toLowerCase() === 'p'
      ) {
        event.preventDefault();
        toggle();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  return { open, activeTab, toggle, close, selectTab, isVisible };
}
