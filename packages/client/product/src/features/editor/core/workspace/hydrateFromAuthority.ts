import type { WorkspaceDoc } from '@repo/workspace';
import type { WorkspaceHeadStore } from './workspaceHead';

/**
 * Completes a document that is awaiting authority once the realtime client
 * has applied the first authoritative head. Returns a detach function.
 */
export function hydrateFromAuthority(
  document: WorkspaceDoc,
  head: WorkspaceHeadStore,
  onFailure: (error: unknown) => void,
): () => void {
  let stopped = !document.isAwaitingAuthority();
  let unsubscribe = (): void => undefined;
  const stop = () => {
    stopped = true;
    unsubscribe();
  };
  const check = () => {
    if (stopped) return;
    if (!document.isAwaitingAuthority()) return stop();
    const snapshot = head.getSnapshot();
    if (snapshot.connectivity === 'failed') {
      stop();
      onFailure(new Error('Could not load this workspace from the server.'));
      return;
    }
    if (snapshot.serverSequence === null) return;
    stop();
    document.completeFreshHydration('authoritative').catch(onFailure);
  };
  if (stopped) return stop;
  unsubscribe = head.subscribe(check);
  check();
  return stop;
}
