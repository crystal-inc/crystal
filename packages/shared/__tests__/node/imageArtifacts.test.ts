import { mkdtemp, readFile, rm, stat, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createFileArtifacts,
  createImageArtifacts,
} from '../../src/node/imageArtifacts';

const png = {
  mediaType: 'image/png' as const,
  base64:
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aF5sAAAAASUVORK5CYII=',
};
const directories: string[] = [];
async function temporaryDirectory() {
  const directory = await mkdtemp(join(tmpdir(), 'crystal-image-artifacts-'));
  directories.push(directory);
  return directory;
}
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(
    directories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

describe('image artifacts', () => {
  it('keeps an exported PDF or SVG as a file, and an image store refuses them', async () => {
    const directory = await temporaryDirectory();
    const pdf = {
      mediaType: 'application/pdf' as const,
      base64: Buffer.from('%PDF-1.7\n').toString('base64'),
    };

    const artifact = await createFileArtifacts(join(directory, 'files')).put(
      pdf,
      { scope: 'export' },
    );

    expect(artifact.path).toMatch(/\.pdf$/);
    expect(await readFile(artifact.path, 'utf8')).toBe('%PDF-1.7\n');
    await expect(
      createImageArtifacts(join(directory, 'images')).put(pdf as never, {
        scope: 'export',
      }),
    ).rejects.toThrow(/Unsupported image media type/);
  });

  it('rejects malformed, empty and excessive image data before creating files', async () => {
    const directory = await temporaryDirectory();
    const store = createImageArtifacts(join(directory, 'images'));
    for (const base64 of [
      '',
      '%%%=',
      'A',
      'AB==',
      'aGVsbG8=garbage',
      'Y Q==',
      'A'.repeat(89_478_489),
    ]) {
      await expect(
        store.put({ ...png, base64 }, { scope: 'conversation' }),
      ).rejects.toThrow(/artifact data/i);
    }
    await expect(stat(join(directory, 'images'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });

  it('isolates untrusted scope names and preserves exact media type extensions', async () => {
    const directory = await temporaryDirectory();
    const store = createImageArtifacts(directory);
    const pngArtifact = await store.put(png, { scope: '../../outside/secret' });
    const otherScope = await store.put(png, { scope: 'other' });
    const sameScope = await createImageArtifacts(directory).put(png, {
      scope: '../../outside/secret',
    });
    expect(pngArtifact.path).toBe(sameScope.path);
    expect(pngArtifact.path).not.toBe(otherScope.path);
    expect(pngArtifact.path).not.toContain('outside');
    expect(pngArtifact.path.startsWith(`${directory}/`)).toBe(true);
    for (const mediaType of ['image/jpeg', 'image/webp'] as const) {
      const artifact = await store.put(
        { ...png, mediaType },
        { scope: 'other' },
      );
      expect(artifact.mediaType).toBe(mediaType);
      expect(
        artifact.path.endsWith(mediaType === 'image/jpeg' ? '.jpeg' : '.webp'),
      ).toBe(true);
      expect(await readFile(artifact.path)).toEqual(
        Buffer.from(png.base64, 'base64'),
      );
    }
  });

  it('does not follow or overwrite a substituted artifact symlink', async () => {
    const directory = await temporaryDirectory();
    const store = createImageArtifacts(directory);
    const artifact = await store.put(png, { scope: 'conversation' });
    const other = await store.put(
      { ...png, base64: 'aGVsbG8=' },
      { scope: 'other' },
    );
    await rm(artifact.path);
    await symlink(other.path, artifact.path);
    await expect(store.put(png, { scope: 'conversation' })).rejects.toThrow();
    expect(await readFile(other.path, 'utf8')).toBe('hello');
  });

  it('rejects cancellation before publication', async () => {
    const directory = await temporaryDirectory();
    const store = createImageArtifacts(join(directory, 'images'));
    const controller = new AbortController();
    const pending = store.put(png, {
      scope: 'conversation',
      signal: controller.signal,
    });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    const artifact = await store.put(png, { scope: 'conversation' });
    expect(await readFile(artifact.path)).toEqual(
      Buffer.from(png.base64, 'base64'),
    );
  });

  it('keeps stable daily files and expires old generations without deleting a fresh reused image', async () => {
    const clock = vi.spyOn(Date, 'now');
    clock.mockReturnValue(Date.parse('2026-11-02T12:00:00Z'));
    const directory = await temporaryDirectory();
    const store = createImageArtifacts(directory);
    const old = await store.put(png, { scope: 'active' });
    const sameDay = await createImageArtifacts(directory).put(png, {
      scope: 'active',
    });
    expect(sameDay.path).toBe(old.path);

    clock.mockReturnValue(Date.parse('2026-11-03T12:00:00Z'));
    const nextDay = await store.put(png, { scope: 'active' });
    expect(nextDay.path).not.toBe(old.path);
    expect(await readFile(old.path)).toEqual(Buffer.from(png.base64, 'base64'));

    clock.mockReturnValue(Date.parse('2026-11-10T12:00:00Z'));
    const fresh = await store.put(png, { scope: 'active' });
    await createImageArtifacts(directory).put(png, { scope: 'fresh' });
    await vi.waitFor(async () => {
      await expect(stat(old.path)).rejects.toMatchObject({ code: 'ENOENT' });
    });
    expect(await readFile(nextDay.path)).toEqual(
      Buffer.from(png.base64, 'base64'),
    );
    expect(await readFile(fresh.path)).toEqual(
      Buffer.from(png.base64, 'base64'),
    );
  });

  it('makes cleanup progress beyond 64 old scopes by expiring a whole generation', async () => {
    const clock = vi.spyOn(Date, 'now');
    clock.mockReturnValue(Date.parse('2026-11-02T12:00:00Z'));
    const directory = await temporaryDirectory();
    const store = createImageArtifacts(directory);
    const old = await Promise.all(
      Array.from({ length: 70 }, (_, index) =>
        store.put(png, { scope: `scope-${index}` }),
      ),
    );
    clock.mockReturnValue(Date.parse('2026-11-10T12:00:00Z'));
    const fresh = await createImageArtifacts(directory).put(png, {
      scope: 'scope-69',
    });
    await vi.waitFor(async () => {
      for (const artifact of old) {
        await expect(stat(artifact.path)).rejects.toMatchObject({
          code: 'ENOENT',
        });
      }
    });
    expect(await readFile(fresh.path)).toEqual(
      Buffer.from(png.base64, 'base64'),
    );
  });

  it('publishes complete readable private files and deduplicates simultaneous writes', async () => {
    const directory = await temporaryDirectory();
    const store = createImageArtifacts(join(directory, 'images'));
    const results = await Promise.all(
      Array.from({ length: 24 }, (_, index) =>
        (index % 2
          ? createImageArtifacts(join(directory, 'images'))
          : store
        ).put(png, { scope: 'conversation' }),
      ),
    );
    const first = results[0]!;

    expect(new Set(results.map((result) => result.path)).size).toBe(1);
    expect(isAbsolute(first.path)).toBe(true);
    expect(first.path.endsWith('.png')).toBe(true);
    expect(first.mediaType).toBe('image/png');
    expect(first.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(await readFile(first.path)).toEqual(
      Buffer.from(png.base64, 'base64'),
    );
    expect((await stat(first.path)).mode & 0o777).toBe(0o600);
    expect((await stat(join(first.path, '..'))).mode & 0o777).toBe(0o700);
  });
});
