import { LiveGesture, writeOverridesToGraph, type GestureTarget } from '@repo/renderer';
import { useCallback, useMemo, useRef } from 'react';
import { useMountEffect } from '@repo/shared/react';
import type { NodeComponents } from '@repo/engine/nodes';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';
import { presenceProvider } from '@/features/editor/core/engine/presenceProvider';
import { getCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { requireGraph } from '@/features/editor/core/stores/scene';

/**
 * React binding over the renderer's `LiveGesture` primitive — the
 * batch-on-release write path behind every property live-edit.
 *
 * A live edit (scrub-drag on a numeric label, a color-picker drag) `preview`s
 * every frame onto the engine's ephemeral overlays — the presence modifier for
 * transform / corner-radius (WORLD coords) and the `LocalScene` for every other
 * component — so the committed SceneGraph is NEVER touched while the gesture is
 * in flight: no value change, no version bump, no undo entry. On release the
 * whole gesture lands as exactly ONE atomic commit (one undo entry); `cancel`
 * releases the overlay and commits nothing. The boundary is the RELEASE, not a
 * timer, so a pause mid-gesture can never split one gesture into two undo steps
 * — the previews touch no graph state at all, so there is nothing to coalesce.
 *
 * ## One shared gesture across components
 *
 * The active gesture lives in MODULE state (mirroring `presenceProvider` /
 * `currentDoc` / `currentLocalScene`), not per-hook: the scrub lifecycle
 * (`begin` / `commit` / `cancel`) is wired on the INPUT component while the
 * value setter (`write`) lives in a DIFFERENT hook (`useTransform`,
 * `useEditSelection`, …). Both call `useLiveGesture()`; a per-hook `useMemo`
 * gesture would leave the setter's gesture inactive while the input's was armed,
 * so the setter would commit per-frame instead of previewing. A single shared
 * gesture makes `input.begin()` and `setter.write()` coordinate. Only one live
 * gesture exists at a time (one physical scrub), so shared module state is exact.
 *
 * ## `write` — the gesture-aware dispatch
 *
 * `write(label, targets)` is the single entry every migrated property hook calls:
 * - **During a gesture** (after `begin`, before `commit`) → `preview` every
 *   target and remember `label`. The overlay carries the change; the graph is
 *   untouched until release.
 * - **Outside a gesture** (a typed Enter/blur, or a caller with no scrub bracket)
 *   → one discrete `commit(label, writeOverridesToGraph(...))`. So a typed edit
 *   is exactly one undo entry — no preview, no timer coalescing.
 *
 * Both paths route the SAME `GestureTarget` patches through
 * `writeOverridesToGraph`, so preview and typed edits share one write model
 * (transform x/y WORLD→local, collections item-wise).
 *
 * `run` is the TRANSITIONAL imperative shim — a discrete typed edit expressed as
 * a graph-mutation callback → one `commit(label, fn)`. Kept for callers whose
 * writes aren't yet component patches (collection ops in `useFill` / `useStroke`
 * / `useEffects`, structural ops in `useAutoLayout`, `useImage`). Those stay
 * discrete (one atomic per call), preserving their live per-frame preview until
 * they migrate to the overlay path.
 */

/** Opaque ownership token for guarding cleanup from superseded inputs. */
export type LiveGestureOwner = symbol;

export interface LiveGestureBinding {
  /** Arm a fresh gesture — resets accumulators, re-enables the overlay, marks active. */
  begin(): LiveGestureOwner;
  /** Preview one target on the overlay. Never touches the committed graph. */
  preview(target: GestureTarget, owner?: LiveGestureOwner): void;
  /**
   * Gesture-aware write. During a gesture → previews every target (remembers
   * `label` for the release commit). Outside a gesture → one discrete atomic.
   */
  write(label: string, targets: readonly GestureTarget[], owner?: LiveGestureOwner): void;
  /** Land the whole gesture as ONE atomic undo entry (no-op if nothing previewed). */
  commit(label?: string, owner?: LiveGestureOwner): Promise<void>;
  /** Abandon the gesture — release the overlay, commit nothing. */
  cancel(owner?: LiveGestureOwner): void;
  /**
   * Transitional imperative shim: a discrete typed edit expressed as a
   * graph-mutation callback → one atomic (no preview, no snapshot/revert).
   */
  run(label: string, mutate: () => void): void;
  /** Matches an input's `onScrubEnd` — commits whatever was previewed under the last label. */
  end(owner?: LiveGestureOwner): void;
}

/** Component-scoped lifecycle wrapper around the shared gesture controller. */
export interface OwnedLiveGestureBinding {
  begin(): void;
  preview(target: GestureTarget): void;
  write(label: string, targets: readonly GestureTarget[]): void;
  commit(label?: string): Promise<void>;
  cancel(): void;
  run(label: string, mutate: () => void): void;
  end(): void;
}

// ── Module-level gesture controller (see the doc comment above) ──────────────
// One `CanvasStateProvider` for the whole app — stateless, resolves the active
// doc/graph at call time (mirrors the engine's own provider).
const state = createStateProvider();
let gesture: LiveGesture | null = null;
let active = false;
let lastLabel = 'Edit';
let activeOwner: LiveGestureOwner | null = null;

/** Build the WORLD-space override map `writeOverridesToGraph` consumes from the
 *  gesture's node targets (docState / variable targets are Phase-7 write-backs). */
function toOverrideMap(targets: readonly GestureTarget[]): Map<string, Partial<NodeComponents>> {
  const map = new Map<string, Partial<NodeComponents>>();
  for (const t of targets) {
    if (t.kind !== 'node') continue;
    const prev = map.get(t.id);
    map.set(t.id, prev ? { ...prev, ...t.patch } : t.patch);
  }
  return map;
}

function begin(): LiveGestureOwner {
  // Beginning a second physical interaction supersedes and releases the first.
  // Its old owner token remains stale, so later cleanup from the first input is
  // unable to cancel the new interaction.
  gesture?.cancel();
  const localScene = getCurrentLocalScene();
  // No overlay option → the primitive auto-routes each preview by patch content
  // (transform / cornerRadius → presence, else localScene).
  gesture = localScene
    ? new LiveGesture({
        presence: presenceProvider,
        state,
        localScene: localScene.forOwner(Symbol('property-live-edit')),
      })
    : null;
  gesture?.begin();
  active = true;
  activeOwner = Symbol('live-gesture-owner');
  return activeOwner;
}

function ownsActiveGesture(owner?: LiveGestureOwner): boolean {
  return owner === undefined || owner === activeOwner;
}

function preview(target: GestureTarget, owner?: LiveGestureOwner): void {
  if (!ownsActiveGesture(owner)) return;
  gesture?.preview(target);
}

function write(label: string, targets: readonly GestureTarget[], owner?: LiveGestureOwner): void {
  if (!ownsActiveGesture(owner)) return;
  if (active) {
    // The input may become interactive in the short window before the canvas
    // publishes its LocalScene. A begun scrub is still a gesture boundary: keep
    // it inert until release instead of misclassifying every pointermove as a
    // discrete typed edit (which would mutate the graph and spam undo entries).
    if (!gesture) return;
    lastLabel = label;
    for (const t of targets) gesture.preview(t);
    return;
  }
  // Discrete typed edit — one atomic, no preview.
  const overrides = toOverrideMap(targets);
  if (overrides.size === 0) return;
  void state.commit(label, () => writeOverridesToGraph(requireGraph(), overrides));
}

async function commit(label?: string, owner?: LiveGestureOwner): Promise<void> {
  if (!ownsActiveGesture(owner)) return;
  const g = gesture;
  gesture = null;
  active = false;
  activeOwner = null;
  if (g) await g.commit(label ?? lastLabel);
}

function cancel(owner?: LiveGestureOwner): void {
  if (!ownsActiveGesture(owner)) return;
  gesture?.cancel();
  gesture = null;
  active = false;
  activeOwner = null;
}

function run(label: string, mutate: () => void): void {
  void state.commit(label, mutate); // discrete edit — one undo entry
}

function end(owner?: LiveGestureOwner): void {
  // Input callbacks are synchronous, but an atomic can reject. LiveGesture's
  // finally has already released its overlays; consume the rejection here so a
  // failed release never becomes an unhandled promise rejection.
  void commit(undefined, owner).catch((error: unknown) => {
    console.error('[useLiveGesture] commit failed', error);
  });
}

// Stable binding — the controller is module state, so the object never changes
// identity (safe as a `useCallback`/`useMemo` dependency).
const binding: LiveGestureBinding = {
  begin,
  preview,
  write,
  commit,
  cancel,
  run,
  end,
};

export function useLiveGesture(): LiveGestureBinding {
  return binding;
}

/**
 * Owner-scoped gesture lifecycle for UI components. The shared controller is
 * intentional because inputs and property hooks cooperate on one gesture, but
 * lifecycle callbacks belong to the input that began it. This wrapper retains
 * the opaque owner token, ignores stale callbacks, and safely cancels only its
 * own gesture on unmount.
 */
export function useOwnedLiveGesture(): OwnedLiveGestureBinding {
  const owner = useRef<LiveGestureOwner | null>(null);

  const beginOwned = useCallback(() => {
    owner.current = binding.begin();
  }, []);
  const previewOwned = useCallback((target: GestureTarget) => {
    if (owner.current) binding.preview(target, owner.current);
  }, []);
  const writeOwned = useCallback((label: string, targets: readonly GestureTarget[]) => {
    binding.write(label, targets, owner.current ?? undefined);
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
  const runOwned = useCallback((label: string, mutate: () => void) => binding.run(label, mutate), []);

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
      run: runOwned,
      end: endOwned,
    }),
    [beginOwned, previewOwned, writeOwned, commitOwned, cancelOwned, runOwned, endOwned],
  );
}
