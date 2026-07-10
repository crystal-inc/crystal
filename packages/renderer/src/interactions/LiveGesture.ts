import { generateId } from '@repo/shared';
import type { LocalScene } from '@repo/engine/scene';
import type { GestureKind, NodeComponentOverride, PresenceProvider } from '../core/PresenceProvider';
import type { CanvasStateProvider } from '../types';
import { writeOverridesToGraph } from './writeOverrides';

/**
 * The single thing a `LiveGesture` previews this frame. Three orthogonal target
 * kinds, one accumulator each:
 *
 * - `node` — a per-node component override, layered over the committed node via
 *   ephemeral presence during the gesture, written to the graph on commit.
 * - `docState` — a doc-level scalar (canvas background, …) previewed on a keyed
 *   presence slot under `gesture/<key>`.
 * - `variable` — a variable value previewed on a keyed slot under
 *   `gesture/variable/<path>`.
 */
export type GestureTarget =
  | { kind: 'node'; id: string; patch: NodeComponentOverride }
  | { kind: 'docState'; key: string; value: unknown }
  | { kind: 'variable'; path: string; value: unknown };

/**
 * Which ephemeral overlay a gesture mirrors its node previews to.
 *
 * - `presence` — the presence modifier overlay. render-core's
 *   `PresenceModifierBridge` renders it, but ONLY for transform + corner-radius.
 *   Cheap per-frame FFI, so canvas transform gestures (large multi-node drags)
 *   use it.
 * - `localScene` — the generic component-override overlay. Rendered natively by
 *   BOTH backends (PixiJS `getEffectiveNode`; render-core `mergeLocalScene`),
 *   handles ANY component. The DEFAULT — everything that isn't a transform
 *   gesture (opacity, fills, effects, path, …) previews here.
 *
 * BOTH are invariant-preserving (neither touches the committed graph), so
 * `commit`/`cancel` are identical across the two — only the render channel a
 * node preview lands on differs. The backend-agnostic override accumulator is
 * the single source of truth for `commit`'s `writeOverridesToGraph`.
 */
export type OverlayBackend = 'presence' | 'localScene';

/**
 * Framework-agnostic begin / preview / commit / cancel lifecycle shared by every
 * gesture (drag, resize, corner-radius, background-scrub, variable-scrub, …).
 *
 * The invariant that justifies the whole design: a gesture NEVER writes the
 * committed document while it is in flight. Previews land on ephemeral overlays
 * ONLY — node overrides on the local `GesturePresence`, doc-level / variable
 * previews on keyed presence slots. On release the gesture lands as exactly ONE
 * atomic `state.commit(...)` (one undo entry); a gesture with no preview (a bare
 * click) produces no commit and no undo entry.
 *
 * Parameterised by injected providers so the renderer never depends on the doc
 * layer (`@repo/workspace`): `PresenceProvider` for the overlays, and the
 * `commit` + `getGraph` slice of `CanvasStateProvider` for the final write.
 */
export class LiveGesture {
  private readonly presence: PresenceProvider;
  private readonly state: CanvasStateProvider;
  private readonly localScene: LocalScene;
  /**
   * Which overlay node previews mirror to (see {@link OverlayBackend}). The
   * override ACCUMULATOR is the same either way — only the render channel a
   * preview lands on differs. Defaults to `'localScene'` (generic, any
   * component); canvas transform gestures pass `'presence'`.
   */
  private readonly overlay: OverlayBackend;
  /** Stable across the whole gesture so presence frames are one continuous op. */
  private readonly gestureId: string;
  /**
   * The `GestureKind` every node preview stamps on the presence frame. Fixed for
   * the gesture's life (a gesture is one kind) and load-bearing: the render-core
   * backend's `PresenceModifierBridge` dispatches per kind (`corner-radius` →
   * `set_modifier_corner`, `drag` → translation, `resize`/`rotate`/`scale` → box).
   * Only consulted on the `'presence'` backend.
   * Defaults to `'drag'` so the transform-move callers stay unchanged.
   */
  private readonly kind: GestureKind;

