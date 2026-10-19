import { devTrace } from '@repo/shared';
import type { SceneReveal } from '@repo/renderer';
import type { WorkspaceCanonicalActivity } from '@/features/editor/core/workspace/workspaceCanonicalActivity';
import type { ScenePresentationReader } from './captureScenePresentation';
import { createAgentSceneAnimation } from './AgentSceneAnimation';

const rowKey = (event: WorkspaceCanonicalActivity) =>
  `${event.generation}:${event.serverSequence}:${event.stateHash}`;
interface Source {
  captureChanges?(isGrowing: (id: string) => boolean): ScenePresentationReader;
  setReveals?(reveals: readonly SceneReveal[]): void;
  getPageId(): string;
  getAncestorIds?(id: string): readonly string[];
}

/** Owns the canonical-row → resolved-layout → paint lifecycle for artificial scene presentation. */
export function createAgentScenePresentation(source: Source) {
  const animation = createAgentSceneAnimation();
  let pending: {
    key: string;
    read: ScenePresentationReader;
    ids: readonly string[] | null;
  } | null = null;
  let expiry: ReturnType<typeof setTimeout> | null = null;
  let wasActive = false;
  const clearPending = () => {
    pending = null;
    if (expiry !== null) clearTimeout(expiry);
    expiry = null;
  };
  const resolve = (now: number) => {
    if (!pending?.ids) return;
    const batch = pending.read(pending.ids);
    animation.accept(batch, now);
    if (batch.frames.length)
      devTrace('design-agent.frame-growth', () => ({
        pageId: source.getPageId(),
        frames: batch.frames,
        insertedRoots: batch.inserted.map((item) => item.nodeId),
      }));
  };
  return {
    canonical(event: WorkspaceCanonicalActivity, now: number) {
      if (event.phase === 'before') {
        clearPending();
        if (event.delivery === 'backfill' || event.author?.kind !== 'agent') {
          animation.clear();
          source.setReveals?.([]);
          return;
        }
        const read = source.captureChanges?.(animation.isPresenting);
        if (read) pending = { key: rowKey(event), read, ids: null };
      } else if (pending?.key === rowKey(event)) {
        pending.ids = event.targets
          ? event.targets
              .filter((target) => target.pageId === source.getPageId())
              .map((target) => target.nodeId)
          : event.nodeIds;
        resolve(now);
        expiry = setTimeout(clearPending, 1500);
      }
    },
    refresh(now: number) {
      resolve(now);
      const paint = animation.sample(now);
      source.setReveals?.(paint);
      if (wasActive && paint.length === 0)
        devTrace('design-agent.frame-growth-finished', () => ({
          pageId: source.getPageId(),
        }));
      wasActive = paint.length > 0;
      return wasActive;
    },
    fraction: animation.fraction,
    hasFrame: animation.hasFrame,
    frameIds: animation.frameIds,
    readyAt(
      id: string,
      created: boolean,
      now: number,
      operation: 'edit' | 'read' | 'look' | 'review',
    ) {
      const ids = [id, ...(source.getAncestorIds?.(id) ?? [])];
      return operation === 'edit'
        ? created
          ? animation.hasFrame(id)
            ? animation.insertionReadyAt(ids, now)
            : animation.contentReadyAt(ids, now)
          : now
        : animation.scanReadyAt(ids, now);
    },
    clear() {
      clearPending();
      animation.clear();
      wasActive = false;
      source.setReveals?.([]);
    },
  };
}
