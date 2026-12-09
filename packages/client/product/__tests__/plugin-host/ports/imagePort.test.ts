import { describe, it, expect, beforeEach } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import type { ImageRegistryPort } from '@crystal/universal-plugin/session';
import { computeImageHash } from '@repo/shared';
import { createImagePort } from '@/features/plugin-host/core/ports/imagePort';
import { ImageConversionError } from '@/shared/images/convertImage';
import {
  HEIC_BYTES,
  gifHeader,
  pngHeader,
} from '@test/shared/images/_imageBytes';

describe('imagePort — over the WorkspaceDoc image registry', () => {
  let doc: WorkspaceDoc;
  let port: ImageRegistryPort;

  beforeEach(async () => {
    doc = await WorkspaceTesting.open({
      workspaceId: `img-${crypto.randomUUID()}`,
    });
    port = createImagePort(doc);
  });

  it('add(bytes) writes to the registry and get(hash) round-trips', async () => {
    const bytes = pngHeader(20, 10);
    const { hash } = await port.add(bytes);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);

    // Round-trips through the port …
    expect(await port.get(hash)).toEqual(bytes);
    // … and lands in the doc's registry under that hash.
    expect(doc.getImage(hash)).toEqual(bytes);
  });

  it('same bytes → same hash (content-addressed dedup)', async () => {
    const a = await port.add(gifHeader(9, 8));
    const b = await port.add(gifHeader(9, 8));
    expect(a.hash).toBe(b.hash);

    // Different bytes → a different hash.
    const c = await port.add(gifHeader(9, 7));
    expect(c.hash).not.toBe(a.hash);
  });

  it('add(bytes) refuses an image no decoder here reads, adding nothing', async () => {
    await expect(port.add(HEIC_BYTES)).rejects.toBeInstanceOf(
      ImageConversionError,
    );
    expect(doc.getImage(computeImageHash(HEIC_BYTES))).toBeFalsy();
  });

  it('get(unknown hash) resolves null', async () => {
    expect(
      await port.get('0000000000000000000000000000000000000000'),
    ).toBeNull();
  });
});
