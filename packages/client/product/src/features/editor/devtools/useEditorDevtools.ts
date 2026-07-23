import { useCallback, useRef, useState } from 'react';
import { useMountEffect } from '@repo/shared/react';

export type EditorDevtoolsTab = 'performance' | 'logs';

export interface EditorDevtoolsState {
  open: boolean;
  activeTab: EditorDevtoolsTab;
  toggle: () => void;
  close: () => void;
  selectTab: (tab: EditorDevtoolsTab) => void;
  isVisible: (tab: EditorDevtoolsTab) => boolean;
}

export function useEditorDevtools(): EditorDevtoolsState {
  const [open, setOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<EditorDevtoolsTab>('performance');
  const openRef = useRef(false);
  const activeTabRef = useRef<EditorDevtoolsTab>('performance');

  const toggle = useCallback(() => {
    const next = !openRef.current;
    openRef.current = next;
    setOpen(next);
  }, []);

  const close = useCallback(() => {
    openRef.current = false;
    setOpen(false);
  }, []);

  const selectTab = useCallback((tab: EditorDevtoolsTab) => {
    activeTabRef.current = tab;
    setActiveTab(tab);
  }, []);

  const isVisible = useCallback((tab: EditorDevtoolsTab) => openRef.current && activeTabRef.current === tab, []);

  useMountEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === 'p') {
        event.preventDefault();
        toggle();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  return { open, activeTab, toggle, close, selectTab, isVisible };
}
