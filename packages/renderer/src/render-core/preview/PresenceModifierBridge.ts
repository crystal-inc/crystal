/**
 * Bridges the gesture PRESENCE overlay (the live-preview channel the transform
 * gestures already write) to render-core's modifier API (spec §7e.1).
 *
 * The transform/corner-radius gestures express a live preview as a per-frame
 * `GesturePresence` — `{ kind, nodeIds, overrides: Map<id, NodeComponentOverride> }`
 * — NOT as a scene-graph write (the graph commits once on pointerup). render-core,
 * being read-only over the scene, receives the preview through
 * its modifier overlay (`set_modifier` / `set_modifier_box` / `set_modifier_corner`).
 * This bridge is the one translator: presence snapshot → modifier calls. The
 * gestures stay render-core-agnostic — they only ever write presence.
 *
 * COORDINATE SEMANTICS:
 *   - Presence override x/y are WORLD-space (see `NodeComponentOverride`); width/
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
 *   - `set_modifier_box(id, x, y, w, h, rotation, skew, flipHorizontal)` replaces the
 *     LOCAL box WHOLE — shear and mirror bit included, because a multi-selection
 *     resize shears members that sit at an angle to the selection box and mirrors
 *     them past the anchor. The world override x/y convert to local as
 *     `override_world − bodyParentOffset` (omitted fields fall back to `base`).
 *
 * PER-FRAME DISCIPLINE (P0 #20, render-core audit
 * `docs/render-core-audit/02-modifiers-presence.md`): `apply()` DIFFS the
 * resolved call it's about to send against the one it sent last frame, and only
 * touches the sink for what's new, changed, or gone — a frame that republishes
 * byte-identical overrides (no pointer movement, or only some of several
 * dragged nodes actually moved) costs ZERO FFI calls. Every `set_modifier*` on
 * the Rust side unconditionally re-indexes the shape's subtree tiles
 * (`update_subtree_tiles`), so re-sending an unchanged value used to re-dirty
 * and re-bake tiles at the COMMITTED position every single gesture frame —
 * Penpot's `clean_modifiers` has an explicit guard against exactly this
 * ping-pong; this is our equivalent.
 *
 * render-core has no PER-ID clean export — only the global `cleanModifiers()`
 * (`clean_modifiers` in Rust), which wipes every overlay. So a full
 * `cleanModifiers()` + reapply-everything-current pass is reserved for the two
 * cases that actually need it:
 *   - the FIRST `apply()` call this bridge instance ever makes (`previous ===
 *     null`, "unknown baseline") — defends against page-switch: a NEW bridge
 *     is constructed per page, but render-core's overlay maps are NOT reset on
 *     a page switch (only on a real gesture end), so a page swapped mid-gesture
 *     could otherwise leave a stale overlay keyed by an interned id the new
 *     page's serializer reuses for an unrelated node.
 *   - a node PRESENT in the previous frame's resolved set but ABSENT from this
 *     frame's (the "shrinking id set" case — e.g. a dragged node removed from
 *     the graph mid-gesture). There's no per-id clean to surgically drop just
 *     that id, so the bridge falls back to the same full clean+reapply it
 *     already needs for the unknown-baseline case — cheap because this is rare
 *     (an external mutation mid-gesture), not the 60fps steady state.
 * Every other frame — unchanged values, changed values, growing the id set —
 * never calls `cleanModifiers()` at all; `set_modifier*` is last-write-wins on
 * the Rust side, so updating a value in place needs no clean first.
 *
 * The diff compares the RESOLVED call (post `baseLocalBox`/`bodyParentOffset`),
 * not the raw `NodeComponentOverride` — a reparent-preview target change can
 * shift the resolved local delta even when the WORLD override itself is
 * byte-identical, so diffing the raw override would under-detect changes.
 */
import type { GesturePresence, NodeComponentOverride } from '../../core/PresenceProvider';
import { cornersToTuple, expandCornerValue } from '@repo/shared';
import type { NodeIdResolver } from '../readback/ReadbackChannel';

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
  /** Shear in degrees — 0 for a node the model never sheared. */
  skew: number;
  /** Reflection across the vertical axis. */
  flipHorizontal: boolean;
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
    skew: number,
    flipHorizontal: boolean,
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

