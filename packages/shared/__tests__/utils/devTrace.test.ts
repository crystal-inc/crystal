import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  DEV_TRACE_CHANNELS,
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
  it('exposes the exact ordered runtime channel registry', () => {
    expect(Object.isFrozen(DEV_TRACE_CHANNELS)).toBe(true);
    expect(DEV_TRACE_CHANNELS).toEqual([
      'absorb',
      'action-queue',
      'atomic',
      'atomic-context',
      'autocomplete',
      'bootstrap',
      'canvas-output',
      'cleanup',
      'code-project',
      'creation',
      'current-doc',
      'delta-serializer',
      'design-agent',
      'interaction',
      'live-draft',
      'live-edit',
      'local-scene',
      'mutation-context',
      'node-live-edit',
      'node-projection',
      'pointer',
      'properties-panel',
      'scene-geometry',
      'scene-graph',
      'state-provider',
      'workspace',
      'workspace-actions',
      'workspace-runner',
    ]);
  });

  it('is inert until the development trace store is installed', () => {
    const details = vi.fn(() => ({ pointerId: 1 }));

    devTrace('creation.pointer-down', details);

    expect(details).not.toHaveBeenCalled();
    expect(getDevTraceStore()).toBeNull();
    expect(devTraceId('create')).toBe('create-inactive');
    expect(devTraceObjectId({}, 'graph')).toBe('graph-inactive');
  });

  it('installs idempotently, disposes, and can be reinstalled', () => {
    const firstStore = installDevTrace();
    dispose = firstStore.dispose;

    expect(installDevTrace()).toBe(firstStore);
    expect(firstStore.droppedEntries).toBe(0);
    firstStore.dispose();
    expect(getDevTraceStore()).toBeNull();

    const secondStore = installDevTrace();
    dispose = secondStore.dispose;
    expect(secondStore).not.toBe(firstStore);
    expect(secondStore.droppedEntries).toBe(0);
  });

  it('exposes the configured immutable installation id', () => {
    const store = installDevTrace({ installationId: 'product-dev-install' });
    dispose = store.dispose;

    expect(store.installationId).toBe('product-dev-install');
    expect(() => {
      (store as { installationId: string }).installationId = 'changed';
    }).toThrow();
  });

  it('records immutable ordered entries and publishes subscribers', () => {
    const store = installDevTrace();
    dispose = store.dispose;
    const received: DevTraceEntry[] = [];
    const unsubscribe = store.subscribe((entry) => received.push(entry));

    devTrace('creation.pointer-down', { pointerId: 7 });
    devTrace('workspace.run.opened', { label: 'Create rectangle' });
    unsubscribe();
    devTrace('workspace.run.closed', { label: 'Move rectangle' });

    expect(getDevTraceStore()).toBe(store);
    expect(store.entries.map((entry) => entry.event)).toEqual([
      'creation.pointer-down',
      'workspace.run.opened',
      'workspace.run.closed',
    ]);
    expect(received.map((entry) => entry.event)).toEqual([
      'creation.pointer-down',
      'workspace.run.opened',
    ]);
    expect(Object.isFrozen(store.entries[0])).toBe(true);
    expect(Object.isFrozen(store.entries[0]!.details)).toBe(true);
  });

  it('captures all registered channels and filters only dumped output', () => {
    const store = installDevTrace();
    dispose = store.dispose;
    devTrace('creation.pointer-down');
    devTrace('workspace.run.opened');

    expect(store.entries.map((entry) => entry.event)).toEqual([
      'creation.pointer-down',
      'workspace.run.opened',
    ]);
    expect(
      JSON.parse(store.dump({ channels: ['workspace'] })).map(
        (entry: DevTraceEntry) => entry.event,
      ),
    ).toEqual(['workspace.run.opened']);
  });

  it('evicts old entries from bounded history and tracks dropped entries', () => {
    const store = installDevTrace({ capacity: 2 });
    dispose = store.dispose;

    devTrace('creation.first');
    devTrace('creation.second');
    devTrace('creation.third');

    expect(store.entries.map((entry) => entry.event)).toEqual([
      'creation.second',
      'creation.third',
    ]);
    expect(store.droppedEntries).toBe(1);

    store.clear();
    expect(store.entries).toEqual([]);
    expect(store.droppedEntries).toBe(0);
  });

  it('exposes a cached frozen history snapshot that runtime callers cannot mutate', () => {
    const store = installDevTrace({ capacity: 2 });
    dispose = store.dispose;
    devTrace('creation.first');
    devTrace('creation.second');
    devTrace('creation.third');
    const snapshot = store.entries;
    const mutableSnapshot = snapshot as DevTraceEntry[];

    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(store.entries).toBe(snapshot);
    expect(() => mutableSnapshot.reverse()).toThrow();
    expect(() => mutableSnapshot.splice(0, 1)).toThrow();
    expect(() => mutableSnapshot.push(snapshot[0]!)).toThrow();
    expect(store.entries).toBe(snapshot);
    expect(store.entries.map((entry) => entry.event)).toEqual([
      'creation.second',
      'creation.third',
    ]);
    expect(store.droppedEntries).toBe(1);

    devTrace('creation.fourth');

    expect(store.entries).not.toBe(snapshot);
    expect(Object.isFrozen(store.entries)).toBe(true);
    expect(store.entries.map((entry) => entry.event)).toEqual([
      'creation.third',
      'creation.fourth',
    ]);
    expect(store.droppedEntries).toBe(2);
  });

  it('normalizes trace capacity to a finite positive integer', () => {
    for (const [requestedCapacity, expectedCapacity] of [
      [Number.NaN, 4_000],
      [Number.POSITIVE_INFINITY, 4_000],
      [0, 1],
      [-3, 1],
      [2.9, 2],
    ]) {
      const store = installDevTrace({ capacity: requestedCapacity });

      expect(store.capacity).toBe(expectedCapacity);
      store.dispose();
    }
  });

  it('stores nested errors as immutable snapshots', () => {
    const store = installDevTrace();
    dispose = store.dispose;
    const error = new Error('original failure');

    devTrace('creation.failed', { error });

    const snapshot = store.entries[0]!.details.error as {
      message: string;
    };
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(() => {
      snapshot.message = 'mutated snapshot';
    }).toThrow();
    error.message = 'mutated source';

    expect(store.entries[0]!.details.error).toMatchObject({
      message: 'original failure',
    });
    expect(JSON.parse(store.dump())[0].details.error).toMatchObject({
      message: 'original failure',
    });
  });

  it('rejects forged unknown prefixes without evaluating details or notifying', () => {
    const store = installDevTrace();
    dispose = store.dispose;
    const details = vi.fn(() => ({ value: 'ignored' }));
    const listener = vi.fn();
    store.subscribe(listener);

    devTrace('unregistered-channel.event' as never, details);

    expect(details).not.toHaveBeenCalled();
    expect(listener).not.toHaveBeenCalled();
    expect(store.entries).toEqual([]);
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
