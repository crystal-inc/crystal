import { useEffect, useRef } from 'react';
import { useSceneStore } from '../stores/scene';
import { useWorkspaceStore } from '../stores/workspace';
import { useDebouncedCallback } from '@/shared/hooks/useDebouncedCallback';

const DEBOUNCE_MS = 2000;

export function useAutoSave() {
  const lastVersionRef = useRef<number>(0);
  const { trigger, flush } = useDebouncedCallback(
    () => useWorkspaceStore.getState().save(),
    DEBOUNCE_MS,
  );

  useEffect(() => {
    const unsubscribe = useSceneStore.subscribe((state) => {
      if (state.version === lastVersionRef.current) return;
      lastVersionRef.current = state.version;
      trigger();
    });

    const handleKeyDown = (e: KeyboardEvent) => {
      const isMac = navigator.platform.startsWith('Mac');
      const isSave = e.key === 's' && (isMac ? e.metaKey : e.ctrlKey) && !e.shiftKey && !e.altKey;
      if (isSave) {
        e.preventDefault();
        flush();
      }
    };

    const handleBeforeUnload = () => flush();

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      flush();
      unsubscribe();
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [trigger, flush]);
}
