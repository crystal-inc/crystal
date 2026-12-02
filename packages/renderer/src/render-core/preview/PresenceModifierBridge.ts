import { createCacheScope, measureDevWork } from '@repo/shared';
import type { PreparedTranslationTransport } from '../../core/PreparedRootTranslation';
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
 *   - Drag override x/y are true WORLD positions. render-core's modifier speaks
 *     the node's LOCAL frame under the EFFECTIVE parent its mirror draws it under,
 *     so the bridge subtracts `bodyParentOffset` before producing a delta.
 *   - Resize/rotate/scale overrides are the hybrid transport documented by
 *     `NodeComponentOverride`: x/y are local targets plus the committed parent
 *     offset, rotation is a reversible world-delta slot, and size/skew/flip are
 *     local. The shared decoder restores the committed parent-local box before
 *     `set_modifier_box`; no reparent semantics enter this branch.
 *   - Local-transform overrides already are complete LOCAL boxes and pass
 *     directly to `set_modifier_box`, with no offset or hybrid decoding.
 *   - `set_modifier(id, tx, ty)` is a LOCAL translation DELTA off the node's local
 *     position: `tx = override_world − bodyParentOffset − base` (base = the local
 *     box after the serializer's layout projection). Zero when the override has no x/y.
 *   - `set_modifier_box(id, x, y, w, h, rotation, skew, flipHorizontal)` replaces
 *     the LOCAL box WHOLE — the exact output of the shared hybrid decoder.
 *
 * PER-FRAME DISCIPLINE: `apply()` resolves the calls it would send and compares
 * them with the previous frame. An unchanged snapshot costs zero FFI calls.
 * A prepared, unchanged root operation certifies its exact f32 translation:
 * that path interns membership once and carries only two numbers thereafter.
 * Its resolver belongs to the graph binding, which rejects changed scene or
 * LocalScene projection state. Uncertified frames use the ordinary resolver. A
 * homogeneous drag starts one shared translation group (membership crosses the
 * boundary once), then sends only `{tx, ty}` while that membership stays fixed.
 * Heterogeneous transforms and sinks without the group API retain the exact
 * per-node diff path. Rust chooses at the frame boundary whether a translation
 * can stay in compose or needs the live-raster fallback.
 *
 * render-core has no PER-ID clean export — only the global `cleanModifiers()`,
 * which wipes every overlay. So a full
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
import type {
  GesturePresence,
  NodeComponentOverride,
} from '../../core/PresenceProvider';
import {
  decodeHybridTransformOverride,
  type CommittedWorldTransform,
} from '../../core/effectiveTransform';
import { cornersToTuple, expandCornerValue } from '@repo/shared';
import {
  invertAffine,
  mapAffinePoint,
  type Affine2D,
} from '@repo/engine/geometry';
import type { NodeIdResolver } from '../readback/ReadbackChannel';

/**
 * The LOCAL box mirrored in render-core, used to (a) compute a drag translation delta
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

/** Resolves a string node id to its mirrored local box, including wire layout. */
export type BaseLocalBoxResolver = (nodeId: string) => BaseLocalBox | undefined;

/** Resolves the committed composed world transform needed by the hybrid inverse. */
export type BaseWorldTransformResolver = (
  nodeId: string,
) => CommittedWorldTransform | undefined;

/** A parent's accumulated world offset (`getParentWorldOffset`). */
export interface ParentOffset {
  x: number;
  y: number;
  /**
   * The parent's complete world affine. A drag converts its world target into
   * the parent's axes through this inverse; without it the parent is taken to
   * be a pure translation by `x`/`y`. Subtracting the offset alone is wrong
   * under a turned, skewed or mirrored parent: the delta stays in world axes.
   */
  worldAffine?: Affine2D;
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

/** The committed parent's transport offset used only by box-gesture decoding. */
export type CommittedParentOffsetResolver = (nodeId: string) => ParentOffset;

const ROOT_OFFSET: ParentOffset = { x: 0, y: 0 };

/**
 * The render-core modifier surface the bridge drives. The live wiring passes the
 * `LoadedRenderCore` (which structurally satisfies this); tests pass a recording
 * fake. Args mirror the wasm exports: interned numeric id + the modifier payload.
 */
export interface ModifierSink {
  setModifier(internedId: number, tx: number, ty: number): void;
  setModifierGroup?(internedIds: Uint32Array, tx: number, ty: number): void;
  updateModifierGroup?(tx: number, ty: number): void;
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
  /** Forget both numeric membership and per-node diffs after a host reseed. */
  invalidateBaseline(): void;
  dispose(): void;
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
  | {
      kind: 'corner';
      internedId: number;
      r0: number;
      r1: number;
      r2: number;
      r3: number;
    };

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
 * @param baseWorldTransform string node id → committed composed world transform.
 *                     Box gestures use its rotation to invert their world-delta
 *                     transport slot. Defaults to the base local rotation for
 *                     root-like/unit-test callers; live wiring always supplies it.
 * @param committedParentOffset string node id → committed parent's transport
 *                     offset. Kept separate from `bodyParentOffset`, which may
 *                     follow a drag preview's effective reparent claim.
 */
export function createPresenceModifierBridge(
  sink: ModifierSink,
  idResolver: NodeIdResolver,
  baseLocalBox: BaseLocalBoxResolver,
  bodyParentOffset: BodyParentOffsetResolver = () => ROOT_OFFSET,
  baseWorldTransform: BaseWorldTransformResolver = (nodeId) =>
    baseLocalBox(nodeId),
  committedParentOffset: CommittedParentOffsetResolver = bodyParentOffset,
  preparedTranslation?: (
    presence: GesturePresence,
  ) => PreparedTranslationTransport | null,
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
  let previousWasGroup = false;
  let previousGroupTranslation: { tx: number; ty: number } | null = null;
  // Owner: this graph binding. Validity: one immutable prepared operation and
  // gesture id; at most its selected membership. Clear on gesture/plan changes,
  // and dispose with the binding, including page replacement and terminal exit.
  const scope = createCacheScope();
  const preparedGroup = scope.slot<{
    readonly membership: readonly string[];
    readonly gestureId: string;
    readonly ids: Uint32Array;
    readonly tx: number;
    readonly ty: number;
  } | null>(null);
  const invalidateBaseline = (): void => {
    scope.clear();
    previous = null;
    previousGestureId = null;
    previousWasGroup = false;
    previousGroupTranslation = null;
  };
  return {
    invalidateBaseline,
    dispose(): void {
      invalidateBaseline();
      scope.dispose();
    },
    apply(presence: GesturePresence | null): void {
      if (scope.disposed)
        throw new Error('Presence modifier bridge is disposed');
      if (!presence && preparedGroup.current) {
        if (preparedGroup.current.ids.length > 0) sink.cleanModifiers();
        scope.clear();
        previous = new Map();
        previousGestureId = null;
        previousWasGroup = false;
        previousGroupTranslation = null;
      }
      if (presence && sink.setModifierGroup && sink.updateModifierGroup) {
        const transport = preparedTranslation?.(presence);
        if (transport) {
          measureDevWork(
            'bridge.apply-prepared-translation',
            () => {
              const prior = preparedGroup.current;
              if (
                prior?.membership === transport.membership &&
                prior.gestureId === presence.gestureId
              ) {
                if (
                  prior.ids.length > 0 &&
                  (prior.tx !== transport.tx || prior.ty !== transport.ty)
                )
                  sink.updateModifierGroup!(transport.tx, transport.ty);
                preparedGroup.current = {
                  ...prior,
                  tx: transport.tx,
                  ty: transport.ty,
                };
              } else {
                const ids: number[] = [];
                for (const id of transport.membership) {
                  const interned = idResolver(id);
                  if (interned !== undefined) ids.push(interned);
                }
                if (
                  ids.length > 0 ||
                  previous === null ||
                  previous.size > 0 ||
                  (prior?.ids.length ?? 0) > 0
                )
                  sink.cleanModifiers();
                const interned = new Uint32Array(ids);
                if (interned.length > 0)
                  sink.setModifierGroup!(interned, transport.tx, transport.ty);
                preparedGroup.current = {
                  membership: transport.membership,
                  gestureId: presence.gestureId,
                  ids: interned,
                  tx: transport.tx,
                  ty: transport.ty,
                };
              }
            },
            () => ({
              gestureId: presence.gestureId,
              members: transport.membership.length,
            }),
          );
          previous = new Map();
          previousGestureId = presence.gestureId;
          previousWasGroup = false;
          previousGroupTranslation = null;
          return;
        }
      }
      if (preparedGroup.current) {
        scope.clear();
        // The generic path must not trust an empty per-node map as the baseline
        // of a previously published group (rounding boundary or graph edit).
        previous = null;
        previousGestureId = null;
        previousWasGroup = false;
        previousGroupTranslation = null;
      }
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
        previousWasGroup = false;
        previousGroupTranslation = null;
        return;
      }

      // Resolve every override into the concrete args its kind would send —
      // WITHOUT touching the sink yet, so unresolvable ids (bad id, missing
      // base) are simply absent from `current`, same as the old skip-'em logic.
      const current = new Map<string, ResolvedCall>();
      measureDevWork(
        'bridge.resolve-overrides',
        () => {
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
              baseWorldTransform,
              committedParentOffset,
            );
            if (resolved) current.set(nodeId, resolved);
          }
        },
        () => ({
          gestureId: presence.gestureId,
          overrides: presence.overrides.size,
        }),
      );

      const unknownBaseline = previous === null;
      const gestureSwitched =
        !unknownBaseline &&
        previousGestureId !== presence.gestureId &&
        previous!.size > 0;
      let shrank = false;
      if (!unknownBaseline) {
        for (const id of previous!.keys()) {
          if (!current.has(id)) {
            shrank = true;
            break;
          }
        }
      }

      const group = measureDevWork(
        'bridge.find-group',
        () => homogeneousTranslationGroup(current),
        () => ({ gestureId: presence.gestureId, resolved: current.size }),
      );
      const canGroup =
        group !== null &&
        sink.setModifierGroup !== undefined &&
        sink.updateModifierGroup !== undefined;

      measureDevWork(
        'bridge.diff-and-submit',
        () => {
          if (canGroup) {
            const sameMembership =
              previousWasGroup &&
              !unknownBaseline &&
              !shrank &&
              !gestureSwitched &&
              previous!.size === current.size &&
              [...current.keys()].every((id) => previous!.has(id));
            if (!sameMembership) {
              sink.cleanModifiers();
              sink.setModifierGroup!(group.ids, group.tx, group.ty);
            } else if (
              previousGroupTranslation?.tx !== group.tx ||
              previousGroupTranslation.ty !== group.ty
            ) {
              sink.updateModifierGroup!(group.tx, group.ty);
            }
            previousWasGroup = true;
            previousGroupTranslation = { tx: group.tx, ty: group.ty };
          } else if (
            unknownBaseline ||
            shrank ||
            gestureSwitched ||
            previousWasGroup
          ) {
            // No per-id clean export exists (render-core audit P0 #20) — fall back
            // to the full clean+reapply, reserved for exactly these cases (unknown
            // baseline / shrink / back-to-back gesture switch with no null frame).
            sink.cleanModifiers();
            for (const call of current.values()) dispatch(sink, call);
            previousWasGroup = false;
            previousGroupTranslation = null;
          } else {
            for (const [id, call] of current) {
              const prevCall = previous!.get(id);
              if (!prevCall || !sameCall(prevCall, call)) dispatch(sink, call);
            }
          }
        },
        () => ({
          gestureId: presence.gestureId,
          resolved: current.size,
          grouped: canGroup,
          previous: previous?.size ?? 0,
        }),
      );
      previous = current;
      previousGestureId = presence.gestureId;
    },
  };
}

