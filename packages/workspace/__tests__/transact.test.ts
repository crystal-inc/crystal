import { describe, it, expect } from 'vitest';
import * as Y from 'yjs';
import { transact, MIGRATION_ORIGIN } from '../src/transact';

describe('transact', () => {
  it('runs fn inside a Y.Doc transaction and records origin', () => {
    const ydoc = new Y.Doc();
    const origin = { label: 'test' };
    let capturedOrigin: unknown;

    ydoc.on('afterTransaction', (tr) => {
      capturedOrigin = tr.origin;
    });

    transact(ydoc, origin, () => {
      ydoc.getMap('m').set('k', 1);
    });

    expect(capturedOrigin).toBe(origin);
    expect(ydoc.getMap('m').get('k')).toBe(1);
  });

  it('nested transact flattens into outer transaction', () => {
    const ydoc = new Y.Doc();
    const origin = Symbol('outer');
    let transactionCount = 0;

    ydoc.on('afterTransaction', () => {
      transactionCount++;
    });

    transact(ydoc, origin, () => {
      ydoc.getMap('m').set('a', 1);
      transact(ydoc, origin, () => {
        ydoc.getMap('m').set('b', 2);
      });
    });

    // Yjs flattens nested transacts: only ONE commit.
    expect(transactionCount).toBe(1);
    expect(ydoc.getMap('m').get('a')).toBe(1);
    expect(ydoc.getMap('m').get('b')).toBe(2);
  });

  it('MIGRATION_ORIGIN is a distinct symbol', () => {
    expect(typeof MIGRATION_ORIGIN).toBe('symbol');
    expect(MIGRATION_ORIGIN).toBe(MIGRATION_ORIGIN);
    expect(MIGRATION_ORIGIN).not.toBe(Symbol('migration'));
  });
});
