import { describe, it, expect, vi } from 'vitest';
import { Container } from 'pixi.js';
import { installPreviewConsumer } from '../../../src/features/ai-preview/installPreviewConsumer';

describe('installPreviewConsumer payload validation', () => {
  it('does not throw on non-array ops', () => {
    const subscribers = new Map<string, (uid: string, key: string, payload: unknown) => void>();
    const presence = {
      subscribeKeyed: (pattern: string, cb: never) => { subscribers.set(pattern, cb); return () => subscribers.delete(pattern); },
    } as never;
    const sceneGraph = { getNode: () => undefined, subscribeStructure: () => () => {}, subscribeNode: () => () => {} } as never;
    const renderer = { getPageContainer: () => new Container(), getShape: () => undefined, getPixiApp: () => null } as never;
    const selectionHandler = { setHitTestExclusion: vi.fn() } as never;
    installPreviewConsumer({ presence, renderer, selectionHandler, sceneGraph, pageId: 'p', signal: new AbortController().signal });
    const cb = subscribers.get('ai/preview/*')!;
    // Various malformed payloads — none should throw
    expect(() => cb('local', 'ai/preview/run-1', { experimentId: 'x', ops: 'not an array' })).not.toThrow();
    expect(() => cb('local', 'ai/preview/run-1', { experimentId: 'x', ops: 42 })).not.toThrow();
    expect(() => cb('local', 'ai/preview/run-1', { experimentId: 'x' })).not.toThrow();
    expect(() => cb('local', 'ai/preview/run-1', { experimentId: 'x', ops: { foo: 1 } })).not.toThrow();
  });
});
