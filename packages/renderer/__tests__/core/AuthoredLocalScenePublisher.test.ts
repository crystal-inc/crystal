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

it('replaces only authored sparse fields, batches publication and removes empty replacements', () => {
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
