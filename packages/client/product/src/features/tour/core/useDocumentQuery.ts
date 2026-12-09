import { useSyncExternalStore } from 'react';

const listeners = new Set<() => void>();
let observer: MutationObserver | null = null;

function notify(): void {
  for (const listener of [...listeners]) listener();
}

/** One observer for every reader, held only while one is mounted. */
function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (!observer) {
    observer = new MutationObserver(notify);
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['class', 'style', 'hidden', 'role', 'aria-modal'],
    });
    window.addEventListener('resize', notify);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0 || !observer) return;
    observer.disconnect();
    observer = null;
    window.removeEventListener('resize', notify);
  };
}

/** `read` again whenever the document's elements change. Its answer must be stable. */
export function useDocumentQuery<T>(read: () => T): T {
  return useSyncExternalStore(subscribe, read);
}
