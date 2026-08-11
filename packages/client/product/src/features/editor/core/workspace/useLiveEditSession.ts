import {
  NodeLiveEditSession,
  writeOverridesToGraph,
  type GestureKind,
  type NodeLiveEditIntent,
} from '@repo/renderer';
import type { NodeComponents } from '@repo/engine/nodes';
import { useCallback, useMemo, useRef } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';
import { presenceProvider } from '@/features/editor/core/engine/presenceProvider';
import {
  getCurrentLocalScene,
  subscribeCurrentLocalScene,
} from '@/features/editor/core/engine/currentLocalScene';
import {
  CanvasBackgroundLiveEditSession,
} from './projections/CanvasBackgroundLiveEditSession';
import { useCanvasPreferencesStore } from '@/features/editor/core/stores/canvasPreferences';
import type { CanvasBackgroundState } from '@repo/renderer';

export type LiveEditOwner = symbol;

export interface LiveEditSessionBinding {
  begin(kind?: GestureKind): LiveEditOwner;
  preview(intent: NodeLiveEditIntent, owner?: LiveEditOwner): void;
  write(label: string, intents: readonly NodeLiveEditIntent[], owner?: LiveEditOwner): void;
  commit(label?: string, owner?: LiveEditOwner): Promise<void>;
  cancel(owner?: LiveEditOwner): void;
  end(owner?: LiveEditOwner): void;
}

export interface OwnedLiveEditSessionBinding {
  begin(kind?: GestureKind): void;
  preview(intent: NodeLiveEditIntent): void;
  write(label: string, intents: readonly NodeLiveEditIntent[]): void;
  commit(label?: string): Promise<void>;
  cancel(): void;
  end(): void;
}

export interface OwnedCanvasBackgroundLiveEditSessionBinding {
  begin(): void;
  preview(background: CanvasBackgroundState): void;
  commit(): Promise<void>;
  cancel(): void;
}

const state = createStateProvider();
let session: NodeLiveEditSession | null = null;
let active = false;
let activeOwner: LiveEditOwner | null = null;
let lastLabel = 'Edit';

function ownsActiveSession(owner?: LiveEditOwner): boolean {
  return owner === undefined || owner === activeOwner;
}

function begin(kind?: GestureKind): LiveEditOwner {
  session?.cancel();
  activeOwner = Symbol('node-live-edit-owner');
  const localScene = getCurrentLocalScene();
  session = localScene
    ? new NodeLiveEditSession({
        presence: presenceProvider,
        state,
        localScene: localScene.forOwner(activeOwner),
        owner: activeOwner,
        kind,
      })
    : null;
  session?.begin();
  active = true;
  return activeOwner;
}

function preview(intent: NodeLiveEditIntent, owner?: LiveEditOwner): void {
  if (!active || !ownsActiveSession(owner)) return;
  session?.preview(intent);
}

function collectTransformSpaces(
  intents: readonly NodeLiveEditIntent[],
): ReadonlyMap<string, 'world' | 'local'> {
  const spaces = new Map<string, 'world' | 'local'>();
  let batchSpace: 'world' | 'local' | undefined;
  for (const intent of intents) {
    if (intent.patch.transform === undefined) continue;
    const space = intent.transformSpace ?? 'world';
    if (batchSpace !== undefined && batchSpace !== space) {
      throw new Error('Node live edit mixes transform spaces in one write');
    }
    batchSpace = space;
    spaces.set(intent.id, space);
  }
  return spaces;
}

function write(label: string, intents: readonly NodeLiveEditIntent[], owner?: LiveEditOwner): void {
  if (!ownsActiveSession(owner)) return;
  const transformSpaces = collectTransformSpaces(intents);
  if (active) {
    lastLabel = label;
    for (const intent of intents) session?.preview(intent);
    return;
  }

  const overrides = new Map<string, Partial<NodeComponents>>();
  for (const intent of intents) {
    const previous = overrides.get(intent.id);
    overrides.set(intent.id, previous ? { ...previous, ...intent.patch } : intent.patch);
  }
  if (overrides.size === 0) return;
  void state.commit(label, (scene) =>
    writeOverridesToGraph(scene, overrides, {
      localTransformIds: new Set(
        [...transformSpaces]
          .filter(([, space]) => space === 'local')
          .map(([id]) => id),
      ),
    }),
  );
}

