import { generateId } from '@repo/shared';
import type { LocalScene, SceneGraphLike } from '@repo/engine/scene';
import {
  GESTURE_KEYED_PREFIX,
  type GestureKind,
  type NodeComponentOverride,
  type PresenceProvider,
} from '../core/PresenceProvider';
import type { CanvasStateProvider } from '../types';
import { writeDocStateOverrides, writeOverridesToGraph } from './writeOverrides';

/** Ownership for gesture-prefixed keyed slots, scoped to each provider. */
const keyedOwners = new WeakMap<PresenceProvider, Map<string, string>>();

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
 *   handles ANY component. Everything that isn't a transform / corner-radius
 *   preview (opacity, fills, effects, path, …) previews here.
 *
 * BOTH are invariant-preserving (neither touches the committed graph), so
 * `commit`/`cancel` are identical across the two — only the render channel a
 * node preview lands on differs. The backend-agnostic override accumulator is
 * the single source of truth for `commit`'s `writeOverridesToGraph`.
 *
 * When the constructor `overlay` option is omitted the gesture AUTO-ROUTES each
 * node preview by patch content (see {@link LiveGesture.backendFor}): a patch
 * carrying `transform` lands on `presence` (its x/y are WORLD-space, and the
 * presence render path is the one that converts world→local correctly —
 * `LocalScene.override` would merge them as LOCAL and mis-place the node); EVERY
 * other patch — `cornerRadius` included — lands on `localScene`. A `cornerRadius`
 * override renders live on `localScene` in BOTH backends (it carries no
 * world-space coordinate, so the LOCAL merge is exactly right), and it needs no
 * gesture `kind` — the canvas corner-radius gesture forces `'presence'` only
 * because render-core's `PresenceModifierBridge` wants `set_modifier_corner`,
 * whereas a property-panel corner-radius scrub has no `kind` and so must ride
 * `localScene`. Passing an explicit `overlay` FORCES that backend regardless of
 * patch (canvas gestures pass `'presence'`).
 */
export type OverlayBackend = 'presence' | 'localScene';

/** Component keys whose override MUST ride the presence backend when
 *  auto-routing — their previews carry WORLD-space coordinates the presence
 *  render path resolves, which `LocalScene.override` (a LOCAL merge) can't.
 *  ONLY `transform`: everything else (incl. `cornerRadius`) is LOCAL and
 *  renders correctly through `LocalScene.override`. */
