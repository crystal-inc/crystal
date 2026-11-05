import { convertFileSrc } from '@tauri-apps/api/core';
import { open, save } from '@tauri-apps/plugin-dialog';
import { readFile, writeFile } from '@tauri-apps/plugin-fs';
import type {
  ClientHost,
  LocalFileReference,
  PickedFile,
  PickDirectoryResult,
  PickFilesRequest,
  PickFilesResult,
} from '@repo/product/platform';

async function toBytes(data: Blob | Uint8Array | string): Promise<Uint8Array> {
  if (typeof data === 'string') return new TextEncoder().encode(data);
  if (data instanceof Blob) return new Uint8Array(await data.arrayBuffer());
  return data;
}

function localFileName(path: string): string {
  return path.split(/[/\\]/).at(-1) || path;
}

export function localFileReference(path: string): LocalFileReference {
  return {
    path,
    name: localFileName(path),
    previewUrl: convertFileSrc(path),
  };
}

export function nativePickedFile(path: string): PickedFile {
  const name = localFileName(path);
  let loaded: Promise<File> | undefined;
  return {
    name,
    localReference: localFileReference(path),
    toFile() {
      loaded ??= readFile(path).then((bytes) => new File([bytes], name));
      return loaded;
    },
  };
}

async function pickFiles(request: PickFilesRequest): Promise<PickFilesResult> {
  try {
    const selected = await open({
      multiple: request.selection === 'multiple',
      directory: false,
      ...(request.filters?.length
        ? {
            filters: request.filters.map((filter) => ({
              name: filter.label,
              extensions: [...filter.extensions],
            })),
          }
        : {}),
    });
    if (selected === null) return { status: 'cancelled' };

    const paths = Array.isArray(selected) ? selected : [selected];
    const [first, ...rest] = paths;
    if (!first) return { status: 'cancelled' };
    return {
      status: 'selected',
      files: [nativePickedFile(first), ...rest.map(nativePickedFile)],
    };
  } catch (error) {
    console.error('Native file selection failed', error);
    return { status: 'failed', code: 'system', retryable: true };
  }
}

export function createNativeFileHost(): Pick<
  ClientHost['files'],
  'pickFiles' | 'pickDirectory' | 'save'
> {
  return {
    pickFiles,
    async pickDirectory(): Promise<PickDirectoryResult> {
      try {
        const directory = await open({ directory: true, multiple: false });
        return typeof directory === 'string' && directory.length > 0
          ? { status: 'selected', directory }
          : { status: 'cancelled' };
      } catch {
        return { status: 'failed', code: 'system', retryable: true };
      }
    },
    async save(data, filename) {
      try {
        const path = await save({ defaultPath: filename });
        if (!path) return 'cancelled';
        await writeFile(path, await toBytes(data));
        return 'saved';
      } catch (error) {
        console.error('Native file save failed', error);
        return 'failed';
      }
    },
  };
}
