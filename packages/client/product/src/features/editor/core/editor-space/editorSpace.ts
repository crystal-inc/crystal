import type { StoredWorkspaceRef } from '@/features/workspace-runtime/storedWorkspaceRef';
import type { CanvasSession } from '../workspace/canvasSession';

/** Content identities belong to the editor container, independently of document/rendering types. */
export interface EditorResourceDescriptor {
  readonly kind: string;
  readonly key: string;
}
export interface CanvasResourceDescriptor extends EditorResourceDescriptor {
  readonly kind: 'canvas';
  readonly workspaceId: string;
  readonly reference?: StoredWorkspaceRef;
  readonly pageId?: string;
}
export interface EditorViewDescriptor<
  Resource extends EditorResourceDescriptor = EditorResourceDescriptor,
> {
  readonly viewId: string;
  readonly paneId: string;
  readonly resource: Resource;
}

export type EditorCommand = 'undo' | 'redo';

export interface EditorContentAdapter {
  readonly descriptor: EditorViewDescriptor;
  readonly signal: AbortSignal;
  /** Optional canvas inspection capability; other content leaves this absent. */
  readonly canvasSession?: () => CanvasSession | undefined;
  readonly commands: Partial<Record<EditorCommand, () => Promise<void>>>;
  /** Release only this content's mounted resources, never another view or its canonical data. */
  release(): void;
  /** Settle content-local input when another view receives focus. */
  deactivate?(): void;
  handleKeydown?(event: KeyboardEvent): void;
}

/** One container owns the editor's view identities and which one receives commands. */
export function createEditorSpace() {
  const views = new Map<string, EditorContentAdapter>();
  let focusedViewId: string | null = null;
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  const focus = (
    viewId: string,
    options?: { readonly awaitRegistration: boolean },
  ): void => {
    const view = views.get(viewId);
    if ((!view && !options?.awaitRegistration) || view?.signal.aborted) return;
    // A container can choose a valid tab before its asynchronous runtime registers.
    // Commands remain unavailable until that exact identity has registered.
    if (focusedViewId !== viewId)
      views.get(focusedViewId ?? '')?.deactivate?.();
    focusedViewId = viewId;
    notify();
  };
  const invoke = async (command: EditorCommand): Promise<void> => {
    const view = focusedViewId === null ? undefined : views.get(focusedViewId);
    if (!view || view.signal.aborted) return;
    // Capture command ownership before awaiting. A focus change cannot retarget it.
    await view.commands[command]?.();
  };
  return {
    register(view: EditorContentAdapter): () => void {
      const id = view.descriptor.viewId;
      if (views.has(id))
        throw new Error(`Editor view ${id} is already registered`);
      views.set(id, view);
      focusedViewId ??= id;
      notify();
      let released = false;
      return () => {
        if (released) return;
        released = true;
        if (views.get(id) !== view) return;
        views.delete(id);
        if (focusedViewId === id)
          focusedViewId = views.keys().next().value ?? null;
        view.release();
        notify();
      };
    },
    focus,
    getView: (id: string) => views.get(id),
    getViews: () => [...views.values()],
    getFocusedCanvasSession: () => {
      const view = views.get(focusedViewId ?? '');
      return !view || view.signal.aborted
        ? null
        : (view.canvasSession?.() ?? null);
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getFocusedViewId: () => focusedViewId,
    handleKeydown: (event: KeyboardEvent) =>
      views.get(focusedViewId ?? '')?.handleKeydown?.(event),
    invoke,
    history: { undo: () => invoke('undo'), redo: () => invoke('redo') },
  };
}
