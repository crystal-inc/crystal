import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { createHeadlessDocument } from '@repo/engine/headless';
import { createNode } from '@repo/engine/nodes';

describe('createHeadlessDocument', () => {
  it('creates an empty live graph and variable store', () => {
    const document = createHeadlessDocument();

    expect(document.disposed).toBe(false);
    expect(document.graph.getAllNodes()).toHaveLength(0);
    expect(document.variables.getSets()).toHaveLength(0);

    document.dispose();
  });

  it('shares one Y.Doc between graph and variables', () => {
    const document = createHeadlessDocument();
    const listener = vi.fn();
    document.variables.subscribe(listener);

    document.graph.batchUpdate(() => {
      document.variables.addSet({ id: 'set', name: 'Set', variables: {} });
      expect(listener).not.toHaveBeenCalled();
    });

    expect(listener).toHaveBeenCalledOnce();
    document.dispose();
  });

  it('uses a neutral headless transaction origin', () => {
    const origins: unknown[] = [];
    const originalTransact = Y.Doc.prototype.transact;
    const transactSpy = vi
      .spyOn(Y.Doc.prototype, 'transact')
      .mockImplementation(function (this: Y.Doc, fn, origin) {
        origins.push(origin);
        return originalTransact.call(this, fn, origin);
      });
    const document = createHeadlessDocument();

    try {
      document.graph.addNode({ ...createNode('rect'), id: 'rect' });
      expect(origins).toContainEqual({ kind: 'headless' });
    } finally {
      document.dispose();
      transactSpy.mockRestore();
    }
  });

  it('disposes idempotently and rejects graph and variable writes', () => {
    const document = createHeadlessDocument();

    document.dispose();
    expect(document.disposed).toBe(true);
    expect(() => document.dispose()).not.toThrow();
    expect(() => document.graph.addNode({ ...createNode('rect'), id: 'late' })).toThrow(
      /headless document.*disposed/i,
    );
    expect(() =>
      document.variables.addSet({ id: 'late', name: 'Late', variables: {} }),
    ).toThrow(/headless document.*disposed/i);
  });
});