/**
 * One node's override, RESOLVED into the concrete numeric args {@link dispatch}
 * would send to the {@link ModifierSink}. Kept separate from the raw
 * `NodeComponentOverride` so `apply()` can diff frame-to-frame on the values
 * render-core will actually see (see the module doc's PER-FRAME DISCIPLINE).
 */
type ResolvedCall =
  | { kind: 'modifier'; internedId: number; tx: number; ty: number }
  | {
      kind: 'box';
      internedId: number;
      x: number;
      y: number;
      w: number;
      h: number;
      rotation: number;
      skew: number;
      flipHorizontal: boolean;
    }
  | { kind: 'corner'; internedId: number; r0: number; r1: number; r2: number; r3: number };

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
  // `null` = UNKNOWN baseline: this bridge has never applied a frame, so it
  // can't assume render-core's overlay maps are empty (see the module doc's
  // page-switch note). Once primed, `previous` is the exact set of resolved
  // calls the sink was last told about — the ground truth `apply()` diffs
  // against. An id absent from `previous` (a fresh Map after a real clean, or
  // after gesture end) is simply "new", not "changed" — no clean needed for it.
  let previous: Map<string, ResolvedCall> | null = null;
  // The gesture the `previous` map belongs to. Two gestures CAN land on
  // consecutive frames with no `null` in between (pointerup + pointerdown
  // inside one rAF interval): if the new gesture reuses a node id with a
  // DIFFERENT modifier kind, the plain diff would dispatch only the new kind
  // and the old kind's entry would LINGER in render-core's per-kind overlay
  // maps (the old clean-every-frame code was immune). A gestureId change
  // therefore forces the full clean+reapply path, same as a shrink.
  let previousGestureId: string | null = null;
  return {
    apply(presence: GesturePresence | null): void {
      if (!presence) {
        if (previous === null) {
          // Unknown baseline, and idle: still a defensive clean (page-switch
          // safety) so a NEW bridge never trusts stale render-core state.
          sink.cleanModifiers();
          previous = new Map();
          return;
        }
        if (previous.size === 0) return; // already idle & known-clean — no-op.
        sink.cleanModifiers(); // gesture end.
        previous = new Map();
        previousGestureId = null;
        return;
      }

      // Resolve every override into the concrete args its kind would send —
      // WITHOUT touching the sink yet, so unresolvable ids (bad id, missing
      // base) are simply absent from `current`, same as the old skip-'em logic.
      const current = new Map<string, ResolvedCall>();
      for (const [nodeId, override] of presence.overrides) {
        const internedId = idResolver(nodeId);
        if (internedId === undefined) continue;
        const resolved = resolveOne(
          presence.kind,
          internedId,
          nodeId,
          override,
          baseLocalBox,
          bodyParentOffset,
        );
        if (resolved) current.set(nodeId, resolved);
      }

      const unknownBaseline = previous === null;
      const gestureSwitched =
        !unknownBaseline && previousGestureId !== presence.gestureId && previous!.size > 0;
      let shrank = false;
      if (!unknownBaseline) {
        for (const id of previous!.keys()) {
          if (!current.has(id)) {
            shrank = true;
            break;
          }
        }
      }

      if (unknownBaseline || shrank || gestureSwitched) {
        // No per-id clean export exists (render-core audit P0 #20) — fall back
        // to the full clean+reapply, reserved for exactly these cases (unknown
        // baseline / shrink / back-to-back gesture switch with no null frame).
        sink.cleanModifiers();
        for (const call of current.values()) dispatch(sink, call);
      } else {
        for (const [id, call] of current) {
          const prevCall = previous!.get(id);
          if (!prevCall || !sameCall(prevCall, call)) dispatch(sink, call);
        }
      }

      previous = current;
      previousGestureId = presence.gestureId;
    },
  };
}

/**
 * Resolve one node's override into the concrete args its gesture kind would
 * send to the {@link ModifierSink} — WITHOUT calling the sink. `null` when the
 * override/base didn't supply enough to form a valid call.
 */
