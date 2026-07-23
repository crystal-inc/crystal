import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  devTrace,
  devTraceId,
  devTraceObjectId,
  getDevTraceStore,
  installDevTrace,
  type DevTraceEntry,
} from '../../src/utils/devTrace';

let dispose: (() => void) | null = null;

afterEach(() => {
  dispose?.();
  dispose = null;
  vi.restoreAllMocks();
});

describe('devTrace', () => {
  it('is inert until the development trace store is installed', () => {
    const listener = vi.fn();
    const details = vi.fn(() => ({ pointerId: 1 }));

    devTrace('creation.pointer-down', details);

    expect(listener).not.toHaveBeenCalled();
    expect(details).not.toHaveBeenCalled();
    expect(getDevTraceStore()).toBeNull();
    expect(devTraceId('create')).toBe('create-inactive');
    expect(devTraceObjectId({}, 'graph')).toBe('graph-inactive');
  });

  it('records immutable entries under the channel derived from the event name', () => {
    const store = installDevTrace();
    dispose = store.dispose;

    devTrace('creation.pointer-down', { pointerId: 7 });

    expect(getDevTraceStore()).toBe(store);
    expect(store.entries).toEqual([
      expect.objectContaining({
        sequence: 1,
        channel: 'creation',
        event: 'creation.pointer-down',
        details: { pointerId: 7 },
      }),
    ]);
    expect(Object.isFrozen(store.entries[0])).toBe(true);
    expect(Object.isFrozen(store.entries[0]!.details)).toBe(true);
  });

  it('publishes entries to subscribers and stops after unsubscribe', () => {
    const store = installDevTrace();
    dispose = store.dispose;
    const entries: DevTraceEntry[] = [];
    const unsubscribe = store.subscribe((entry) => entries.push(entry));

    devTrace('workspace.commit', { label: 'Create rectangle' });
    unsubscribe();
    devTrace('workspace.commit', { label: 'Move rectangle' });

    expect(entries.map((entry) => entry.details.label)).toEqual([
      'Create rectangle',
    ]);
  });

  it('filters capture by channel without changing call sites', () => {
    const store = installDevTrace({ channels: ['creation'] });
    dispose = store.dispose;
    const filteredDetails = vi.fn(() => ({ label: 'ignored' }));

    devTrace('workspace.commit', filteredDetails);
    devTrace('creation.pointer-up');

    expect(filteredDetails).not.toHaveBeenCalled();
    expect(store.entries.map((entry) => entry.event)).toEqual([
      'creation.pointer-up',
    ]);
  });

  it('exports either the complete trace or selected channels as JSON', () => {
    const store = installDevTrace();
    dispose = store.dispose;
    devTrace('creation.pointer-down');
    devTrace('workspace.commit');

    expect(
      JSON.parse(store.dump()).map((entry: DevTraceEntry) => entry.event),
    ).toEqual(['creation.pointer-down', 'workspace.commit']);
    expect(
      JSON.parse(store.dump({ channels: ['workspace'] })).map(
        (entry: DevTraceEntry) => entry.event,
      ),
    ).toEqual(['workspace.commit']);
  });

  it('keeps a bounded ring buffer', () => {
    const store = installDevTrace({ capacity: 2 });
    dispose = store.dispose;

    devTrace('test.first');
    devTrace('test.second');
    devTrace('test.third');

    expect(store.entries.map((entry) => entry.event)).toEqual([
      'test.second',
      'test.third',
    ]);
  });

  it('scopes object identities to one installed store lifecycle', () => {
    const sharedObject = {};
    const firstStore = installDevTrace();
    expect(devTraceObjectId(sharedObject, 'graph')).toBe('graph-1');
    firstStore.dispose();

    const secondStore = installDevTrace();
    dispose = secondStore.dispose;

    expect(devTraceObjectId(sharedObject, 'graph')).toBe('graph-1');
    expect(devTraceObjectId({}, 'graph')).toBe('graph-2');
  });
});
