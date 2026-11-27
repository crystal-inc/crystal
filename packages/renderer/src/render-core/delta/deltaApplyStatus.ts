// packages/renderer/src/render-core/delta/deltaApplyStatus.ts
//
// The `apply_deltas` FFI status-code contract (render-core-audit P0 #19). NOT
// codegen'd (the delta WIRE layout is generated from `schema/delta-v2.json`
// into `generated/deltaLayoutV2.ts`; this is the SEPARATE, hand-mirrored
// mapping of the function's RETURN VALUE, which isn't part of that schema).
//
// Source of truth: `packages/render-core/src/scene/apply_delta_v2/error.rs`'s
// `DeltaError` enum (`code()` / `name()`). Keep this file in lockstep by hand
// if that enum ever grows a new variant — append at the next negative number,
// never renumber an existing one (the Rust doc comment carries the same rule).

/** `apply_deltas` applied the buffer successfully. */
export const DELTA_APPLY_OK = 0;

/**
 * The negative `apply_deltas` status codes, one per `DeltaError` variant —
 * mirrors `DeltaError::code()` in `apply_delta_v2.rs` exactly.
 */
export const DELTA_ERROR_CODE = {
  /** Magic bytes didn't match — almost always a build/deployment skew (a
   *  stale cached `.wasm` paired with a newer JS bundle, or vice versa). */
  MAGIC: -1,
  /** Wire version didn't match — the other half of the deployment-skew case. */
  VERSION: -2,
  /** Record tag carried an unknown op byte. */
  UNKNOWN_OP: -3,
  /** A body carried an enum byte outside the known set. */
  UNKNOWN_KIND: -4,
  /** The buffer was shorter than a declared length somewhere. */
  TRUNCATED: -5,
  /** A REORDER's id list wasn't set-equal to the parent's current children. */
  BAD_REORDER: -6,
  /** A record's declared `bodyLen` disagreed with its actually-parsed length. */
  BODY_LEN_MISMATCH: -7,
  /** An UPSERT's `parent` would have closed a parent-link cycle. */
  PARENT_CYCLE: -8,
  /** A RADIAL record or its kind/section combination was invalid. */
  INVALID_GEOMETRY: -10,
  /** POSITION referenced no live receiver node; requires a bulk recovery. */
  MISSING_POSITION_NODE: -11,
} as const;

/**
 * Reserved sentinel from the `apply_deltas` wasm export ITSELF (not a
 * `DeltaError` variant) — the Rust core wasn't initialized (`init_gl` never
 * ran or failed). Kept out of `DELTA_ERROR_CODE` because it identifies a
 * different failure class ("nothing to apply to" vs "buffer rejected").
 */
export const DELTA_APPLY_UNINITIALIZED = -9;

/** code → human-readable variant name, for logging. Mirrors `DeltaError::name()`. */
const CODE_NAMES: Readonly<Record<number, string>> = {
  [DELTA_ERROR_CODE.MAGIC]: 'Magic',
  [DELTA_ERROR_CODE.VERSION]: 'Version',
  [DELTA_ERROR_CODE.UNKNOWN_OP]: 'UnknownOp',
  [DELTA_ERROR_CODE.UNKNOWN_KIND]: 'UnknownKind',
  [DELTA_ERROR_CODE.TRUNCATED]: 'Truncated',
  [DELTA_ERROR_CODE.BAD_REORDER]: 'BadReorder',
  [DELTA_ERROR_CODE.BODY_LEN_MISMATCH]: 'BodyLenMismatch',
  [DELTA_ERROR_CODE.PARENT_CYCLE]: 'ParentCycle',
  [DELTA_ERROR_CODE.INVALID_GEOMETRY]: 'InvalidGeometry',
  [DELTA_ERROR_CODE.MISSING_POSITION_NODE]: 'MissingPositionNode',
  [DELTA_APPLY_UNINITIALIZED]: 'Uninitialized',
};

/** Human-readable name for an `apply_deltas` status code, for logging. */
export function deltaApplyStatusName(code: number): string {
  return CODE_NAMES[code] ?? `Unknown(${code})`;
}

/**
 * `true` for the two codes that mean "the wasm binary and the JS bundle
 * disagree on the wire format" — a deployment skew no amount of re-syncing
 * (re-BULK) can fix, since EVERY buffer this session will fail the same way.
 * The only recovery is a page reload that pulls a consistent bundle.
 */
export function isDeploymentSkewStatus(code: number): boolean {
  return code === DELTA_ERROR_CODE.MAGIC || code === DELTA_ERROR_CODE.VERSION;
}
