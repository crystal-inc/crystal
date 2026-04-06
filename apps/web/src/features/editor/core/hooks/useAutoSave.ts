import { useEffect, useRef } from 'react';
import { useSceneStore } from '../stores/scene';
import { useWorkspaceStore } from '../stores/workspace';

const DEBOUNCE_MS = 2000;

export function useAutoSave() {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastVersionRef = useRef<number>(0);

  useEffect(() => {
    const flush = () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      useWorkspaceStore.getState().save();
    };

    // Subscribe to scene version changes
    const unsubscribe = useSceneStore.subscribe((state) => {
      if (state.version === lastVersionRef.current) return;
      lastVersionRef.current = state.version;

      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(flush, DEBOUNCE_MS);
    });

    // Cmd/Ctrl+S handler
    const handleKeyDown = (e: KeyboardEvent) => {
      const isMac = navigator.platform.startsWith('Mac');
      const isSave = e.key === 's' && (isMac ? e.metaKey : e.ctrlKey) && !e.shiftKey && !e.altKey;
      if (isSave) {
        e.preventDefault();
        flush();
      }
    };

    // Save on tab close
    // Note: flush() calls async save(). Browser may not wait for it to complete.
    // With 2s debounce, worst case is losing the last ~2s of work on tab close.
    // Future: use navigator.sendBeacon or sync localStorage buffer if this is a problem.
    const handleBeforeUnload = () => {
      flush();
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      flush();
      unsubscribe();
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, []);
}