function homogeneousTranslationGroup(
  calls: ReadonlyMap<string, ResolvedCall>,
): { ids: Uint32Array; tx: number; ty: number } | null {
  if (calls.size === 0) return null;
  let tx: number | undefined;
  let ty: number | undefined;
  const ids = new Uint32Array(calls.size);
  let index = 0;
  for (const call of calls.values()) {
    if (call.kind !== 'modifier') return null;
    // Both the native codec and WASM ABI carry f32 translations. Recovering
    // a delta from different world positions can produce unequal JS doubles
    // for the exact same host value. Group by that transport value, without
    // an epsilon that could merge translations the renderer distinguishes.
    const hostTx = Math.fround(call.tx);
    const hostTy = Math.fround(call.ty);
    if (!Number.isFinite(hostTx) || !Number.isFinite(hostTy)) return null;
    tx ??= hostTx;
    ty ??= hostTy;
    if (hostTx !== tx || hostTy !== ty) return null;
    ids[index++] = call.internedId;
  }
  return { ids, tx: tx!, ty: ty! };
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
  baseWorldTransform: BaseWorldTransformResolver,
  committedParentOffset: CommittedParentOffsetResolver,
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
      // the mirrored position, along the effective parent's axes. No transform
      // x/y → no translation.
      const t = override.transform;
      if (t?.x === undefined && t?.y === undefined)
        return { kind: 'modifier', internedId, tx: 0, ty: 0 };
      const off = bodyParentOffset(nodeId);
      const local = off.worldAffine
        ? worldTargetUnderParent(off.worldAffine, base, t)
        : {
            x: t.x === undefined ? base.x : t.x - off.x,
            y: t.y === undefined ? base.y : t.y - off.y,
          };
      return {
        kind: 'modifier',
        internedId,
        tx: local.x - base.x,
        ty: local.y - base.y,
      };
    }

    case 'creation':
    case 'local-transform': {
      const base = baseLocalBox(nodeId);
      if (!base) return null;
      const local = { ...base, ...override.transform };
      return {
        kind: 'box',
        internedId,
        x: local.x,
        y: local.y,
        w: local.width,
        h: local.height,
        rotation: local.rotation,
        skew: local.skew,
        flipHorizontal: local.flipHorizontal,
      };
    }

    case 'resize':
    case 'rotate':
    case 'scale': {
      const base = baseLocalBox(nodeId);
      const committedWorld = baseWorldTransform(nodeId);
      if (!base || !committedWorld) return null;
      const off = committedParentOffset(nodeId);
      const local = decodeHybridTransformOverride(
        kind,
        override.transform,
        base,
        committedWorld,
        off,
      );
      if (!local) return null;
      const {
        x,
        y,
        width: w,
        height: h,
        rotation,
        skew,
        flipHorizontal,
      } = local;
      if (skew === undefined || flipHorizontal === undefined) {
        return null;
      }
      return {
        kind: 'box',
        internedId,
        x,
        y,
        w,
        h,
        rotation,
        skew,
        flipHorizontal,
      };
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
      sink.setModifierCorner(
        call.internedId,
        call.r0,
        call.r1,
        call.r2,
        call.r3,
      );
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

/**
 * The local top-left, under a parent placed by `parentWorld`, of a box whose
 * WORLD top-left is the drag target. Mapped through the box CENTRE, the same
 * convention `getWorldTransform` and `parentPlacement` use, so the preview
 * lands exactly where the commit will write it. An axis the override leaves out
 * keeps the box's current world value. A singular parent has no local space to
 * map into, so the box stays put.
 */
function worldTargetUnderParent(
  parentWorld: Affine2D,
  base: BaseLocalBox,
  target: { readonly x?: number; readonly y?: number },
): { x: number; y: number } {
  const halfW = base.width / 2;
  const halfH = base.height / 2;
  let inverse: Affine2D;
  try {
    inverse = invertAffine(parentWorld);
  } catch {
    return { x: base.x, y: base.y };
  }
  const current = mapAffinePoint(parentWorld, {
    x: base.x + halfW,
    y: base.y + halfH,
  });
  const centre = mapAffinePoint(inverse, {
    x: target.x === undefined ? current.x : target.x + halfW,
    y: target.y === undefined ? current.y : target.y + halfH,
  });
  return { x: centre.x - halfW, y: centre.y - halfH };
}
