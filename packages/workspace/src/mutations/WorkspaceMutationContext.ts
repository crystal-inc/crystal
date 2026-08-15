import type { SceneGraphLike, SceneGraphsByPage } from '@repo/engine/scene';
import type { ThemeStore, VariableStore } from '@repo/engine/variables';
import type { WorkspaceDoc } from '../doc/WorkspaceDoc';
import { devTrace, devTraceId, devTraceObjectId } from '@repo/shared';

const INACTIVE_CONTEXT_ERROR = 'WorkspaceMutationContext is no longer active';

export interface WorkspaceMutationContext extends SceneGraphsByPage {
  scene(pageId: string): SceneGraphLike;
  variables(): VariableStore;
  themes(): ThemeStore;
}

interface WorkspaceMutationScope {
  readonly context: WorkspaceMutationContext;
  close(): void;
}

/** @internal WorkspaceActionRunner is the only lifecycle owner. */
export function createWorkspaceMutationContext(
  doc: WorkspaceDoc,
): WorkspaceMutationScope {
  const contextId = devTraceId('mutation-context');
  devTrace('mutation-context.created', () => ({
    contextId,
    doc: devTraceObjectId(doc, 'doc'),
  }));
  let active = true;
  const scenes = new Map<string, SceneGraphLike>();
  let variables: VariableStore | null = null;
  let themes: ThemeStore | null = null;
  const guardedCapabilities = new WeakMap<object, object>();

  const assertActive = (): void => {
    if (!active) throw new Error(INACTIVE_CONTEXT_ERROR);
  };

  const isCapability = (value: object): boolean => {
    if (Array.isArray(value)) return false;
    const prototype = Object.getPrototypeOf(value) as object | null;
    if (prototype !== null && prototype !== Object.prototype) return true;
    return Object.values(value).some((entry) => typeof entry === 'function');
  };

  const guardReturnedValue = (value: unknown): unknown =>
    value !== null && typeof value === 'object' && isCapability(value)
      ? guardCapability(value)
      : value;

  const guardCapability = <T extends object>(capability: T): T => {
    const existing = guardedCapabilities.get(capability);
    if (existing) return existing as T;
    const guarded = new Proxy(capability, {
      get: (target, property) => {
        assertActive();
        const value = Reflect.get(target, property, target) as unknown;
        if (typeof value !== 'function') return value;
        return (...args: unknown[]) => {
          assertActive();
          return guardReturnedValue(Reflect.apply(value, target, args));
        };
      },
    });
    guardedCapabilities.set(capability, guarded);
    return guarded;
  };

  const context: WorkspaceMutationContext = Object.freeze({
    getPageIds(): readonly string[] {
      assertActive();
      return doc.getPages().map(({ id }) => id);
    },
    scene(pageId: string): SceneGraphLike {
      assertActive();
      const cached = scenes.get(pageId);
      if (cached) {
        devTrace('mutation-context.scene-cached', () => ({
          contextId,
          pageId,
          scene: devTraceObjectId(cached as object, 'graph-capability'),
        }));
        return cached;
      }

      const page = doc.getPage(pageId);
      if (!page) {
        devTrace('mutation-context.scene-missing-page', () => ({
          contextId,
          pageId,
        }));
        throw new Error(`Workspace page not found: ${pageId}`);
      }
      const scene = guardCapability(page.sceneGraph);
      scenes.set(pageId, scene);
      devTrace('mutation-context.scene-created', () => ({
        contextId,
        pageId,
        sourceGraph: devTraceObjectId(page.sceneGraph, 'graph'),
        scene: devTraceObjectId(scene as object, 'graph-capability'),
      }));
      return scene;
    },
    variables(): VariableStore {
      assertActive();
      if (!variables) variables = guardCapability(doc.variableStore);
      return variables;
    },
    themes(): ThemeStore {
      assertActive();
      if (!themes) themes = guardCapability(doc.themeStore);
      return themes;
    },
  });

  return {
    context,
    close(): void {
      devTrace('mutation-context.closed', () => ({
        contextId,
        cachedSceneIds: [...scenes.keys()],
      }));
      active = false;
      scenes.clear();
      variables = null;
      themes = null;
    },
  };
}
