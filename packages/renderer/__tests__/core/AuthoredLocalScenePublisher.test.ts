import { expect, it } from 'vitest';
import { LocalScene } from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { createAuthoredLocalScenePublisher } from '../../src/core/AuthoredLocalScenePublisher';
import type {
  AuthoredScenePreview,
  PresenceProvider,
} from '../../src/core/PresenceProvider';

function recordingPresence() {
  const frames: Array<AuthoredScenePreview | null> = [];
  const presence: PresenceProvider = {
    getLocalPresence: () => null,
    setLocalPresence: () => {},
    getRemotePresences: () => new Map(),
    subscribe: () => () => {},
    setLocalKey: () => {},
    setSharedKey: () => {},
    getKeyedPresences: () => new Map(),
    subscribeKeyed: () => () => {},
    publishLocalScenePreview: (frame) => {
      frames.push(frame);
    },
  };
  return { frames, presence };
}

it('replaces only authored sparse fields, batches publication and removes empty replacements', () => {
  const { frames, presence } = recordingPresence();
  const graph = createStandaloneSceneGraph();
  const node = createTestNode('rect');
  graph.addNode(node);
  const local = new LocalScene(graph);
  local
    .forOwner('other')
    .overrideNode(node.id, { appearance: { opacity: 0.3 } });
  const scene = createAuthoredLocalScenePublisher(presence, 'authored').wrap(
    local.forOwner('author'),
  );
  scene.overrideNode(node.id, { transform: { width: 100, height: 90 } });
  scene.batch(() => {
    scene.replaceOverride(node.id, { transform: { width: 120 } });
    scene.replaceOverride(node.id, { transform: { width: 130 } });
  });
  expect(frames).toHaveLength(2);
  expect(frames.at(-1)?.overrides.get(node.id)).toEqual({
    transform: { width: 130 },
  });
  expect(scene.getEffectiveNode(node.id)?.components.transform.height).toBe(
    node.components.transform.height,
  );
  expect(scene.getEffectiveNode(node.id)?.components.appearance.opacity).toBe(
    0.3,
  );
  scene.replaceOverride(node.id, {});
  expect(frames.at(-1)).toBeNull();
  expect(scene.getEffectiveNode(node.id)?.components.transform.width).toBe(
    node.components.transform.width,
  );
});

it('does not republish unchanged authored previews when releasing absent claims', () => {
  const { frames, presence } = recordingPresence();
  const graph = createStandaloneSceneGraph();
  const node = createTestNode('rect');
  const untouched = createTestNode('rect');
  graph.addNode(node);
  graph.addNode(untouched);
  const local = new LocalScene(graph);
  const scene = createAuthoredLocalScenePublisher(presence, 'authored').wrap(
    local.forOwner('author'),
  );
  scene.overrideNode(node.id, { appearance: { opacity: 0.4 } });
  expect(frames).toHaveLength(1);
  scene.batch(() => {
    for (let i = 0; i < 300; i++) {
      scene.releaseOverride(untouched.id);
      scene.releaseReparent(untouched.id);
      scene.releaseReorder(untouched.id);
    }
  });
  expect(frames).toHaveLength(1);
  scene.releaseOverride(node.id);
  expect(frames).toHaveLength(2);
  expect(frames.at(-1)).toBeNull();
  scene.releaseOverride(node.id);
  expect(frames).toHaveLength(2);
});

it('publishes nested batches once and still rejects released capabilities', () => {
  const { frames, presence } = recordingPresence();
  const graph = createStandaloneSceneGraph();
  const node = createTestNode('rect');
  graph.addNode(node);
  const scene = createAuthoredLocalScenePublisher(presence, 'authored').wrap(
    new LocalScene(graph).forOwner('author'),
  );
  scene.batch(() => {
    scene.overrideNode(node.id, { appearance: { opacity: 0.4 } });
    scene.batch(() =>
      scene.overrideNode(node.id, { transform: { width: 130 } }),
    );
    expect(frames).toHaveLength(0);
  });
  expect(frames).toHaveLength(1);
  expect(frames[0]?.overrides.get(node.id)).toEqual({
    appearance: { opacity: 0.4 },
    transform: { width: 130 },
  });
  scene.clear();
  expect(frames).toHaveLength(2);
  expect(frames[1]).toBeNull();
  expect(() => scene.releaseOverride(node.id)).toThrow();
  expect(() => scene.releaseReparent(node.id)).toThrow();
  expect(() => scene.releaseReorder(node.id)).toThrow();
  expect(frames).toHaveLength(2);
});
