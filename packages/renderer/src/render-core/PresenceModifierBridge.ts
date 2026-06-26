/**
 * Bridges the gesture PRESENCE overlay (the live-preview channel the transform
 * gestures already write) to render-core's modifier API (spec §7e.1).
 *
 * The transform/corner-radius gestures express a live preview as a per-frame
 * `GesturePresence` — `{ kind, nodeIds, overrides: Map<id, NodeTransformOverride> }`
 * — NOT as a scene-graph write (the graph commits once on pointerup). The live
 * PixiJS renderer reads that overlay and merges it (`effectiveTransform.ts`).
 * render-core, being read-only over the scene, needs the SAME preview through
 * its modifier overlay (`set_modifier` / `set_modifier_box` / `set_modifier_corner`).
 * This bridge is the one translator: presence snapshot → modifier calls. The
 * gestures stay render-core-agnostic — they only ever write presence.
 *
 * COORDINATE SEMANTICS:
 *   - Presence override x/y are WORLD-space (see `NodeTransformOverride`); width/
 *     height are local sizes; rotation is degrees. render-core's modifiers, though,
 *     speak the node's COMMITTED-LOCAL frame — the core only translates/replaces the
 *     node where the committed scene placed it; it NEVER reparents mid-gesture (a
 *     drag's preview-reparent lives in PixiJS's container or render-core's translate-
 *     only preview, not in the committed mirror). So the bridge converts world →
 *     committed-local by subtracting `committedParentOffset` (the node's committed
 *     parent's world offset). This is what makes the body land at the cursor even
 *     when the drag previews into / out of a frame — the world target is parent-
 *     agnostic, and we re-anchor it to the committed frame the core actually draws in.
 *   - `set_modifier(id, tx, ty)` is a LOCAL translation DELTA off the committed local
 *     position: `tx = override_world − committedParentOffset − base` (base = committed
 *     local x/y). Zero when the override carries no x/y.
 *   - `set_modifier_box(id, x, y, w, h, rotation)` replaces the LOCAL box; the world
 *     override x/y convert to committed-local as `override_world − committedParentOffset`
 *     (omitted fields fall back to the committed `base`).
 *
 * PER-FRAME DISCIPLINE: modifiers are cheap and re-applied each gesture frame, so
 * `apply()` clears ALL overlays (`cleanModifiers`) then re-applies the current
 * overrides. That makes the shrinking-id-set case correct for free — an id dropped
 * between frames is cleared by the clean and simply not re-applied.
 */
import type { GesturePresence, NodeTransformOverride } from '../core/PresenceProvider';
import type { NodeIdResolver } from './ReadbackChannel';

/**
 * The committed LOCAL box of a node, used to (a) compute a drag translation delta
 * and (b) fill box fields a partial gesture override omits. Returns `undefined`
 * when the node isn't known (the bridge then skips that id).
 */
export interface BaseLocalBox {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
}

/** Resolves a string node id to its committed local box. */
export type BaseLocalBoxResolver = (nodeId: string) => BaseLocalBox | undefined;

/** A node's COMMITTED parent's accumulated world offset (`getParentWorldOffset`). */
export interface ParentOffset {
  x: number;
  y: number;
}

/**
 * Resolves a node id to its {@link ParentOffset} — the world offset of the node's
 * COMMITTED parent. Presence override x/y are WORLD-space, but render-core's
 * modifiers want the node's COMMITTED-LOCAL frame (the core only translates the
 * node where the committed scene already placed it — it never reparents during a
 * gesture), so the bridge subtracts this offset to convert world → committed-local.
 * Defaults to the root offset (0, 0).
 */
export type CommittedParentOffsetResolver = (nodeId: string) => ParentOffset;

const ROOT_OFFSET: ParentOffset = { x: 0, y: 0 };

/**
 * The render-core modifier surface the bridge drives. The live wiring passes the
 * `LoadedRenderCore` (which structurally satisfies this); tests pass a recording
 * fake. Args mirror the wasm exports: interned numeric id + the modifier payload.
 */
export interface ModifierSink {
  setModifier(internedId: number, tx: number, ty: number): void;
  setModifierBox(
    internedId: number,
    x: number,
    y: number,
    w: number,
    h: number,
    rotation: number,
  ): void;
  setModifierCorner(
    internedId: number,
    r0: number,
    r1: number,
    r2: number,
    r3: number,
  ): void;
  cleanModifiers(): void;
}

export interface PresenceModifierBridge {
  /**
   * Translate one presence snapshot into modifier calls. Call per frame with
   * `presence.getLocalPresence()`. `null` ends the gesture (clears all overlays).
   */
  apply(presence: GesturePresence | null): void;
}

