import { describe, it, expect } from 'vitest';
import { AtomicError } from '../src/atomic/AtomicError';

describe('AtomicError', () => {
  it('carries label, cause, and rolledBack flag', () => {
    const cause = new Error('inner');
    const err = new AtomicError('Toggle layout', cause, true);
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe('AtomicError');
    expect(err.label).toBe('Toggle layout');
    expect(err.cause).toBe(cause);
    expect(err.rolledBack).toBe(true);
    expect(err.message).toContain('Toggle layout');
    expect(err.message).toContain('rolled back');
    expect(err.message).toContain('inner');
  });

  it('formats non-Error causes via String coercion', () => {
    const err = new AtomicError('X', 'string-cause', false);
    expect(err.cause).toBe('string-cause');
    expect(err.rolledBack).toBe(false);
    expect(err.message).toContain('string-cause');
    expect(err.message).not.toContain('rolled back');
  });

  it('snapshots cleanup failures as immutable diagnostic evidence', () => {
    const cleanupFailure = new Error('rollback hook failed');
    const cleanupErrors = [cleanupFailure];
    const err = new AtomicError(
      'X',
      new Error('primary'),
      false,
      cleanupErrors,
    );

    cleanupErrors.length = 0;

    expect(err.cleanupErrors).toEqual([cleanupFailure]);
    expect(Object.isFrozen(err.cleanupErrors)).toBe(true);
  });
});
