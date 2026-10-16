import {
  readAncestorAffineProjector,
  withAncestorAffineScope,
} from './ancestorAffineReuse';
import type { BaseNode, TransformComponent } from '../nodes';
import type { SceneGraphLike } from '../scene/SceneGraphLike';
import type { Bounds, Point } from './types';
import { createCacheScope } from '@repo/shared';
import {
  NativeAncestorReplay,
  ANCESTOR_REPLAY_PREFIX,
  MAX_ANCESTOR_TAPE_ROWS,
  reusableAncestorVisit,
  type AncestorVisit,
  type AncestorTape,
} from './nativeAncestorReplay';

let activeAncestorReplay:
  | {
      readonly projector: ReturnType<typeof readAncestorAffineProjector>;
      readonly replay: NativeAncestorReplay;
    }
  | undefined;

export interface Affine2D {
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly d: number;
  readonly tx: number;
  readonly ty: number;
}

export const IDENTITY_AFFINE: Affine2D = Object.freeze({
  a: 1,
  b: 0,
  c: 0,
  d: 1,
  tx: 0,
  ty: 0,
});

/** Whether every cell of an affine matrix is finite. */
export function isFiniteAffine(affine: Affine2D): boolean {
  return (
    Number.isFinite(affine.a) &&
    Number.isFinite(affine.b) &&
    Number.isFinite(affine.c) &&
    Number.isFinite(affine.d) &&
    Number.isFinite(affine.tx) &&
    Number.isFinite(affine.ty)
  );
}

const normalize = (value: number): number =>
  Math.abs(value) < 1e-12 ? 0 : value;

/** A pure translation — the linear part is the identity. */
export function translateAffine(tx: number, ty: number): Affine2D {
  return { ...IDENTITY_AFFINE, tx, ty };
}

/**
 * A rotation about the ORIGIN, in degrees, with no translation.
 *
 * Same convention as {@link transformAffine}: the X axis lands on
 * `(cos θ, sin θ)`, so a positive angle turns CLOCKWISE on a y-down canvas.
 * Written once here so that a caller needing a bare rotation never has to spell
 * the four cells out — two hand-written copies of `{ cos, sin, -sin, cos }` are
 * two places for a sign to go wrong, and only one of them would show up in a
 * test.
 *
 * Composed with translations, this is how a rotation about any other point is
 * built: `translate(p) · rotation(θ) · translate(-p)`.
 */
