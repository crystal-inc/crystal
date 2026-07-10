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
  /** Stable across the whole gesture so presence frames are one continuous op. */
  private readonly gestureId: string;
  /**
   * The `GestureKind` every node preview stamps on the presence frame. Fixed for
   * the gesture's life (a gesture is one kind) and load-bearing: the render-core
   * backend's `PresenceModifierBridge` dispatches per kind (`corner-radius` →
   * `set_modifier_corner`, `drag` → translation, `resize`/`rotate`/`scale` → box).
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
    gestureId?: string;
    kind?: GestureKind;
  }) {
    this.presence = deps.presence;
    this.state = deps.state;
    this.gestureId = deps.gestureId ?? generateId();
    this.kind = deps.kind ?? 'drag';
  }

  /** Reset accumulators and arm the gesture. */
  begin(): void {
    this.overrides = new Map();
    this.keyedSlots = new Set();
  }

  /** Preview one target on the ephemeral overlays — never touches the graph. */
  preview(target: GestureTarget): void {
    switch (target.kind) {
      case 'node': {
        this.overrides.set(target.id, target.patch);
        this.presence.setLocalPresence({
          gestureId: this.gestureId,
          kind: this.kind,
          nodeIds: [...this.overrides.keys()],
          overrides: this.overrides,
        });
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
    this.presence.setLocalPresence(null);
    for (const key of this.keyedSlots) this.presence.setLocalKey(key, null);
    this.overrides = new Map();
    this.keyedSlots = new Set();
  }
}