  /** Per-node overrides accumulated this gesture; replace-per-id. */
  private overrides = new Map<string, NodeComponentOverride>();
  /** Keyed presence slots written this gesture, so commit/cancel can clear them. */
  private keyedSlots = new Set<string>();

  constructor(deps: {
    presence: PresenceProvider;
    state: CanvasStateProvider;
    localScene: LocalScene;
    overlay?: OverlayBackend;
    gestureId?: string;
    kind?: GestureKind;
  }) {
    this.presence = deps.presence;
    this.state = deps.state;
    this.localScene = deps.localScene;
    this.overlay = deps.overlay ?? 'localScene';
    this.gestureId = deps.gestureId ?? generateId();
    this.kind = deps.kind ?? 'drag';
  }

  /** Reset accumulators and arm the gesture. */
  begin(): void {
    this.overrides = new Map();
    this.keyedSlots = new Set();
    // A live user gesture must render even if a producer (e.g. an AI preview)
    // soft-dismissed the overlay. Re-enable; commit/cancel release only THIS
    // gesture's overrides, leaving any concurrent overlay state untouched.
    if (this.overlay === 'localScene') this.localScene.setEnabled(true);
  }

  /** Preview one target on the ephemeral overlays — never touches the graph. */
  preview(target: GestureTarget): void {
    switch (target.kind) {
      case 'node': {
        this.overrides.set(target.id, target.patch);
        if (this.overlay === 'presence') {
          this.presence.setLocalPresence({
            gestureId: this.gestureId,
            kind: this.kind,
            nodeIds: [...this.overrides.keys()],
            overrides: this.overrides,
          });
        } else {
          // LocalScene.override merges the patch over the committed node on READ
          // (getEffectiveNode) — the committed SceneGraph is never mutated.
          this.localScene.override(target.id, target.patch);
        }
        return;
      }
      case 'docState': {
        this.setKeyed(`gesture/${target.key}`, target.value);
        return;
      }
      case 'variable': {
        this.setKeyed(`gesture/variable/${target.path}`, target.value);
        return;
      }
    }
  }

  /**
   * Land the gesture as ONE atomic write. If nothing was previewed (bare click),
   * clears and returns WITHOUT a commit — no undo entry for a no-op gesture.
   */
  async commit(label: string): Promise<void> {
    if (this.overrides.size === 0 && this.keyedSlots.size === 0) {
      this.clear();
      return;
    }
    const overrides = this.overrides;
    await this.state.commit(label, () => {
      writeOverridesToGraph(this.state.getGraph(), overrides);
      // Phase 7: docState / variable write-backs go here (canvas background,
      // variable values). Left unimplemented — the keyed presence slots carry
      // the preview; the persistent write-back is a later phase.
    });
    this.clear();
  }

  /** Abandon the gesture — clear overlays, never commit. */
  cancel(): void {
    this.clear();
  }

  /**
   * Preview a structural mutation (creating / reparenting nodes) on a LocalScene
   * overlay rather than the flat override map. Used by creation gestures later.
   */
  previewStructural(_op: unknown): LocalScene {
    // Phase 4: build the structural preview path (creation drag → LocalScene
    // ghosts via applyOpToLocalScene). Not needed by the transform gestures
    // that land first.
    throw new Error('LiveGesture.previewStructural is not implemented yet (Phase 4)');
  }

  private setKeyed(key: string, value: unknown): void {
    this.keyedSlots.add(key);
    this.presence.setLocalKey(key, value);
  }

  /** Tear down all overlay state and reset accumulators. */
  private clear(): void {
    if (this.overlay === 'presence') {
      this.presence.setLocalPresence(null);
    } else {
      // Release ONLY this gesture's overrides — never a global LocalScene
      // clear() (that would nuke a concurrent overlay, e.g. an AI preview). The
      // accumulator holds exactly the ids we mirrored via `override`, so this is
      // precise. `releaseOverride` is a no-op for ids never overridden.
      for (const id of this.overrides.keys()) this.localScene.releaseOverride(id);
    }
    for (const key of this.keyedSlots) this.presence.setLocalKey(key, null);
    this.overrides = new Map();
    this.keyedSlots = new Set();
  }
}
