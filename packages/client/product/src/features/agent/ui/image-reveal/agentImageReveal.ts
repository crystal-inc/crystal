import { canvasReceiptKey } from '../../application/agentCanvasActivity';
import type { BaseNode } from '@repo/engine/nodes';
import type { CanvasAnimationInstance } from '@repo/renderer';
import type { WorkspaceCanonicalActivity } from '@/features/editor/core/workspace/workspaceCanonicalActivity';
import { agentCanvasWorldPlacement } from '../agentCanvasAnimations';
import type { CanvasQuad } from '../agentCanvasGeometry';
import { PHOTO_REVEAL_MS } from './photoAnimationClips';

type ReadImageSources = (nodeId: string) => readonly string[];

export interface AgentImageRevealSource {
  getPageId(): string;
  getGeometry(nodeId: string): CanvasQuad | null;
  imageAssets?: {
    captureSources(): ReadImageSources;
    readSources: ReadImageSources;
    waitUntilReady(src: string): Promise<boolean> | null;
  };
}

export function canvasNodeImageSources(
  node: BaseNode | undefined,
): readonly string[] {
  if (!node?.components.appearance.visible) return [];
  const sources = new Set<string>();
  const image = node.components.image?.src;
  if (image) sources.add(image);
  for (const { paint, opacity, visible } of node.components.fills?.fills ??
    []) {
    if (visible && opacity > 0 && paint.type === 'image')
      sources.add(paint.imageHash);
  }
  return [...sources];
}

const MAX_WAIT_MS = 15_000;
const MAX_ACTIVE = 128;

interface PhotoReveal {
  readonly sources: readonly string[];
  readonly generation: number;
  readonly startedAt: number;
  timeout: ReturnType<typeof setTimeout>;
  readyAt?: number;
  shown: boolean;
}

/** A view-owned veil. It never holds the document apply or changes the asset. */
export function createAgentImageReveal(
  source: AgentImageRevealSource,
  invalidate: () => void,
) {
  const assets = source.imageAssets;
  const photos = new Map<string, PhotoReveal>();
  let previous: { key: string; read: ReadImageSources } | undefined;
  let generation = 0;

  const remove = (id: string) => {
    const photo = photos.get(id);
    if (photo) clearTimeout(photo.timeout);
    photos.delete(id);
  };

  const watch = (id: string, added: readonly string[]) => {
    if (!assets || (photos.size >= MAX_ACTIVE && !photos.has(id))) return;
    const waiting = added.flatMap((src) => {
      const result = assets.waitUntilReady(src);
      return result ? [{ src, result }] : [];
    });
    if (waiting.length === 0) return;
    remove(id);
    const expire = () => {
      remove(id);
      invalidate();
    };
    const photo: PhotoReveal = {
      sources: waiting.map(({ src }) => src),
      generation: ++generation,
      startedAt: performance.now(),
      timeout: setTimeout(expire, MAX_WAIT_MS),
      shown: false,
    };
    photos.set(id, photo);
    const finish = (ready: boolean) => {
      if (photos.get(id) !== photo) return;
      if (!ready || !photo.shown) {
        expire();
        return;
      }
      clearTimeout(photo.timeout);
      photo.readyAt = performance.now();
      photo.timeout = setTimeout(expire, PHOTO_REVEAL_MS);
      invalidate();
    };
    void Promise.all(waiting.map(({ result }) => result)).then(
      (results) => finish(results.every(Boolean)),
      () => finish(false),
    );
  };

  return {
    canonical(event: WorkspaceCanonicalActivity, hidden: boolean) {
      if (!assets || hidden || event.delivery === 'backfill') return;
      const key = canvasReceiptKey(event);
      if (event.phase === 'abandoned') {
        if (previous?.key === key) previous = undefined;
        return;
      }
      if (event.phase === 'before') {
        previous =
          event.author?.kind === 'agent'
            ? { key, read: assets.captureSources() }
            : undefined;
        return;
      }
      const before = previous?.key === key ? previous.read : undefined;
      previous = undefined;
      if (!before && photos.size === 0) return;
      const pageId = source.getPageId();
      const ids = event.targets
        ? event.targets
            .filter((target) => target.pageId === pageId)
            .map((target) => target.nodeId)
        : event.nodeIds;
      for (const id of ids) {
        const current = assets.readSources(id);
        const photo = photos.get(id);
        if (photo && photo.sources.some((src) => !current.includes(src)))
          remove(id);
        if (before && current.length) {
          const old = before(id);
          watch(
            id,
            current.filter((src) => !old.includes(src)),
          );
        }
      }
    },
    instances(reducedMotion: boolean, isVisible: (id: string) => boolean) {
      const now = performance.now();
      const instances: CanvasAnimationInstance[] = [];
      for (const [id, photo] of photos) {
        if (!isVisible(id) || (reducedMotion && photo.readyAt !== undefined))
          continue;
        const quad = source.getGeometry(id);
        if (!quad) continue;
        instances.push({
          id: `photo:${id}`,
          generation: photo.generation,
          clipId:
            photo.readyAt === undefined ? 'photo-loading' : 'photo-reveal',
          elapsedMs: now - (photo.readyAt ?? photo.startedAt),
          placement: agentCanvasWorldPlacement(quad),
          followNodeId: id,
          tints: [],
          reducedMotion,
        });
        photo.shown = true;
      }
      return instances;
    },
    clear() {
      previous = undefined;
      for (const id of photos.keys()) remove(id);
    },
  };
}
