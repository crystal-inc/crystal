import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import {
  chmod,
  link,
  lstat,
  mkdir,
  open,
  opendir,
  rm,
  unlink,
} from 'node:fs/promises';
import { join, resolve } from 'node:path';

type ImageMediaType = 'image/png' | 'image/jpeg' | 'image/webp';
/** A file an artifact store keeps: an image, or an exported SVG or PDF. */
export type ArtifactMediaType =
  | ImageMediaType
  | 'image/svg+xml'
  | 'application/pdf';
type ArtifactFile<T extends ArtifactMediaType> = {
  mediaType: T;
  base64: string;
};
type Artifact<T extends ArtifactMediaType> = {
  path: string;
  mediaType: T;
  sha256: string;
};
const retentionMilliseconds = 7 * 24 * 60 * 60 * 1000;
const maximumBytes = 64 * 1024 * 1024;
const extensions: Readonly<Record<ArtifactMediaType, string>> = {
  'image/png': 'png',
  'image/jpeg': 'jpeg',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
  'application/pdf': 'pdf',
};
const IMAGE_MEDIA_TYPES: ReadonlySet<string> = new Set<ImageMediaType>([
  'image/png',
  'image/jpeg',
  'image/webp',
]);

function decodeArtifact(file: ArtifactFile<ArtifactMediaType>): Buffer {
  const { base64 } = file;
  if (!Object.hasOwn(extensions, file.mediaType)) {
    throw new Error('Unsupported artifact media type');
  }
  if (
    !base64 ||
    base64.length > Math.ceil(maximumBytes / 3) * 4 ||
    /[^A-Za-z0-9+/=]/.test(base64)
  ) {
    throw new Error(
      'Invalid artifact data: expected nonempty base64, at most 64 MiB',
    );
  }
  const bytes = Buffer.from(base64, 'base64');
  const canonical = bytes.toString('base64');
  if (
    bytes.length > maximumBytes ||
    (base64 !== canonical && base64 !== canonical.replace(/=+$/, ''))
  ) {
    throw new Error(
      'Invalid artifact data: expected canonical base64, at most 64 MiB',
    );
  }
  return bytes;
}

function sha256(bytes: string | Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

async function privateDirectory(directory: string): Promise<void> {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const info = await lstat(directory);
  if (!info.isDirectory() || info.isSymbolicLink()) {
    throw new Error('Image artifact directory must be a real directory');
  }
  await chmod(directory, 0o700);
}

async function cleanExpiredArtifacts(root: string): Promise<void> {
  const cutoffDay = new Date(Date.now() - retentionMilliseconds)
    .toISOString()
    .slice(0, 10);
  let entriesRemaining = 64;
  let generationsRemaining = 2;
  const generations = await opendir(root);
  for await (const generation of generations) {
    if (--entriesRemaining < 0 || generationsRemaining === 0) break;
    if (
      !generation.isDirectory() ||
      !/^\d{4}-\d{2}-\d{2}$/.test(generation.name) ||
      generation.name >= cutoffDay
    )
      continue;
    --generationsRemaining;
    await rm(join(root, generation.name), { recursive: true, force: true });
  }
}

/** {@link createFileArtifacts} for images only: a put of any other media type is refused. */
export function createImageArtifacts(directory: string) {
  const files = createFileArtifacts(directory);
  return {
    put(
      image: ArtifactFile<ImageMediaType>,
      options: { scope: string; signal?: AbortSignal },
    ): Promise<Artifact<ImageMediaType>> {
      if (!IMAGE_MEDIA_TYPES.has(image.mediaType))
        return Promise.reject(new Error('Unsupported image media type'));
      return files.put(image, options);
    },
  };
}

/**
 * A Node-only, content-addressed store of files (images, exported SVGs and PDFs).
 * Scope names never become path segments.
 * Paths are stable within a UTC day; reusing a file on a later day publishes
 * a new immutable generation. Returned files live for at least seven days.
 * The first valid put starts background cleanup of at most 64 root entries and
 * two expired day generations without awaiting recursive deletion. It never
 * scans or deletes current files,
 * so concurrent puts cannot race expiry. Further store instances continue
 * cleanup because expired generations are removed, including their directories.
 */
export function createFileArtifacts(directory: string) {
  const root = resolve(directory);
  let ready: Promise<void> | undefined;
  function initialize(): Promise<void> {
    ready ??= privateDirectory(root).then(() => {
      void cleanExpiredArtifacts(root).catch(() => undefined);
    });
    return ready;
  }
  return {
    async put<T extends ArtifactMediaType>(
      image: ArtifactFile<T>,
      options: { scope: string; signal?: AbortSignal },
    ): Promise<Artifact<T>> {
      options.signal?.throwIfAborted();
      const bytes = decodeArtifact(image);
      const digest = sha256(bytes);
      await initialize();
      options.signal?.throwIfAborted();
      const generation = new Date(Date.now()).toISOString().slice(0, 10);
      const generationDirectory = join(root, generation);
      const scopeDirectory = join(generationDirectory, sha256(options.scope));
      await privateDirectory(generationDirectory);
      await privateDirectory(scopeDirectory);
      const path = join(
        scopeDirectory,
        `${digest}.${extensions[image.mediaType]}`,
      );
      const temporaryPath = join(scopeDirectory, `${randomUUID()}.tmp`);
      const file = await open(
        temporaryPath,
        constants.O_CREAT |
          constants.O_EXCL |
          constants.O_WRONLY |
          constants.O_NOFOLLOW,
        0o600,
      );
      try {
        await file.writeFile(bytes, { signal: options.signal });
        await file.close();
        options.signal?.throwIfAborted();
        try {
          await link(temporaryPath, path);
        } catch (error) {
          if (
            !(
              error instanceof Error &&
              'code' in error &&
              error.code === 'EEXIST'
            )
          )
            throw error;
        }
        const published = await open(
          path,
          constants.O_RDONLY | constants.O_NOFOLLOW,
        );
        try {
          const info = await published.stat();
          if (
            !info.isFile() ||
            info.size !== bytes.length ||
            sha256(await published.readFile()) !== digest
          ) {
            throw new Error('Image artifact has unexpected contents');
          }
          await published.chmod(0o600);
        } finally {
          await published.close();
        }
        options.signal?.throwIfAborted();
        return { path, mediaType: image.mediaType, sha256: digest };
      } finally {
        await file.close();
        await unlink(temporaryPath);
      }
    },
  };
}
