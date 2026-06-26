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
 *     speak the node's LOCAL frame under the parent its MIRROR draws it under. That
 *     parent is the EFFECTIVE parent: `DeltaSerializerV2` upserts each node under
 *     `getEffectiveParentId(id)`, so a drag's reparent preview mirrors the body UNDER
 *     THE FRAME. So the bridge converts world → that local frame by subtracting
 *     `bodyParentOffset` (the effective parent's world offset). The world target is
 *     parent-agnostic; we re-anchor it to whichever frame the serializer placed the
 *     body under, so it lands at the cursor whether or not it reparents.
 *   - `set_modifier(id, tx, ty)` is a LOCAL translation DELTA off the node's local
 *     position: `tx = override_world − bodyParentOffset − base` (base = the local
 *     box, same transform the serializer mirrored). Zero when the override has no x/y.
 *   - `set_modifier_box(id, x, y, w, h, rotation)` replaces the LOCAL box; the world
 *     override x/y convert to local as `override_world − bodyParentOffset` (omitted
 *     fields fall back to `base`).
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

/** A parent's accumulated world offset (`getParentWorldOffset`). */
export interface ParentOffset {
  x: number;
  y: number;
}

/**
 * Resolves a node id to the world offset of the parent render-core's MIRROR draws
 * it under — its EFFECTIVE parent. render-core's `DeltaSerializerV2` upserts each
 * node under `localScene.getEffectiveParentId(id)`, so a drag's reparent preview
 * mirrors the body UNDER THE FRAME, not its committed parent. Presence override x/y
 * are WORLD-space, so the bridge subtracts this offset to convert world → the local
 * frame `set_modifier` speaks. It MUST follow the effective parent (== committed
 * when no reparent preview is active); using the committed parent while the body is
 * mirrored under a frame lands it a frame-offset off-screen. Defaults to root (0,0).
 */
export type BodyParentOffsetResolver = (nodeId: string) => ParentOffset;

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
 * @param bodyParentOffset string node id → {@link ParentOffset}: the world offset of
 *                     the EFFECTIVE parent render-core's mirror draws it under (see
 *                     COORDINATE SEMANTICS). Subtracted from the world override to
 *                     re-anchor it into that local frame. Defaults to the root offset.
 */
export function createPresenceModifierBridge(
  sink: ModifierSink,
  idResolver: NodeIdResolver,
  baseLocalBox: BaseLocalBoxResolver,
  bodyParentOffset: BodyParentOffsetResolver = () => ROOT_OFFSET,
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
        if (applyOne(sink, presence.kind, internedId, nodeId, override, baseLocalBox, bodyParentOffset)) {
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
  bodyParentOffset: BodyParentOffsetResolver,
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
      // position. Convert: committed-local target = world − bodyParentOffset,
      // delta = that − base. No x/y in the override → no translation.
      const off = bodyParentOffset(nodeId);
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
      // committed-local (− bodyParentOffset); the base is already local.
      // Width/height MUST resolve to a number (a box with no dims is invalid).
      const off = bodyParentOffset(nodeId);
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
