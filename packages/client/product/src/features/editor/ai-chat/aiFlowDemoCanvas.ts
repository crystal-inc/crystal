import { createSetPropertyIntent } from '@repo/engine/operations';
import { createNode, type BaseNode } from '@repo/engine/nodes';
import { nodeSceneTarget, type LocalScene } from '@repo/engine/scene';
import { getCanvasVisibleRect } from '@/features/editor/core/stores/canvasViewportSize';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { insertNode } from '@/features/editor/core/operations/insertNode';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { getCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { resolveScenePageId } from '@/features/editor/core/engine/scenePage';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { commitEditIntents } from '@/features/editor/core/workspace/semanticEdits';
import { PROPERTY_TARGET } from '@/features/editor/ui/properties/propertyTargets';
import {
  aiFlowMotionDuration,
  runAiFlowMotion,
  type AiFlowMotionInput,
} from './aiFlowDemoMotion';
import type {
  AiFlowCursorPoint,
  AiFlowDemoCanvasPlayback,
  AiFlowDemoCanvasSession,
  AiFlowDemoCanvasSessionDescriptor,
} from './aiFlowDemoRun';

const CARD_WIDTH = 280;
const CARD_HEIGHT = 180;
const PROVISIONAL_WIDTH = 240;
const PROVISIONAL_HEIGHT = 150;
const CARD_GAP = 32;

const SUBAGENT_CARDS = {
  layout: {
    index: 0,
    name: 'AI Flow — Layout',
    color: { r: 0.18, g: 0.42, b: 1, a: 1 },
  },
  content: {
    index: 1,
    name: 'AI Flow — Content',
    color: { r: 0.55, g: 0.36, b: 0.96, a: 1 },
  },
  visual: {
    index: 2,
    name: 'AI Flow — Visual',
    color: { r: 0.98, g: 0.45, b: 0.09, a: 1 },
  },
} as const;

let canonicalMutationTail: Promise<void> = Promise.resolve();

type RunMotion = (input: AiFlowMotionInput) => Promise<void>;

interface AiFlowDemoCanvasOptions {
  readonly runMotion?: RunMotion;
  readonly pause?: (delayMs: number, signal: AbortSignal) => Promise<void>;
}

class AiFlowPageChangedError extends Error {
  constructor() {
    super('AI flow target page changed');
    this.name = 'AiFlowPageChangedError';
  }
}

class AiFlowTargetConflictError extends Error {
  constructor() {
    super('AI flow target was edited by the user');
    this.name = 'AiFlowTargetConflictError';
  }
}

function abortError(): Error {
  const error = new Error('AI flow canvas playback aborted');
  error.name = 'AbortError';
  return error;
}

function pause(delayMs: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, delayMs);
    const onAbort = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      reject(abortError());
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function waitForPage(pageId: string, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(abortError());
  if (useActivePageStore.getState().activePageId === pageId)
    return Promise.resolve();
  return new Promise((resolve, reject) => {
    const unsubscribe = useActivePageStore.subscribe((state) => {
      if (state.activePageId !== pageId) return;
      cleanup();
      resolve();
    });
    const onAbort = () => {
      cleanup();
      reject(abortError());
    };
    const cleanup = () => {
      unsubscribe();
      signal.removeEventListener('abort', onAbort);
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function queueCanonicalMutation<T>(mutation: () => Promise<T>): Promise<T> {
  const next = canonicalMutationTail.then(mutation, mutation);
  canonicalMutationTail = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

export function createAiFlowDemoCanvasSession(
  descriptor: AiFlowDemoCanvasSessionDescriptor,
  options: AiFlowDemoCanvasOptions = {},
): AiFlowDemoCanvasSession {
  const graph = requireGraph();
  const doc = getCurrentDoc();
  const pageId = doc
    ? resolveScenePageId(doc, graph, useActivePageStore.getState().activePageId)
    : undefined;
  if (!pageId) throw new Error('AI flow requires an active canvas page');

  const visible = getCanvasVisibleRect();
  const viewport = useViewportStore.getState();
  const centerX = (visible.x + visible.width / 2 - viewport.x) / viewport.scale;
  const centerY =
    (visible.y + visible.height / 2 - viewport.y) / viewport.scale;
  const firstX = centerX - (CARD_WIDTH * 3 + CARD_GAP * 2) / 2;
  const top = centerY - CARD_HEIGHT / 2;
  const card = SUBAGENT_CARDS[descriptor.subagent.id];
  const owner = Symbol(
    `ai-flow-${descriptor.taskId}-${descriptor.subagent.id}`,
  );
  const scenes = new Set<LocalScene>();
  const motion = options.runMotion ?? runAiFlowMotion;
  const wait = options.pause ?? pause;
  let cursorPoint: AiFlowCursorPoint = Object.freeze({
    x: firstX + card.index * (CARD_WIDTH + CARD_GAP) - 48,
    y: top - 36,
  });
  let disposed = false;

  const assertRunning = (signal: AbortSignal) => {
    if (disposed || signal.aborted) throw abortError();
  };

  const currentCapability = () => {
    const scene = getCurrentLocalScene();
    if (!scene) throw new Error('AI flow canvas overlay is unavailable');
    scenes.add(scene);
    return scene.forOwner(owner);
  };

  const publish = (
    playback: AiFlowDemoCanvasPlayback,
    point: AiFlowCursorPoint,
    phase: 'moving' | 'pressed' | 'dragging' | 'released',
  ) => {
    cursorPoint = Object.freeze({ ...point });
    playback.publishCursor({ point: cursorPoint, phase, visible: true });
  };

  const animate = async (
    playback: AiFlowDemoCanvasPlayback,
    to: AiFlowCursorPoint,
    phase: 'moving' | 'dragging',
    onFrame?: (point: AiFlowCursorPoint, progress: number) => void,
  ) => {
    const from = cursorPoint;
    await motion({
      from,
      to,
      durationMs: aiFlowMotionDuration(from, to),
      signal: playback.signal,
      onFrame: (point, progress) => {
        onFrame?.(point, progress);
        publish(playback, point, phase);
      },
    });
  };

  const withActivePage = async <T>(
    playback: AiFlowDemoCanvasPlayback,
    action: (assertPage: () => void) => Promise<T>,
  ): Promise<T> => {
    while (true) {
      assertRunning(playback.signal);
      await waitForPage(pageId, playback.signal);
      let pageChanged = false;
      const unsubscribe = useActivePageStore.subscribe((state) => {
        if (state.activePageId !== pageId) pageChanged = true;
      });
      const assertPage = () => {
        assertRunning(playback.signal);
        if (pageChanged) throw new AiFlowPageChangedError();
      };
      try {
        return await action(assertPage);
      } catch (error) {
        if (!(error instanceof AiFlowPageChangedError)) throw error;
        for (const scene of scenes) scene.releaseOwner(owner);
      } finally {
        unsubscribe();
      }
    }
  };

  const createCard = async (
    playback: AiFlowDemoCanvasPlayback,
  ): Promise<BaseNode> => {
    const start = Object.freeze({
      x: firstX + card.index * (CARD_WIDTH + CARD_GAP),
      y: top,
    });
    const provisionalEnd = Object.freeze({
      x: start.x + PROVISIONAL_WIDTH,
      y: start.y + PROVISIONAL_HEIGHT,
    });

    return withActivePage(playback, async (assertPage) => {
      const capability = currentCapability();
      const ghost = createNode('rect', {
        transform: {
          x: start.x,
          y: start.y,
          width: 1,
          height: 1,
          rotation: 0,
        },
        fills: {
          fills: [
            {
              paint: { type: 'solid', color: card.color },
              opacity: 1,
              visible: true,
            },
          ],
        },
      });
      ghost.name = card.name;
      try {
        await animate(playback, start, 'moving', () => assertPage());
        publish(playback, start, 'pressed');
        await wait(110, playback.signal);
        assertPage();
        capability.addGhost(ghost, null);
        await animate(playback, provisionalEnd, 'dragging', (point) => {
          assertPage();
          capability.overrideNode(ghost.id, {
            transform: {
              width: Math.max(1, point.x - start.x),
              height: Math.max(1, point.y - start.y),
            },
          });
        });
        publish(playback, provisionalEnd, 'released');
        capability.remove(ghost.id);
        assertPage();
        const result = await queueCanonicalMutation(async () => {
          assertPage();
          return insertNode({
            parentId: null,
            node: {
              id: ghost.id,
              type: 'rect',
              name: card.name,
              components: {
                transform: {
                  x: start.x,
                  y: start.y,
                  width: PROVISIONAL_WIDTH,
                  height: PROVISIONAL_HEIGHT,
                  rotation: 0,
                },
                fills: {
                  fills: [
                    {
                      paint: { type: 'solid', color: card.color },
                      opacity: 1,
                      visible: true,
                    },
                  ],
                },
              },
            },
          });
        });
        if (!result.ok) {
          throw new Error(
            result.error?.message ?? 'Could not update the canvas',
          );
        }
        return graph.getNode(ghost.id) ?? ghost;
      } catch (error) {
        capability.clear();
        throw error;
      }
    });
  };

  const resizeCard = async (
    node: BaseNode,
    playback: AiFlowDemoCanvasPlayback,
  ): Promise<void> => {
    await withActivePage(playback, async (assertPage) => {
      const capability = currentCapability();
      const transform = graph.getNode(node.id)?.components.transform;
      if (!transform) return;
      const from = Object.freeze({
        x: transform.x + transform.width,
        y: transform.y + transform.height,
      });
      const to = Object.freeze({
        x: transform.x + CARD_WIDTH,
        y: transform.y + CARD_HEIGHT,
      });
      let conflicted = false;
      const unsubscribeNode = graph.subscribeNode(node.id, () => {
        conflicted = true;
        capability.releaseOverride(node.id);
      });
      try {
        if (cursorPoint.x !== from.x || cursorPoint.y !== from.y) {
          await animate(playback, from, 'moving', () => assertPage());
        } else {
          publish(playback, from, 'moving');
        }
        publish(playback, from, 'pressed');
        await wait(140, playback.signal);
        assertPage();
        await animate(playback, to, 'dragging', (point) => {
          assertPage();
          if (conflicted) throw new AiFlowTargetConflictError();
          capability.overrideNode(node.id, {
            transform: {
              width: Math.max(1, point.x - transform.x),
              height: Math.max(1, point.y - transform.y),
            },
          });
        });
        publish(playback, to, 'released');
      } catch (error) {
        if (error instanceof AiFlowTargetConflictError) return;
        throw error;
      } finally {
        unsubscribeNode();
      }
      if (conflicted || !graph.getNode(node.id)) return;
      try {
        await queueCanonicalMutation(async () => {
          assertPage();
          await commitEditIntents(
            'Resize AI flow card',
            [
              createSetPropertyIntent(
                nodeSceneTarget(node.id),
                PROPERTY_TARGET.transform.width,
                CARD_WIDTH,
              ),
              createSetPropertyIntent(
                nodeSceneTarget(node.id),
                PROPERTY_TARGET.transform.height,
                CARD_HEIGHT,
              ),
            ],
            graph,
          );
        });
      } finally {
        capability.releaseOverride(node.id);
      }
    });
  };

  return Object.freeze({
    async play(playback: AiFlowDemoCanvasPlayback): Promise<void> {
      assertRunning(playback.signal);
      const node = await createCard(playback);
      await resizeCard(node, playback);
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      for (const scene of scenes) scene.releaseOwner(owner);
      scenes.clear();
    },
  });
}
