import type { WorkspaceDoc } from '@repo/workspace';
import type { CanvasViewStatePorts } from '../engine/canvasStateBinding';
import { revealFirstContent } from '../operations/viewport/revealFirstContent';
import { subscribeWorkspaceCanonicalActivity } from './workspaceCanonicalActivity';

/**
 * Applies `revealFirstContent` to an agent's live writes, as Insert applies it
 * to its own: the agent's first content on an empty page is framed. Opening a
 * file or catching up after a reconnect never moves the camera. Returns the
 * release.
 */
export function revealAgentFirstContent(
  document: WorkspaceDoc,
  ports: CanvasViewStatePorts,
): () => void {
  /** Each live agent commit's reveal, by generation, until it applies. */
  const pending = new Map<number, () => void>();
  return subscribeWorkspaceCanonicalActivity(
    document,
    (activity) => {
      if (activity.author?.kind !== 'agent' || activity.delivery !== 'live')
        return;
      if (activity.phase === 'before') {
        pending.set(activity.generation, revealFirstContent(document, ports));
        return;
      }
      const reveal = pending.get(activity.generation);
      pending.delete(activity.generation);
      if (activity.phase === 'applied') reveal?.();
    },
    'after-presentation',
  );
}
