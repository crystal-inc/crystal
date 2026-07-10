import {
  LiveGesture,
  writeOverridesToGraph,
  type GestureTarget,
} from '@repo/renderer';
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

export interface LiveGestureBinding {
  /** Arm a fresh gesture — resets accumulators, re-enables the overlay, marks active. */
  begin(): void;
  /** Preview one target on the overlay. Never touches the committed graph. */
  preview(target: GestureTarget): void;
  /**
   * Gesture-aware write. During a gesture → previews every target (remembers
   * `label` for the release commit). Outside a gesture → one discrete atomic.
   */
  write(label: string, targets: readonly GestureTarget[]): void;
  /** Land the whole gesture as ONE atomic undo entry (no-op if nothing previewed). */
  commit(label?: string): Promise<void>;
  /** Abandon the gesture — release the overlay, commit nothing. */
  cancel(): void;
  /**
   * Transitional imperative shim: a discrete typed edit expressed as a
   * graph-mutation callback → one atomic (no preview, no snapshot/revert).
   */
  run(label: string, mutate: () => void): void;
  /** Matches an input's `onScrubEnd` — commits whatever was previewed under the last label. */
  end(): void;
}

// ── Module-level gesture controller (see the doc comment above) ──────────────
// One `CanvasStateProvider` for the whole app — stateless, resolves the active
// doc/graph at call time (mirrors the engine's own provider).
const state = createStateProvider();
let gesture: LiveGesture | null = null;
let active = false;
let lastLabel = 'Edit';

/** Build the WORLD-space override map `writeOverridesToGraph` consumes from the
 *  gesture's node targets (docState / variable targets are Phase-7 write-backs). */
function toOverrideMap(
  targets: readonly GestureTarget[],
): Map<string, Partial<NodeComponents>> {
  const map = new Map<string, Partial<NodeComponents>>();
  for (const t of targets) {
    if (t.kind !== 'node') continue;
    const prev = map.get(t.id);
    map.set(t.id, prev ? { ...prev, ...t.patch } : t.patch);
  }
  return map;
}

function begin(): void {
  const localScene = getCurrentLocalScene();
  // No overlay option → the primitive auto-routes each preview by patch content
  // (transform / cornerRadius → presence, else localScene).
  gesture = localScene
    ? new LiveGesture({ presence: presenceProvider, state, localScene })
    : null;
  gesture?.begin();
  active = true;
}

function preview(target: GestureTarget): void {
  gesture?.preview(target);
}

function write(label: string, targets: readonly GestureTarget[]): void {
  if (active && gesture) {
    lastLabel = label;
    for (const t of targets) gesture.preview(t);
    return;
  }
  // Discrete typed edit — one atomic, no preview.
  const overrides = toOverrideMap(targets);
  if (overrides.size === 0) return;
  void state.commit(label, () => writeOverridesToGraph(requireGraph(), overrides));
}

async function commit(label?: string): Promise<void> {
  const g = gesture;
  gesture = null;
  active = false;
  if (g) await g.commit(label ?? lastLabel);
}

function cancel(): void {
  gesture?.cancel();
  gesture = null;
  active = false;
}

function run(label: string, mutate: () => void): void {
  void state.commit(label, mutate); // discrete edit — one undo entry
}

function end(): void {
  void commit();
}

// Stable binding — the controller is module state, so the object never changes
// identity (safe as a `useCallback`/`useMemo` dependency).
const binding: LiveGestureBinding = { begin, preview, write, commit, cancel, run, end };

export function useLiveGesture(): LiveGestureBinding {
  return binding;
}