const PRESENCE_ROUTED_KEYS = ['transform'] as const;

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
   * Forces which overlay node previews mirror to (see {@link OverlayBackend}).
   * `undefined` = auto-route each preview by patch content (transform /
   * cornerRadius → presence, else localScene). Canvas gestures pass `'presence'`
   * to force it. The override ACCUMULATOR is the same either way — only the
   * render channel a preview lands on differs.
   */
  private readonly overlay: OverlayBackend | undefined;
  /** True once any preview this gesture landed on the presence backend, so
   *  `clear` only nulls the presence slot when the gesture actually used it. */
  private usedPresence = false;
  /** True once any preview landed on the localScene backend, so `clear` only
   *  touches `localScene` when the gesture used it — a forced-presence gesture
   *  (canvas corner-radius / drag) may be constructed with no localScene at all. */
  private usedLocalScene = false;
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
  /**
   * Keyed presence slots written this gesture (slot → last previewed value).
   * `commit` writes the doc-level ones back (via `writeDocStateOverrides`);
   * commit/cancel then null every slot to clear the overlay. Holding the VALUE
   * (not just the key) is what lets the single commit atomic apply the final
   * docState without re-reading presence.
   */
  private keyedSlots = new Map<string, unknown>();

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
    this.overlay = deps.overlay;
    this.gestureId = deps.gestureId ?? generateId();
    this.kind = deps.kind ?? 'drag';
  }

  /**
   * Reset accumulators and arm the gesture. Pass `nodeIds` to SEED an empty
   * presence frame up-front (presence backend only) — see below.
   */
  begin(nodeIds?: readonly string[]): void {
    this.overrides = new Map();
    this.keyedSlots = new Map();
    this.usedPresence = false;
    this.usedLocalScene = false;
    // A live user gesture must render even if a producer (e.g. an AI preview)
    // soft-dismissed the overlay. Re-enable whenever a preview COULD land on
    // the localScene backend (forced-localScene OR auto-route); commit/cancel
    // release only THIS gesture's overrides, leaving any concurrent overlay
    // state untouched. A forced-presence gesture never touches localScene.
    if (this.overlay !== 'presence') this.localScene.setEnabled(true);
    // A presence-backed gesture may ANNOUNCE itself before the first preview:
    // when the caller passes the gesture's node set, seed an empty presence
    // frame (kind + nodeIds, no overrides) so an observer that reads presence on
    // handle-grab (a canvas transform gesture) sees the gesture in-flight even
    // before a pointermove. The seed sets `usedPresence`, so `clear()` nulls it
    // on commit/cancel even for a bare click that never previews. Callers that
    // don't pass nodeIds (corner-radius, path-edit) keep their no-seed behavior.
    if (nodeIds !== undefined && this.overlay === 'presence') {
      this.usedPresence = true;
      this.presence.setLocalPresence({
        gestureId: this.gestureId,
        kind: this.kind,
        nodeIds,
        overrides: new Map(),
      });
    }
  }

  /**
   * The backend a node preview with `patch` lands on. An explicit constructor
   * `overlay` forces it; otherwise auto-route by patch content — a `transform`
   * patch must ride `presence` (WORLD coords), everything else (incl.
   * `cornerRadius`) rides `localScene`.
   */
  private backendFor(patch: NodeComponentOverride): OverlayBackend {
    if (this.overlay) return this.overlay;
    return PRESENCE_ROUTED_KEYS.some((k) => patch[k] !== undefined)
      ? 'presence'
      : 'localScene';
  }

  /** Preview one target on the ephemeral overlays — never touches the graph. */
  preview(target: GestureTarget): void {
    switch (target.kind) {
      case 'node': {
        // Merge per COMPONENT KEY (last write wins per key) so a gesture can
        // accumulate previews from different producers onto the same id — e.g.
        // a transform scrub (presence) plus a valueSources detach (localScene).
        // The accumulator is the single source of truth `commit` writes back.
        const prev = this.overrides.get(target.id);
        this.overrides.set(target.id, prev ? { ...prev, ...target.patch } : target.patch);
        if (this.backendFor(target.patch) === 'presence') {
          this.usedPresence = true;
          // Snapshot the accumulator — a later localScene-routed preview mutates
          // `this.overrides` in place, and passing it by reference would leak
          // those (non-presence) components into this frame's presence slot.
          this.presence.setLocalPresence({
            gestureId: this.gestureId,
            kind: this.kind,
            nodeIds: [...this.overrides.keys()],
            overrides: new Map(this.overrides),
          });
        } else {
          this.usedLocalScene = true;
          // LocalScene.override merges the patch over the committed node on READ
          // (getEffectiveNode) — the committed SceneGraph is never mutated.
          this.localScene.override(target.id, target.patch, this.gestureId);
        }
        return;
      }
      case 'docState': {
        this.setKeyed(`${GESTURE_KEYED_PREFIX}${target.key}`, target.value);
        return;
      }
      case 'variable': {
        this.setKeyed(`${GESTURE_KEYED_PREFIX}variable/${target.path}`, target.value);
        return;
      }
    }
  }

  /**
   * Land the gesture as ONE atomic write. If nothing was previewed (bare click),
   * clears and returns WITHOUT a commit — no undo entry for a no-op gesture, even
   * when a `finalize` is supplied.
   *
   * `finalize` REPLACES the default `writeOverridesToGraph`: the caller supplies
   * the EXACT commit body, run inside the single atomic. Reach for it when the
   * committed set ≠ the previewed set — e.g. a transform gesture that previews
   * constraint-frame children live but must NOT write them (a stateful system
   * reflows them post-commit off the parent's new box, so writing them here
   * would double-apply), and that adds sizing-mode side effects a plain override
   * write can't express. Absent → the default: write every accumulated override
   * verbatim (world→local for transforms).
   */
  async commit(label: string, finalize?: (graph: SceneGraphLike) => void): Promise<void> {
    if (this.overrides.size === 0 && this.keyedSlots.size === 0) {
      this.clear();
      return;
    }
    const overrides = this.overrides;
    const keyed = this.keyedSlots;
    try {
      await this.state.commit(label, () => {
        const graph = this.state.getGraph();
        if (finalize) finalize(graph);
        else writeOverridesToGraph(graph, overrides);
        // docState write-back — inside the SAME atomic as the node overrides, so a
        // docState drag (canvas background) is ONE undo entry. Orthogonal to node
        // targets, so it runs even under a `finalize`. Variable-value slots remain
        // a deferred phase (ignored by writeDocStateOverrides).
        writeDocStateOverrides(this.state, keyed);
      });
    } finally {
      // Atomic failures must never strand an overlay. `clear` is ownership-aware:
      // if another gesture replaced this one while the atomic was queued, the old
      // completion leaves the newer presence frame intact.
      this.clear();
    }
  }

  /** Abandon the gesture — clear overlays, never commit. */
  cancel(): void {
    this.clear();
  }

  private setKeyed(key: string, value: unknown): void {
    this.keyedSlots.set(key, value);
    const owners = keyedOwners.get(this.presence) ?? new Map<string, string>();
    owners.set(key, this.gestureId);
    keyedOwners.set(this.presence, owners);
    this.presence.setLocalKey(key, value);
  }

  /** Tear down all overlay state and reset accumulators. */
  private clear(): void {
    // Auto-routing means one gesture can have touched BOTH channels, so clear
    // both — each precisely and no-op safe:
    //  • setLocalPresence(null) clears only THIS client's single local slot,
    //    and only when a preview actually landed on presence (usedPresence).
    //  • releaseOverride is compare-and-release by gesture id, so an older
    //    async completion cannot clear a newer same-node LocalScene preview.
    //  • keyed slots use the same ownership check for a newer same-key preview.
    if (
      this.usedPresence &&
      this.presence.getLocalPresence()?.gestureId === this.gestureId
    ) {
      this.presence.setLocalPresence(null);
    }
    if (this.usedLocalScene) {
      for (const id of this.overrides.keys()) {
        this.localScene.releaseOverride(id, this.gestureId);
      }
    }
    const owners = keyedOwners.get(this.presence);
    for (const key of this.keyedSlots.keys()) {
      if (owners?.get(key) !== this.gestureId) continue;
      this.presence.setLocalKey(key, null);
      owners.delete(key);
    }
    if (owners?.size === 0) keyedOwners.delete(this.presence);
    this.overrides = new Map();
    this.keyedSlots = new Map();
    this.usedPresence = false;
    this.usedLocalScene = false;
  }
}