async function commit(label?: string, owner?: LiveEditOwner): Promise<void> {
  if (!ownsActiveSession(owner)) return;
  const current = session;
  session = null;
  active = false;
  activeOwner = null;
  if (current) await current.commit(label ?? lastLabel);
}

function cancel(owner?: LiveEditOwner): void {
  if (!ownsActiveSession(owner)) return;
  session?.cancel();
  session = null;
  active = false;
  activeOwner = null;
}

/** Cancel the product-wide node live-edit session during an editor reset. */
export function cancelCurrentLiveEditSession(): void {
  cancel();
}

function end(owner?: LiveEditOwner): void {
  void commit(undefined, owner).catch((error: unknown) => {
    console.error('[useLiveEditSession] commit failed', error);
  });
}

subscribeCurrentLocalScene(() => cancel());

const binding: LiveEditSessionBinding = { begin, preview, write, commit, cancel, end };

export function useLiveEditSession(): LiveEditSessionBinding {
  return binding;
}

export function useOwnedLiveEditSession(): OwnedLiveEditSessionBinding {
  const owner = useRef<LiveEditOwner | null>(null);
  const beginOwned = useCallback((kind?: GestureKind) => {
    owner.current = binding.begin(kind);
  }, []);
  const previewOwned = useCallback((intent: NodeLiveEditIntent) => {
    if (owner.current) binding.preview(intent, owner.current);
  }, []);
  const writeOwned = useCallback((label: string, intents: readonly NodeLiveEditIntent[]) => {
    binding.write(label, intents, owner.current ?? undefined);
  }, []);
  const commitOwned = useCallback(async (label?: string) => {
    const token = owner.current;
    if (!token) return;
    owner.current = null;
    await binding.commit(label, token);
  }, []);
  const cancelOwned = useCallback(() => {
    const token = owner.current;
    if (!token) return;
    owner.current = null;
    binding.cancel(token);
  }, []);
  const endOwned = useCallback(() => {
    const token = owner.current;
    if (!token) return;
    owner.current = null;
    binding.end(token);
  }, []);

  useMountEffect(() => () => {
    const token = owner.current;
    if (token) binding.cancel(token);
    owner.current = null;
  });

  return useMemo(
    () => ({
      begin: beginOwned,
      preview: previewOwned,
      write: writeOwned,
      commit: commitOwned,
      cancel: cancelOwned,
      end: endOwned,
    }),
    [beginOwned, previewOwned, writeOwned, commitOwned, cancelOwned, endOwned],
  );
}

export function useOwnedCanvasBackgroundLiveEditSession(): OwnedCanvasBackgroundLiveEditSessionBinding {
  const current = useRef<CanvasBackgroundLiveEditSession | null>(null);
  const beginCanvasEdit = useCallback(() => {
    current.current?.cancel();
    current.current = new CanvasBackgroundLiveEditSession({
      presence: presenceProvider,
      preferences: useCanvasPreferencesStore.getState(),
    });
    current.current.begin();
  }, []);
  const previewCanvasEdit = useCallback((background: CanvasBackgroundState) => {
    current.current?.preview(background);
  }, []);
  const commitCanvasEdit = useCallback(async () => {
    const edit = current.current;
    current.current = null;
    if (edit) await edit.commit();
  }, []);
  const cancelCanvasEdit = useCallback(() => {
    current.current?.cancel();
    current.current = null;
  }, []);

  useMountEffect(() => () => {
    current.current?.cancel();
    current.current = null;
  });

  return useMemo(
    () => ({
      begin: beginCanvasEdit,
      preview: previewCanvasEdit,
      commit: commitCanvasEdit,
      cancel: cancelCanvasEdit,
    }),
    [beginCanvasEdit, previewCanvasEdit, commitCanvasEdit, cancelCanvasEdit],
  );
}
