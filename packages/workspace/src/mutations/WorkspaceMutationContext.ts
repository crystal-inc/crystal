import type { SceneGraphLike } from '@repo/engine/scene';
import type { WorkspaceDoc } from '../doc/WorkspaceDoc';

const INACTIVE_CONTEXT_ERROR = 'WorkspaceMutationContext is no longer active';

export interface WorkspaceMutationContext {
  scene(pageId: string): SceneGraphLike;
}

interface WorkspaceMutationScope {
  readonly context: WorkspaceMutationContext;
  close(): void;
}

/** @internal WorkspaceActionRunner is the only lifecycle owner. */
export function createWorkspaceMutationContext(doc: WorkspaceDoc): WorkspaceMutationScope {
  let active = true;
  const scenes = new Map<string, SceneGraphLike>();

  const assertActive = (): void => {
    if (!active) throw new Error(INACTIVE_CONTEXT_ERROR);
  };

  const guardScene = (scene: SceneGraphLike): SceneGraphLike =>
    new Proxy(scene, {
      get: (target, property) => {
        assertActive();
        const value = Reflect.get(target, property, target) as unknown;
        if (typeof value !== 'function') return value;
        return (...args: unknown[]) => {
          assertActive();
          return Reflect.apply(value, target, args);
        };
      },
    });

  const context: WorkspaceMutationContext = Object.freeze({
    scene(pageId: string): SceneGraphLike {
      assertActive();
      const cached = scenes.get(pageId);
      if (cached) return cached;

      const page = doc.getPage(pageId);
      if (!page) throw new Error(`Workspace page not found: ${pageId}`);
      const scene = guardScene(page.sceneGraph);
      scenes.set(pageId, scene);
      return scene;
    },
  });

  return {
    context,
    close(): void {
      active = false;
      scenes.clear();
    },
  };
}