/** Expand a corner-radius override (scalar or 4-tuple) to `[tl, tr, br, bl]`. */
function cornerTuple(
  r: number | [number, number, number, number],
): [number, number, number, number] {
  return typeof r === 'number' ? [r, r, r, r] : r;
}

/**
 * Build the presence→modifier bridge.
 *
 * @param sink         render-core modifier surface (live: `LoadedRenderCore`).
 * @param idResolver   string node id → interned numeric id (reuse the delta
 *                     serializer's `internedId`, the SAME table the delta path +
 *                     read-back channel use — do NOT invent a second interning).
 * @param baseLocalBox string node id → committed local box (drag delta + missing
 *                     box-field fallback).
 * @param committedParentOffset string node id → {@link ParentOffset}: its COMMITTED
 *                     parent's world offset. Subtracted from the world override to
 *                     re-anchor it into the committed-local frame render-core draws
 *                     in (see COORDINATE SEMANTICS). Defaults to the root offset.
 */
export function createPresenceModifierBridge(
  sink: ModifierSink,
  idResolver: NodeIdResolver,
  baseLocalBox: BaseLocalBoxResolver,
  committedParentOffset: CommittedParentOffsetResolver = () => ROOT_OFFSET,
): PresenceModifierBridge {
  // Track whether any overlay is currently applied so repeated idle frames don't
  // spam `cleanModifiers`. Starts `true` so the FIRST apply (whatever its kind)
  // begins from a known-clean slate.
  let hasActive = true;

  return {
    apply(presence: GesturePresence | null): void {
      // Idle → idle: nothing to do (avoid re-cleaning every frame at rest).
      if (!presence && !hasActive) return;

      // Per-frame clear-then-reapply: cheap, and makes a shrinking id set correct.
      sink.cleanModifiers();

      if (!presence || presence.overrides.size === 0) {
        hasActive = false;
        return;
      }

      let applied = false;
      for (const [nodeId, override] of presence.overrides) {
        const internedId = idResolver(nodeId);
        if (internedId === undefined) continue;
        if (applyOne(sink, presence.kind, internedId, nodeId, override, baseLocalBox, committedParentOffset)) {
          applied = true;
        }
      }
      hasActive = applied;
    },
  };
}

/**
 * Dispatch a single node's override to the right modifier call by gesture kind.
 * Returns whether a modifier was actually emitted (false when the override/base
 * didn't supply enough to form a valid call).
 */
function applyOne(
  sink: ModifierSink,
  kind: GesturePresence['kind'],
  internedId: number,
  nodeId: string,
  override: NodeTransformOverride,
  baseLocalBox: BaseLocalBoxResolver,
  committedParentOffset: CommittedParentOffsetResolver,
): boolean {
  switch (kind) {
    case 'corner-radius': {
      if (override.cornerRadius === undefined) return false;
      const [r0, r1, r2, r3] = cornerTuple(override.cornerRadius);
      sink.setModifierCorner(internedId, r0, r1, r2, r3);
      return true;
    }

    case 'drag': {
      const base = baseLocalBox(nodeId);
      if (!base) return false;
      // Override x/y are WORLD; the modifier wants a LOCAL delta off the committed
      // position. Convert: committed-local target = world − committedParentOffset,
      // delta = that − base. No x/y in the override → no translation.
      const off = committedParentOffset(nodeId);
      const tx = override.x === undefined ? 0 : override.x - off.x - base.x;
      const ty = override.y === undefined ? 0 : override.y - off.y - base.y;
      sink.setModifier(internedId, tx, ty);
      return true;
    }

    case 'resize':
    case 'rotate':
    case 'scale': {
      const base = baseLocalBox(nodeId);
      // set_modifier_box REPLACES the whole LOCAL box, so any field the override
      // omits falls back to the committed base. Override x/y are WORLD → convert to
      // committed-local (− committedParentOffset); the base is already local.
      // Width/height MUST resolve to a number (a box with no dims is invalid).
      const off = committedParentOffset(nodeId);
      const x = override.x === undefined ? base?.x : override.x - off.x;
      const y = override.y === undefined ? base?.y : override.y - off.y;
      const w = override.width ?? base?.width;
      const h = override.height ?? base?.height;
      const rotation = override.rotation ?? base?.rotation;
      if (
        x === undefined ||
        y === undefined ||
        w === undefined ||
        h === undefined ||
        rotation === undefined
      ) {
        return false;
      }
      sink.setModifierBox(internedId, x, y, w, h, rotation);
      return true;
    }

    default:
      return false;
  }
}
