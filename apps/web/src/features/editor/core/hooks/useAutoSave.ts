import { useEffect, useRef } from 'react';
import { useSceneStore } from '../stores/scene';
import { useWorkspaceStore } from '../stores/workspace';
import { useDebouncedCallback } from '@/shared/hooks/useDebouncedCallback';

const DEBOUNCE_MS = 2000;

export function useAutoSave() {
  const lastSceneVersionRef = useRef<number>(0);
  const lastWsVersionRef = useRef<number>(0);
  const { trigger, flush } = useDebouncedCallback(
    () => useWorkspaceStore.getState().save(),
    DEBOUNCE_MS,
  );

  useEffect(() => {
    // Trigger save on scene changes (node edits)
    const unsubScene = useSceneStore.subscribe((state) => {
      if (state.version === lastSceneVersionRef.current) return;
      lastSceneVersionRef.current = state.version;
      trigger();
    });

    // Trigger save on workspace changes (page add/remove/rename, settings)
    const unsubWs = useWorkspaceStore.subscribe((state) => {
      if (state.wsVersion === lastWsVersionRef.current) return;
      lastWsVersionRef.current = state.wsVersion;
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
      unsubScene();
      unsubWs();
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [trigger, flush]);
}
