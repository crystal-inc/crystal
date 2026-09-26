import { WorkspaceTesting } from '@repo/workspace/testing';

/** Binary resource fixture; preparation is excluded from upload timing. */
export async function createResumableSyncFixture(
  fixtureMiB: 1 | 3 | 10 | 127,
  workspaceId: string,
): Promise<Uint8Array> {
  const document = await WorkspaceTesting.open({ workspaceId });
  try {
    // Leave room for the workspace roots and Yjs framing below the named limit.
    // Keep the large body out of visible text so measuring the uploader does not
    // accidentally measure layout of a 127 MiB document title.
    const body = new Uint8Array(fixtureMiB * 1024 * 1024 - 4096);
    for (let offset = 0; offset < body.length; offset += 1) {
      body[offset] = (offset * 31 + (offset >>> 8)) & 255;
    }
    document.addImage('task8-unreferenced-binary-resource', body);
    const bytes = document.captureSnapshot().update;
    if (bytes.byteLength > fixtureMiB * 1024 * 1024) {
      throw new Error('Fixture framing exceeded its reserved byte budget');
    }
    return bytes;
  } finally {
    await document.destroy();
  }
}
