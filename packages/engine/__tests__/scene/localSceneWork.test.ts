import { describe, expect, it } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '../../src/nodes/factory';
import { LocalScene } from '../../src/scene/LocalScene';
import { createLocalSceneWorkRecorder } from '../../src/scene/localSceneWork';

function fixture(count: number) {
  const graph = createStandaloneSceneGraph();
  const scene = new LocalScene(graph);
  const owner = scene.forOwner('preview');
  const ghosts = Array.from({ length: count }, () => createNode('rect'));
  owner.batch(() => {
    for (const ghost of ghosts) owner.addGhost(ghost, null);
  });
  return { graph, scene, ghosts };
}

describe('LocalScene work recording', () => {
  it.each([1, 32])(
    'counts actual preparation and discovery for %i ghosts',
    (count) => {
      const { graph, scene, ghosts } = fixture(count);
      const recorder = createLocalSceneWorkRecorder(scene);
      try {
        const read = () => {
          expect(scene.getEffectiveChildEntries(null)).toHaveLength(count);
          for (const ghost of ghosts) {
            expect(scene.getEffectiveChildEntries(ghost.id)).toEqual([]);
          }
        };
        LocalScene.withIndexedChildren(scene, read);
        expect(recorder.snapshot()).toEqual({
          ghostChildCandidateVisits: count,
          ghostChildIndexVisits: count,
        });
        recorder.reset();
        read();
        // Same children, but the fallback inspects every ghost for every parent.
        expect(recorder.snapshot()).toEqual({
          ghostChildCandidateVisits: count * (count + 1),
          ghostChildIndexVisits: 0,
        });
      } finally {
        recorder.dispose();
        scene.clearAll();
        graph.destroy();
      }
    },
  );

  it('keeps readers and scenes independent across reset, disposal and reacquisition', () => {
    const first = fixture(2);
    const second = fixture(3);
    const a = createLocalSceneWorkRecorder(first.scene);
    const b = createLocalSceneWorkRecorder(first.scene);
    const c = createLocalSceneWorkRecorder(second.scene);
    try {
      first.scene.getEffectiveChildEntries(null);
      const detached = a.snapshot();
      a.reset();
      first.scene.getEffectiveChildEntries(null);
      expect(detached.ghostChildCandidateVisits).toBe(2);
      expect(a.snapshot().ghostChildCandidateVisits).toBe(2);
      expect(b.snapshot().ghostChildCandidateVisits).toBe(4);
      expect(c.snapshot().ghostChildCandidateVisits).toBe(0);
      a.dispose();
      a.dispose();
      first.scene.getEffectiveChildEntries(null);
      expect(b.snapshot().ghostChildCandidateVisits).toBe(6);
      b.dispose();
      first.scene.getEffectiveChildEntries(null);
      const replacement = createLocalSceneWorkRecorder(first.scene);
      try {
        expect(replacement.snapshot().ghostChildCandidateVisits).toBe(0);
        first.scene.getEffectiveChildEntries(null);
        expect(replacement.snapshot().ghostChildCandidateVisits).toBe(2);
        expect(a.snapshot().ghostChildCandidateVisits).toBe(0);
        expect(b.snapshot().ghostChildCandidateVisits).toBe(0);
      } finally {
        replacement.dispose();
      }
    } finally {
      a.dispose();
      b.dispose();
      c.dispose();
      first.scene.clearAll();
      second.scene.clearAll();
      first.graph.destroy();
      second.graph.destroy();
    }
  });
});