export function rotationAffine(degrees: number): Affine2D {
  const radians = (degrees * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return {
    a: normalize(cos),
    b: normalize(sin),
    c: normalize(-sin),
    d: normalize(cos),
    tx: 0,
    ty: 0,
  };
}

/**
 * A scale about the ORIGIN, with no rotation and no translation.
 *
 * The third member of the `translateAffine` / `rotationAffine` family, and there
 * for the same reason: a caller that needs a bare scale should not have to spell
 * the six cells out. A hand-written `{ a, b: 0, c: 0, d, tx: 0, ty: 0 }` puts the
 * factors in two of six slots and a transposition of `b` and `c` reads as a
 * shear, which is the kind of mistake only one of the tests would notice.
 *
 * A factor of zero is representable and produces a SINGULAR matrix.
 * `invertAffine` refuses it; consumers that require an invertible transform
 * enforce that boundary themselves. Callers that build a scale from a user
 * gesture keep their factors away from zero — see `resizeScope`.
 */
export function scaleAffine(scaleX: number, scaleY: number): Affine2D {
  return { ...IDENTITY_AFFINE, a: scaleX, d: scaleY };
}

/**
 * `left · right` — apply `right` first, then `left`. This is how a parent's
 * matrix carries a child: `concatAffine(parentWorld, childLocal)` places the
 * child's local space inside the parent's, which is the composition rule the
 * renderer and the SVG serializer both walk a subtree with.
 */
export function concatAffine(left: Affine2D, right: Affine2D): Affine2D {
  return concatAffineInto(left, right);
}

type OwnedAffine = { -readonly [Key in keyof Affine2D]: Affine2D[Key] };

/** One math kernel keeps public reads/throws and private replay identical.
 * Capture every cell before writing: the destination may also be the right input.
 * Only the caller's fresh replay result is mutated, never an ancestor matrix. */
function concatAffineInto(
  left: Affine2D,
  right: Affine2D,
  result?: OwnedAffine,
): Affine2D {
  const a = normalize(left.a * right.a + left.c * right.b);
  const b = normalize(left.b * right.a + left.d * right.b);
  const c = normalize(left.a * right.c + left.c * right.d);
  const d = normalize(left.b * right.c + left.d * right.d);
  const tx = normalize(left.a * right.tx + left.c * right.ty + left.tx);
  const ty = normalize(left.b * right.tx + left.d * right.ty + left.ty);
  if (result) {
    result.a = a;
    result.b = b;
    result.c = c;
    result.d = d;
    result.tx = tx;
    result.ty = ty;
    return result;
  }
  return { a, b, c, d, tx, ty };
}

/**
 * Determinant magnitude at or below which a 2×2 is treated as singular. Shared
 * by `invertAffine`, which refuses to invert such a matrix, and by
 * `isPersistableSkew`, which refuses to let one into the model in the first
 * place — so the two cannot drift apart and leave a gap between what validates
 * and what inverts.
 *
 * Deliberately NOT the same 1e-12 as `normalize` above: that one snaps
 * near-zero coordinates, this one decides invertibility. Same magnitude today,
 * different questions.
 */
const SINGULAR_DETERMINANT_EPSILON = 1e-12;

/**
 * Exclusive bound on `|skew|`, in degrees.
 *
 * The 2×2 determinant of the matrix `transformAffine` builds is `±cos(skew)`,
 * so at `|skew| = 90°` the Y axis lands on the X axis: the parallelogram
 * collapses to a zero-area segment and the matrix stops being invertible.
 *
 * Bounding the field costs no expressiveness. `skew` and `skew + 180°` describe
 * the same matrix once `flipHorizontal` is toggled and `rotation` turned by
 * 180°, because the reflection negates the X column only and leaves the Y column
 * alone. Every invertible 2×2 therefore still has a representation with
 * `|skew| < 90°`.
 */
export const MAX_ABS_SKEW_DEG = 90;

/**
 * Whether a skew may be stored on a node, in degrees.
 *
 * TWO conditions, because the angle bound alone is not enough. `MAX_ABS_SKEW_DEG`
 * makes the encoding canonical (it rejects the duplicates and the exactly-zero
 * determinant), but `cos` approaches zero smoothly: a skew within ~5.7e-11° of
 * the bound is strictly inside it and still produces `|det| < 1e-12`, which
 * `invertAffine` refuses. So invertibility is checked where it actually lives —
 * on the determinant — instead of being inferred from the angle.
 *
 * The guarantee is therefore exact: anything this accepts can be inverted.
 */
export function isPersistableSkew(skewDeg: number): boolean {
  return (
    Math.abs(skewDeg) < MAX_ABS_SKEW_DEG &&
    Math.abs(Math.cos((skewDeg * Math.PI) / 180)) >=
      SINGULAR_DETERMINANT_EPSILON
  );
}

/**
 * The local matrix of a transform on its own — the primitive the rest of the
 * geometry layer is built on. It needs neither a node nor the graph, so a caller
 * that already holds raw values (box corners, bounds) does not have to fabricate
 * a stand-in node to get a matrix.
 *
 * Convention: the X axis is `(cos θ, sin θ)` and the Y axis is
 * `(cos(θ + 90° − skew), sin(θ + 90° − skew))` — both UNIT vectors, with
 * `90° − skew` between them.
 *
 * The Y column is expanded through the angle-difference identities rather than
 * evaluated at `θ + 90 − skew` directly. Both are the same mathematically, but
 * only the expanded form collapses to exactly `(-sin, cos)` when `skew` is
 * absent, because `cos 0` and `sin 0` are exactly 1 and 0. Evaluating the summed
 * angle instead re-rounds the result and shifts it by up to ~2e-15 on most
 * rotations — small, yet enough to make "adding the field changed nothing" a
 * claim that only holds to a tolerance. This way it holds bit-for-bit.
 *
 * `isPersistableSkew` is a precondition, enforced where transforms enter the
 * model rather than here; see it for why the boundary is fatal.
 */
export function transformAffine(t: TransformComponent): Affine2D {
  const { x, y, width, height, rotation, skew, flipHorizontal } = t;
  const radians = (rotation * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const skewRadians = ((skew ?? 0) * Math.PI) / 180;
  const cosSkew = Math.cos(skewRadians);
  const sinSkew = Math.sin(skewRadians);
  const flip = flipHorizontal ? -1 : 1;
  const centerX = width / 2;
  const centerY = height / 2;
  const skewX = -sin * cosSkew + cos * sinSkew;
  const skewY = cos * cosSkew + sin * sinSkew;

  // Compose in scalars so each node allocates only its final matrix. Keep
  // concatAffine's association and normalization at every composition stage.
  // Zero factors matter for non-finite inputs and must not be simplified away.
  const centeredA = normalize(1 * cos + 0 * sin);
  const centeredB = normalize(0 * cos + 1 * sin);
  const centeredC = normalize(1 * skewX + 0 * skewY);
  const centeredD = normalize(0 * skewX + 1 * skewY);
  const centeredX = normalize(1 * 0 + 0 * 0 + (x + centerX));
  const centeredY = normalize(0 * 0 + 1 * 0 + (y + centerY));

  const reflectedA = normalize(centeredA * flip + centeredC * 0);
  const reflectedB = normalize(centeredB * flip + centeredD * 0);
  const reflectedC = normalize(centeredA * 0 + centeredC * 1);
  const reflectedD = normalize(centeredB * 0 + centeredD * 1);
  const reflectedX = normalize(centeredA * 0 + centeredC * 0 + centeredX);
  const reflectedY = normalize(centeredB * 0 + centeredD * 0 + centeredY);

  return {
    a: normalize(reflectedA * 1 + reflectedC * 0),
    b: normalize(reflectedB * 1 + reflectedD * 0),
    c: normalize(reflectedA * 0 + reflectedC * 1),
    d: normalize(reflectedB * 0 + reflectedD * 1),
    tx: normalize(reflectedA * -centerX + reflectedC * -centerY + reflectedX),
    ty: normalize(reflectedB * -centerX + reflectedD * -centerY + reflectedY),
  };
}

/** What {@link decomposeAffine} reads back out of a matrix. Angles in degrees. */
export interface AffineDecomposition {
  /** Angle of the X axis, wrapped into `[-180, 180)`. */
  readonly rotation: number;
  /** `90° -` the angle between the axes, wrapped into `[-180, 180)`. */
  readonly skew: number;
  /** Length of the X column, NEGATIVE when the matrix is mirrored. */
  readonly scaleX: number;
  /** Length of the Y column. Never negative. */
  readonly scaleY: number;
}

const RAD_TO_DEG = 180 / Math.PI;

/**
 * Wrap an angle in degrees into `[-180, 180)` — the canonical representative of
 * a turn.
 *
 * Exported because a caller working in angles rather than matrices needs the
 * SAME representative {@link decomposeAffine} reports, and a second copy of the
 * formula is a second place for the half-turn boundary to be resolved the other
 * way.
 */
export function wrapSignedDegrees(degrees: number): number {
  return ((((degrees + 180) % 360) + 360) % 360) - 180;
}

/**
 * Read the rotation, skew and axis scales back out of a matrix — the inverse of
 * the LINEAR half of {@link transformAffine}, and the only place that inversion
 * is written.
 *
 * It solves exactly the system `transformAffine` builds:
 *
 *     (a, b) = scaleX · (cos θ,            sin θ)
 *     (c, d) = scaleY · (cos(θ + 90 - k),  sin(θ + 90 - k))
 *
 * so `decomposeAffine(transformAffine(t))` recovers `t`'s rotation and skew for
 * every transform the model can hold. Translation is deliberately not returned:
 * a matrix alone cannot say which box it was built for, and the caller that
 * knows the box recovers the origin from its centre (see `getWorldTransform`).
 *
 * MIRRORING LIVES IN `scaleX`. `transformAffine` applies `flipHorizontal` as
 * `diag(±1, 1)` to the RIGHT of the rotate-skew matrix, which negates the X
 * column alone and flips the sign of the determinant. Reading the angle straight
 * off a mirrored X column reports a rotation 180° from the truth — a node that
 * is merely flipped would claim to be upside down — so a negative determinant
 * takes the branch that puts the sign in `scaleX` instead. That is also the only
 * decomposition whose skew stays inside {@link MAX_ABS_SKEW_DEG}.
 *
 * THE SCALES ARE NOT ALWAYS 1. No single node carries a scale factor, yet a
 * CHAIN of them can still produce one: composing two skewed matrices stretches
 * the Y column (two nested 45° skews give `|Y| ≈ 1.307`). Reporting the lengths
 * rather than assuming them is what keeps the result faithful for such a chain.
 *
 * Both angles are wrapped into `[-180, 180)` rather than passed through raw.
 * `atan2` distinguishes `-0` from `0`, so a half-turn would otherwise come back
 * as `-180` or `+180` depending on the sign of a zero — the same orientation
 * under two values. Wrapping picks one.
 *
 * Total by construction — a singular matrix yields a degenerate but finite
 * answer rather than throwing, because callers reach this through bounds and
 * hit-test queries that must not fail. {@link invertAffine} is where singularity
 * is an error.
 */
export function decomposeAffine(matrix: Affine2D): AffineDecomposition {
  const { a, b, c, d } = matrix;
  const mirrored = a * d - b * c < 0;
  const rotationDeg =
    (mirrored ? Math.atan2(-b, -a) : Math.atan2(b, a)) * RAD_TO_DEG;
  const yAxisDeg = Math.atan2(d, c) * RAD_TO_DEG;
  const magnitudeX = Math.hypot(a, b);

  return {
    rotation: wrapSignedDegrees(rotationDeg),
    skew: wrapSignedDegrees(rotationDeg + 90 - yAxisDeg),
    scaleX: mirrored ? -magnitudeX : magnitudeX,
    scaleY: Math.hypot(c, d),
  };
}

export function nodeLocalAffine(node: BaseNode): Affine2D {
  return transformAffine(node.components.transform);
}

export function nodeWorldAffine(graph: SceneGraphLike, id: string): Affine2D {
  const projectAncestor = readAncestorAffineProjector();
  const replay =
    activeAncestorReplay?.projector === projectAncestor
      ? activeAncestorReplay?.replay
      : undefined;
  let initial = true;
  let current = graph.getNode(id);
  if (!current) return IDENTITY_AFFINE;
  const leaf = current;
  let leafMatrix = IDENTITY_AFFINE;
  let queryId = id;
  let depth = 0;
  let visits: AncestorVisit[] | undefined;
  let replayVersion: number | undefined;
  let tail: AncestorTape | undefined;

  const visited = new Set<string>();
  let world = IDENTITY_AFFINE;
  while (current) {
    if (visited.has(current.id)) {
      throw new Error(
        `nodeWorldAffine('${id}'): cycle detected at node '${current.id}'`,
      );
    }
    visited.add(current.id);
    const local =
      initial || projectAncestor === undefined
        ? nodeLocalAffine(current)
        : projectAncestor(current);
    world = concatAffine(local, world);
    if (initial) leafMatrix = local;
    else if (replay && depth < ANCESTOR_REPLAY_PREFIX) {
      visits ??= [{ node: leaf, queryId: id, matrix: leafMatrix }];
      visits.push({ node: current, queryId, matrix: local });
    } else if (visits && replayVersion !== undefined) {
      const visit = { node: current, queryId, matrix: local };
      if (
        visits.length === MAX_ANCESTOR_TAPE_ROWS ||
        !reusableAncestorVisit(visit)
      ) {
        visits = undefined;
        replayVersion = undefined;
      } else visits.push(visit);
    }
    initial = false;
    depth++;
    if (replay && depth === ANCESTOR_REPLAY_PREFIX && visits) {
      replayVersion = replay.admit(graph, visits);
      visits = replayVersion === undefined ? undefined : [];
    }
    if (current.parentId) {
      queryId = current.parentId;
      const known =
        replayVersion === undefined ? undefined : replay!.get(queryId);
      if (known) {
        tail = known;
        const ownedWorld = { ...world };
        for (
          let entry: AncestorTape | undefined = known;
          entry;
          entry = entry.next
        ) {
          if (visited.has(entry.id)) {
            throw new Error(
              `nodeWorldAffine('${id}'): cycle detected at node '${entry.id}'`,
            );
          }
          // Keep every ancestor multiplication and normalization bottom-up.
          concatAffineInto(entry.matrix, ownedWorld, ownedWorld);
        }
        world = ownedWorld;
        current = undefined;
      } else current = graph.getNode(queryId);
    } else current = undefined;
  }
  if (visits && replayVersion !== undefined)
    replay!.publish(graph, replayVersion, visits, tail);
  return world;
}

export function mapAffinePoint(matrix: Affine2D, point: Point): Point {
  return {
    x: normalize(matrix.a * point.x + matrix.c * point.y + matrix.tx),
    y: normalize(matrix.b * point.x + matrix.d * point.y + matrix.ty),
  };
}

/** Extremes kept while unioning affine boxes. One envelope belongs to one walk. */
export interface AffineBoxEnvelope {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** Append exactly the four mapAffinePoint corner mappings without point objects.
 * Keep corner order, zero products and comparison semantics: non-finite inputs
 * and floating-point query boundaries must match a union of mapped points. */
export function extendAffineBoxEnvelope(
  envelope: AffineBoxEnvelope,
  matrix: Affine2D,
  width: number,
  height: number,
): void {
  includeAffinePoint(envelope, matrix, 0, 0);
  includeAffinePoint(envelope, matrix, width, 0);
  includeAffinePoint(envelope, matrix, width, height);
  includeAffinePoint(envelope, matrix, 0, height);
}

function includeAffinePoint(
  envelope: AffineBoxEnvelope,
  matrix: Affine2D,
  x: number,
  y: number,
): void {
  const mappedX = normalize(matrix.a * x + matrix.c * y + matrix.tx);
  const mappedY = normalize(matrix.b * x + matrix.d * y + matrix.ty);
  if (mappedX < envelope.minX) envelope.minX = mappedX;
  if (mappedY < envelope.minY) envelope.minY = mappedY;
  if (mappedX > envelope.maxX) envelope.maxX = mappedX;
  if (mappedY > envelope.maxY) envelope.maxY = mappedY;
}

/** Bounds of the same four normalized corner mappings as mapAffinePoint.
 * Keep the products (including zero terms) and their association unchanged;
 * a centre/extent shortcut can round differently at a query boundary. */
export function mapAffineBoxBounds(
  matrix: Affine2D,
  width: number,
  height: number,
  envelope?: AffineBoxEnvelope,
): Bounds | null {
  const x0 = normalize(matrix.a * 0 + matrix.c * 0 + matrix.tx);
  const y0 = normalize(matrix.b * 0 + matrix.d * 0 + matrix.ty);
  const x1 = normalize(matrix.a * width + matrix.c * 0 + matrix.tx);
  const y1 = normalize(matrix.b * width + matrix.d * 0 + matrix.ty);
  const x2 = normalize(matrix.a * width + matrix.c * height + matrix.tx);
  const y2 = normalize(matrix.b * width + matrix.d * height + matrix.ty);
  const x3 = normalize(matrix.a * 0 + matrix.c * height + matrix.tx);
  const y3 = normalize(matrix.b * 0 + matrix.d * height + matrix.ty);
  if (
    !Number.isFinite(x0) ||
    !Number.isFinite(y0) ||
    !Number.isFinite(x1) ||
    !Number.isFinite(y1) ||
    !Number.isFinite(x2) ||
    !Number.isFinite(y2) ||
    !Number.isFinite(x3) ||
    !Number.isFinite(y3)
  ) {
    return null;
  }

  const x = Math.min(x0, x1, x2, x3);
  const y = Math.min(y0, y1, y2, y3);
  const maxX = Math.max(x0, x1, x2, x3);
  const maxY = Math.max(y0, y1, y2, y3);
  if (envelope) {
    if (x < envelope.minX) envelope.minX = x;
    if (y < envelope.minY) envelope.minY = y;
    if (maxX > envelope.maxX) envelope.maxX = maxX;
    if (maxY > envelope.maxY) envelope.maxY = maxY;
  }
  return { x, y, width: maxX - x, height: maxY - y };
}

/** Map a direction or translation vector, intentionally ignoring translation. */
export function mapAffineVector(matrix: Affine2D, vector: Point): Point {
  return {
    x: normalize(matrix.a * vector.x + matrix.c * vector.y),
    y: normalize(matrix.b * vector.x + matrix.d * vector.y),
  };
}

/** Return the inverse of a non-singular affine transform. */
export function invertAffine(matrix: Affine2D): Affine2D {
  const determinant = matrix.a * matrix.d - matrix.b * matrix.c;
  if (Math.abs(determinant) < SINGULAR_DETERMINANT_EPSILON) {
    throw new Error('invertAffine: matrix is singular');
  }
  const inverseA = matrix.d / determinant;
  const inverseB = -matrix.b / determinant;
  const inverseC = -matrix.c / determinant;
  const inverseD = matrix.a / determinant;
  return {
    a: normalize(inverseA),
    b: normalize(inverseB),
    c: normalize(inverseC),
    d: normalize(inverseD),
    tx: normalize(-(inverseA * matrix.tx + inverseC * matrix.ty)),
    ty: normalize(-(inverseB * matrix.tx + inverseD * matrix.ty)),
  };
}

/** Internal synchronous ownership; public scalar geometry stays unchanged. */
export function withAncestorAffineReuse<T>(
  calculate: () => T,
  options?: { readonly inheritScope: boolean },
): T {
  // Rendering boundaries can share an enclosing calculation without replacing
  // its custom projector or disposing its owner. Independent scopes stay default.
  if (options?.inheritScope && readAncestorAffineProjector() !== undefined)
    return calculate();
  // Pure local matrices stay internal: nodeWorldAffine only concatenates them
  // into a new result, with the original association and normalization order.
  return withAncestorAffineScope(
    transformAffine,
    () => {
      const previous = activeAncestorReplay;
      const scope = createCacheScope();
      activeAncestorReplay = {
        projector: readAncestorAffineProjector(),
        replay: new NativeAncestorReplay(scope),
      };
      try {
        return calculate();
      } finally {
        activeAncestorReplay = previous;
        scope.dispose();
      }
    },
    true,
  );
}
