import { InteractionTaskScope, type SharedEngineContext } from '@repo/renderer';
import {
  SpatialIndex,
  type Point,
  type WorldTransformCache,
} from '@repo/engine/geometry';
import { LocalScene, type SceneGraph } from '@repo/engine/scene';
import type { createStateProvider } from '@/features/editor/core/engine/stateProvider';

const CANVAS_RECT = {
  left: 0,
  top: 0,
  right: 800,
  bottom: 600,
  width: 800,
  height: 600,
  x: 0,
  y: 0,
  toJSON: () => ({}),
} as DOMRect;

export function pointer(type: string, point: Point): PointerEvent {
  return new PointerEvent(type, {
    clientX: point.x,
    clientY: point.y,
    button: 0,
    pointerId: 1,
  });
}

export function rotatePoint(
  point: Point,
  pivot: Point,
  deltaDeg: number,
): Point {
  const angle = (deltaDeg * Math.PI) / 180;
  const dx = point.x - pivot.x;
  const dy = point.y - pivot.y;
  return {
    x: pivot.x + dx * Math.cos(angle) - dy * Math.sin(angle),
    y: pivot.y + dx * Math.sin(angle) + dy * Math.cos(angle),
  };
}

export function interactionContext(
  state: ReturnType<typeof createStateProvider>,
  graph: SceneGraph,
  cache: WorldTransformCache,
  presence?: SharedEngineContext['presence'],
): SharedEngineContext {
  let localPresence: ReturnType<
    SharedEngineContext['presence']['getLocalPresence']
  > = null;
  const canvas = document.createElement('canvas');
  canvas.getBoundingClientRect = () => CANVAS_RECT;
  return {
    canvas,
    state,
    presence: presence ?? {
      getLocalPresence: () => localPresence,
      setLocalPresence: (next) => {
        localPresence = next;
      },
      getRemotePresences: () => new Map(),
      subscribe: () => () => {},
      setLocalKey: () => {},
      setSharedKey: () => {},
      getKeyedPresences: () => new Map(),
      subscribeKeyed: () => () => {},
    },
    keyboard: {
      onKeydown: (listener) => {
        window.addEventListener('keydown', listener);
        return () => window.removeEventListener('keydown', listener);
      },
      claimKeydown: (listener) => {
        window.addEventListener('keydown', listener);
        return () => window.removeEventListener('keydown', listener);
      },
      onKeyup: (listener) => {
        window.addEventListener('keyup', listener);
        return () => window.removeEventListener('keyup', listener);
      },
    } as SharedEngineContext['keyboard'],
    dirtyTracker: {
      flush: () =>
        0 as unknown as ReturnType<
          SharedEngineContext['dirtyTracker']['flush']
        >,
      markAll: () => {},
      markNode: () => {},
    },
    getPlugin: () => undefined,
    requestRender: () => {},
    textEditing: null,
    worldTransformCache: cache,
    spatialIndex: new SpatialIndex(),
    // Unbuilt, exactly as buildEngineContext seeds it: nothing trusts the
    // index until SpatialIndexSystem records the graph and version it indexed.
    insertionIndex: new SpatialIndex(),
    insertionIndexGraph: null,
    insertionIndexVersion: -1,
    localScene: new LocalScene(graph),
    interactionTasks: new InteractionTaskScope(),
    lodFlags: {} as SharedEngineContext['lodFlags'],
  };
}
