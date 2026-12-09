import { describe, expect, it } from 'vitest';
import { WorkspaceDoc } from '@repo/workspace';
import { loadScene } from '../src/scene/loadScene';
import {
  SCENE_MANIFEST,
  type SceneManifestEntry,
} from '../src/scene/sceneManifest';

/**
 * The hash-mismatch guard is the only thing standing between an unverified scene and a
 * measurement. Deliberately its OWN test file: vitest's per-file module isolation gives this
 * file a FRESH, empty `verifiedSceneCache` for `mixed-1506` — without that, this test's
 * mutated manifest entry could be masked by `loadScene.test.ts`'s own already-verified result
 * and never exercise the mismatch path.
 */
describe('loadScene — hash mismatch', () => {
  it('throws before any node reaches the caller document, naming the scene id, both hashes, and the re-bless command', async () => {
    const sceneId = 'mixed-1506';
    // `SCENE_MANIFEST` is typed `Readonly` (so ordinary callers can't write
    // it) but is not `Object.freeze`d — cast through `unknown` to mutate it
    // for this one test, and restore it in `finally` below.
    const manifest = SCENE_MANIFEST as unknown as Record<
      string,
      SceneManifestEntry
    >;
    const realEntry = manifest[sceneId]!;
    const wrongHash =
      'deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef';
    manifest[sceneId] = { ...realEntry, sha256: wrongHash };

    const doc = await WorkspaceDoc.createEphemeral({
      workspaceId: 'hash-mismatch-proof',
      workspaceName: 'hash-mismatch-proof',
      clientId: 1,
    });

    try {
      const beforeCount = doc.getPages()[0]!.sceneGraph.getAllNodes().size;
      expect(beforeCount).toBe(0);

      let caught: Error | undefined;
      try {
        await loadScene(doc, sceneId);
      } catch (error) {
        caught = error as Error;
      }

      expect(caught).toBeInstanceOf(Error);
      const message = caught!.message;
      expect(message).toContain(sceneId);
      expect(message).toContain(wrongHash);
      expect(message).toContain(realEntry.sha256);
      expect(message).toContain('pnpm --filter @repo/perf scenes:generate');

      // The guarantee that matters: nothing was written before the throw, not a partial replay.
      const afterCount = doc.getPages()[0]!.sceneGraph.getAllNodes().size;
      expect(afterCount).toBe(0);
    } finally {
      manifest[sceneId] = realEntry;
      await doc.destroy();
    }
  });
});
