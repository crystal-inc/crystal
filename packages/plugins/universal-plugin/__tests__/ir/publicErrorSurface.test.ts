import { describe, it, expect } from 'vitest';
// The public entry — a consumer only ever imports from here.
import { InvalidConfigFieldError } from '../../src/index';
import * as publicSurface from '../../src/index';
// The INTERNAL routing point — build the throwing case directly (routeSetOp is
// deliberately NOT part of the public surface; see the assertion at the bottom).
import { routeSetOp } from '../../src/ir/route';
import { nodeId } from '../../src/ir/operation';

describe('InvalidConfigFieldError is a catchable public error', () => {
  it('is importable from the package public entry', () => {
    expect(typeof InvalidConfigFieldError).toBe('function');
  });

  it('is the exact class routeSetOp throws on an unmapped config field', () => {
    // An unmapped field has no capability-descriptor row → routeSetOp throws.
    // The thrown instance must be the SAME class exported publicly, so a
    // consumer can `instanceof`-catch it after `backend.commit(ops)`.
    let caught: unknown;
    try {
      routeSetOp('zzz', nodeId('n1'), 1);
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(InvalidConfigFieldError);
    expect((caught as InvalidConfigFieldError).field).toBe('zzz');
  });

  it('does NOT leak routeSetOp onto the public barrel (kept internal by Task 4)', () => {
    // Only the typed error is public — the routing function stays internal.
    expect('routeSetOp' in publicSurface).toBe(false);
  });
});
