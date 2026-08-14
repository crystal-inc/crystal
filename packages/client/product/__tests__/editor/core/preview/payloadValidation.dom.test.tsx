import { describe, it, expect } from 'vitest';
import { LocalScene } from '@repo/engine/scene';
import type { SceneGraphLike } from '@repo/engine/scene';
import { installPreviewConsumer } from '@/features/editor/core/preview/installPreviewConsumer';
import { ComponentRegistry } from '@repo/workspace';

describe('installPreviewConsumer payload validation', () => {
  it('does not throw on non-array ops', () => {
    const subscribers = new Map<
      string,
      (uid: string, key: string, payload: unknown) => void
    >();
    const presence = {
      subscribeKeyed: (pattern: string, cb: never) => {
        subscribers.set(pattern, cb);
        return () => subscribers.delete(pattern);
      },
    } as never;
    const mainScene = {
      getNode: () => undefined,
      getChildIds: () => [],
      getChildEntries: () => [],
      getDescendants: () => [],
      getRootIds: () => [],
    } as unknown as SceneGraphLike;
    const sceneGraph = {
      ...mainScene,
      subscribeStructure: () => () => {},
      subscribeNode: () => () => {},
    } as never;
    const localScene = new LocalScene(mainScene);

    installPreviewConsumer({
      presence,
      sceneGraph,
      localScene,
      pageId: 'page',
      components: new ComponentRegistry(),
      signal: new AbortController().signal,
      keyPattern: 'ai/preview/*',
    });

    const cb = subscribers.get('ai/preview/*')!;
    // Various malformed payloads — none should throw
    expect(() =>
      cb('local', 'ai/preview/run-1', {
        experimentId: 'x',
        ops: 'not an array',
      }),
    ).not.toThrow();
    expect(() =>
      cb('local', 'ai/preview/run-1', { experimentId: 'x', ops: 42 }),
    ).not.toThrow();
    expect(() =>
      cb('local', 'ai/preview/run-1', { experimentId: 'x' }),
    ).not.toThrow();
    expect(() =>
      cb('local', 'ai/preview/run-1', { experimentId: 'x', ops: { foo: 1 } }),
    ).not.toThrow();
    // None of these should produce ghosts.
    expect(localScene.size().ghosts).toBe(0);
  });
});
