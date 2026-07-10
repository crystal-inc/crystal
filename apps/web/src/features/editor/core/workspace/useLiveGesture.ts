import { useMemo } from 'react';
import { LiveGesture, type GestureTarget } from '@repo/renderer';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';
import { presenceProvider } from '@/features/editor/core/engine/presenceProvider';
import { getCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';

/**
 * React binding over the renderer's `LiveGesture` primitive (LocalScene overlay
 * backend) — the batch-on-release write path behind every property live-edit.
 *
 * A live edit (scrub-drag on a numeric label, a color-picker drag) `preview`s
 * every frame onto the engine's `LocalScene` overlay — the SAME instance BOTH
 * backends merge over the committed scene on read — so the committed SceneGraph
 * is NEVER touched while the gesture is in flight: no value change, no version
 * bump, no undo entry. On release the whole gesture lands as exactly ONE atomic
 * `commit(label)` (one undo entry); `cancel` releases the overlay and commits
 * nothing. The boundary is the RELEASE, not a timer, so a pause mid-gesture can
 * never split one gesture into two undo steps — the previews touch no graph
 * state at all, so there is nothing to coalesce.
 *
 * This replaces the interim ephemeral `useLiveScrub` (which previewed by writing
 * the graph untracked via `ephemeralLive` + a snapshot/revert on release). There
 * is no snapshot and no revert here — a preview that never mutates the committed
 * graph has nothing to undo.
 *
 * The gesture is built fresh on each `begin()` from the CURRENT app instances so
 * it always mirrors onto the live engine's overlay (the accessor re-points on a
 * mid-session backend fallback). `presence` is the app's module singleton;
 * `state` is the same `CanvasStateProvider` the renderer commits through
 * (`commit` → `doc.atomic`, `getGraph` → the active page graph); `localScene` is
 * the engine's overlay, published at engine bootstrap. When no engine is mounted
 * (`localScene` null) the gesture is inert — `begin`/`preview`/`commit`/`cancel`
 * safely no-op — which never happens while the property panel is on screen.
 *
 * `run` is a TRANSITIONAL bridge: a discrete typed edit (Enter / blur, or a
 * caller not yet migrated to `preview`/`commit`) → one `doc.atomic(label, fn)`.
 * There is no gesture bracket for a bare `run`. Kept so the property hooks keep
 * compiling until they move to `preview`/`commit`; `end` is the matching
 * transitional shim for those callers' `onScrubEnd` (a `commit` with whatever
 * has been previewed — nothing, for a `run`-only caller — so it is a no-op).
 */

export interface LiveGestureBinding {
  /** Arm a fresh gesture — resets accumulators, re-enables the overlay. */
  begin(): void;
  /** Preview one target on the overlay. Never touches the committed graph. */
  preview(target: GestureTarget): void;
  /** Land the whole gesture as ONE atomic undo entry (no-op if nothing previewed). */
  commit(label: string): Promise<void>;
  /** Abandon the gesture — release the overlay, commit nothing. */
  cancel(): void;
  /**
   * Transitional: a discrete typed edit → one `doc.atomic`. Matches the old
   * `useLiveScrub().run` signature so pre-migration callers switch with a
   * one-line import change. `ids` is unused (no snapshot/revert here).
   */
  run(label: string, mutate: () => void, ids: readonly string[]): void;
  /** Transitional shim for callers' `onScrubEnd` — commits whatever was previewed. */
  end(): void;
}

export function useLiveGesture(): LiveGestureBinding {
  const doc = useWorkspaceDoc();
  return useMemo<LiveGestureBinding>(() => {
    const state = createStateProvider();
    // The in-flight gesture, or null between gestures (and when no overlay is
    // available). Rebuilt on every `begin()` so it reads the live overlay.
    let gesture: LiveGesture | null = null;

    const commit = async (label: string): Promise<void> => {
      const active = gesture;
      gesture = null;
      if (active) await active.commit(label);
    };

    return {
      begin: () => {
        const localScene = getCurrentLocalScene();
        gesture = localScene
          ? new LiveGesture({ presence: presenceProvider, state, localScene, overlay: 'localScene' })
          : null;
        gesture?.begin();
      },
      preview: (target) => gesture?.preview(target),
      commit,
      cancel: () => {
        gesture?.cancel();
        gesture = null;
      },
      run: (label, mutate, _ids) => {
        void doc.atomic(label, mutate); // discrete edit — one undo entry
      },
      end: () => {
        void commit('Edit');
      },
    };
  }, [doc]);
}
