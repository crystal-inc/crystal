import { createHash, randomUUID } from 'node:crypto';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { expect, it } from 'vitest';
import { createResumableSyncFixture } from '@test/fixtures/resumableSync';

// Fixture validation only. These are not browser/native release-proof results.
it.each([1, 3, 10, 127] as const)(
  'reopens the %i MiB binary fixture with the identical canonical bytes',
  async (fixtureMiB) => {
    const workspaceId = randomUUID();
    const bytes = await createResumableSyncFixture(fixtureMiB, workspaceId);
    expect(bytes.byteLength).toBeGreaterThanOrEqual(
      fixtureMiB * 1024 * 1024 - 4096,
    );
    expect(bytes.byteLength).toBeLessThanOrEqual(fixtureMiB * 1024 * 1024);
    const document = await WorkspaceTesting.openFromUpdate(
      { workspaceId },
      bytes,
    );
    try {
      const resource = document.getImage('task8-unreferenced-binary-resource');
      expect(resource?.byteLength).toBe(fixtureMiB * 1024 * 1024 - 4096);
      expect(resource?.[257]).toBe(32);
      expect(
        createHash('sha256')
          .update(document.captureSnapshot().update)
          .digest('hex'),
      ).toBe(createHash('sha256').update(bytes).digest('hex'));
    } finally {
      await document.destroy();
    }
  },
  60_000,
);
