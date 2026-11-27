// packages/renderer/__tests__/render-core/delta/deltaApplyStatus.test.ts
import { describe, it, expect } from 'vitest';
import {
  DELTA_APPLY_OK,
  DELTA_APPLY_UNINITIALIZED,
  DELTA_ERROR_CODE,
  deltaApplyStatusName,
  isDeploymentSkewStatus,
} from '../../../src/render-core/delta/deltaApplyStatus';

// Pins the render-core-audit P0 #19 status-code mapping — MUST stay in
// lockstep with `DeltaError::code()` / `DeltaError::name()` in
// `packages/render-core/src/scene/apply_delta_v2/error.rs`. A change on either side
// without the other is a silent cross-language drift this test exists to catch
// (the Rust side documents the same fixed numbers in the enum's doc comment).

describe('deltaApplyStatus', () => {
  it('OK is 0', () => {
    expect(DELTA_APPLY_OK).toBe(0);
  });

  it('mirrors the fixed DeltaError → code mapping', () => {
    expect(DELTA_ERROR_CODE.MAGIC).toBe(-1);
    expect(DELTA_ERROR_CODE.VERSION).toBe(-2);
    expect(DELTA_ERROR_CODE.UNKNOWN_OP).toBe(-3);
    expect(DELTA_ERROR_CODE.UNKNOWN_KIND).toBe(-4);
    expect(DELTA_ERROR_CODE.TRUNCATED).toBe(-5);
    expect(DELTA_ERROR_CODE.BAD_REORDER).toBe(-6);
    expect(DELTA_ERROR_CODE.BODY_LEN_MISMATCH).toBe(-7);
    expect(DELTA_ERROR_CODE.PARENT_CYCLE).toBe(-8);
    expect(DELTA_ERROR_CODE.INVALID_GEOMETRY).toBe(-10);
    expect(DELTA_ERROR_CODE.MISSING_POSITION_NODE).toBe(-11);
  });

  it('the uninitialized-core sentinel is reserved outside the DeltaError range', () => {
    expect(DELTA_APPLY_UNINITIALIZED).toBe(-9);
    expect(Object.values(DELTA_ERROR_CODE)).not.toContain(
      DELTA_APPLY_UNINITIALIZED,
    );
  });

  it('deltaApplyStatusName resolves every known code to its variant name', () => {
    expect(deltaApplyStatusName(DELTA_ERROR_CODE.MAGIC)).toBe('Magic');
    expect(deltaApplyStatusName(DELTA_ERROR_CODE.VERSION)).toBe('Version');
    expect(deltaApplyStatusName(DELTA_ERROR_CODE.UNKNOWN_OP)).toBe('UnknownOp');
    expect(deltaApplyStatusName(DELTA_ERROR_CODE.UNKNOWN_KIND)).toBe(
      'UnknownKind',
    );
    expect(deltaApplyStatusName(DELTA_ERROR_CODE.TRUNCATED)).toBe('Truncated');
    expect(deltaApplyStatusName(DELTA_ERROR_CODE.BAD_REORDER)).toBe(
      'BadReorder',
    );
    expect(deltaApplyStatusName(DELTA_ERROR_CODE.BODY_LEN_MISMATCH)).toBe(
      'BodyLenMismatch',
    );
    expect(deltaApplyStatusName(DELTA_ERROR_CODE.PARENT_CYCLE)).toBe(
      'ParentCycle',
    );
    expect(deltaApplyStatusName(DELTA_ERROR_CODE.INVALID_GEOMETRY)).toBe(
      'InvalidGeometry',
    );
    expect(deltaApplyStatusName(DELTA_ERROR_CODE.MISSING_POSITION_NODE)).toBe(
      'MissingPositionNode',
    );
    expect(deltaApplyStatusName(DELTA_APPLY_UNINITIALIZED)).toBe(
      'Uninitialized',
    );
  });

  it('deltaApplyStatusName degrades gracefully for an unknown code', () => {
    expect(deltaApplyStatusName(-42)).toBe('Unknown(-42)');
  });

  it('isDeploymentSkewStatus is true ONLY for Magic and Version', () => {
    expect(isDeploymentSkewStatus(DELTA_ERROR_CODE.MAGIC)).toBe(true);
    expect(isDeploymentSkewStatus(DELTA_ERROR_CODE.VERSION)).toBe(true);
    for (const code of [
      DELTA_ERROR_CODE.UNKNOWN_OP,
      DELTA_ERROR_CODE.UNKNOWN_KIND,
      DELTA_ERROR_CODE.TRUNCATED,
      DELTA_ERROR_CODE.BAD_REORDER,
      DELTA_ERROR_CODE.BODY_LEN_MISMATCH,
      DELTA_ERROR_CODE.PARENT_CYCLE,
      DELTA_ERROR_CODE.INVALID_GEOMETRY,
      DELTA_ERROR_CODE.MISSING_POSITION_NODE,
      DELTA_APPLY_UNINITIALIZED,
      DELTA_APPLY_OK,
    ]) {
      expect(isDeploymentSkewStatus(code)).toBe(false);
    }
  });
});