function resolveOne(
  kind: GesturePresence['kind'],
  internedId: number,
  nodeId: string,
  override: NodeComponentOverride,
  baseLocalBox: BaseLocalBoxResolver,
  bodyParentOffset: BodyParentOffsetResolver,
): ResolvedCall | null {
  switch (kind) {
    case 'corner-radius': {
      const radius = override.cornerRadius?.cornerRadius;
      if (radius === undefined) return null;
      const [r0, r1, r2, r3] = cornersToTuple(expandCornerValue(radius));
      return { kind: 'corner', internedId, r0, r1, r2, r3 };
    }

    case 'drag': {
      const base = baseLocalBox(nodeId);
      if (!base) return null;
      // A transform override's x/y are WORLD; the modifier wants a LOCAL delta off
      // the committed position. Convert: committed-local target = world −
      // bodyParentOffset, delta = that − base. No transform x/y → no translation.
      const t = override.transform;
      const off = bodyParentOffset(nodeId);
      const tx = t?.x === undefined ? 0 : t.x - off.x - base.x;
      const ty = t?.y === undefined ? 0 : t.y - off.y - base.y;
      return { kind: 'modifier', internedId, tx, ty };
    }

    case 'resize':
    case 'rotate':
    case 'scale': {
      const base = baseLocalBox(nodeId);
      // set_modifier_box REPLACES the whole LOCAL box, so any field the override
      // omits falls back to the committed base. A transform override's x/y are
      // WORLD → convert to committed-local (− bodyParentOffset); the base is already
      // local. Width/height MUST resolve to a number (a box with no dims is invalid).
      const t = override.transform;
      const off = bodyParentOffset(nodeId);
      const x = t?.x === undefined ? base?.x : t.x - off.x;
      const y = t?.y === undefined ? base?.y : t.y - off.y;
      const w = t?.width ?? base?.width;
      const h = t?.height ?? base?.height;
      const rotation = t?.rotation ?? base?.rotation;
      // A resize composed across a multi-selection SHEARS a member that sits at
      // an angle to the selection box and MIRRORS it once the drag passes the
      // anchor. Both ride the same replace-the-whole-box override as the size,
      // so both fall back to the committed value the same way — which is also
      // what lets a gesture that straightens a member CLEAR a committed shear
      // rather than leaving it stranded under the new box.
      const skew = t?.skew ?? base?.skew;
      const flipHorizontal = t?.flipHorizontal ?? base?.flipHorizontal;
      if (
        x === undefined ||
        y === undefined ||
        w === undefined ||
        h === undefined ||
        rotation === undefined ||
        skew === undefined ||
        flipHorizontal === undefined
      ) {
        return null;
      }
      return { kind: 'box', internedId, x, y, w, h, rotation, skew, flipHorizontal };
    }

    default:
      return null;
  }
}

/** Send one resolved call to the sink — the only place that touches `sink`. */
function dispatch(sink: ModifierSink, call: ResolvedCall): void {
  switch (call.kind) {
    case 'modifier':
      sink.setModifier(call.internedId, call.tx, call.ty);
      return;
    case 'box':
      sink.setModifierBox(
        call.internedId,
        call.x,
        call.y,
        call.w,
        call.h,
        call.rotation,
        call.skew,
        call.flipHorizontal,
      );
      return;
    case 'corner':
      sink.setModifierCorner(call.internedId, call.r0, call.r1, call.r2, call.r3);
      return;
  }
}

/**
 * Field-by-field equality of two resolved calls for the same node. `kind` can
 * only differ across an intervening `null` (a gesture's kind is fixed for its
 * whole non-null presence lifetime — see the module doc), which always resets
 * `previous` to a fresh Map first, so a same-node kind mismatch never reaches
 * this comparison in practice; the check is still here defensively.
 */
function sameCall(a: ResolvedCall, b: ResolvedCall): boolean {
  if (a.kind !== b.kind) return false;
  switch (a.kind) {
    case 'modifier':
      return b.kind === 'modifier' && a.tx === b.tx && a.ty === b.ty;
    case 'box':
      return (
        b.kind === 'box' &&
        a.x === b.x &&
        a.y === b.y &&
        a.w === b.w &&
        a.h === b.h &&
        a.rotation === b.rotation &&
        a.skew === b.skew &&
        a.flipHorizontal === b.flipHorizontal
      );
    case 'corner':
      return (
        b.kind === 'corner' &&
        a.r0 === b.r0 &&
        a.r1 === b.r1 &&
        a.r2 === b.r2 &&
        a.r3 === b.r3
      );
  }
}
