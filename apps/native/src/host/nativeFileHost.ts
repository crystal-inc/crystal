import { convertFileSrc } from '@tauri-apps/api/core';
import { invoke } from './invokeCommand';
import { message, open, save } from '@tauri-apps/plugin-dialog';
import { readFile, writeFile } from '@tauri-apps/plugin-fs';
import { imageMimeFromFileName } from '@repo/shared';
import type {
  ClientHost,
  LocalFileReference,
  PickedFile,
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

function localFileReference(path: string): LocalFileReference {
  return {
    path,
    name: localFileName(path),
    previewUrl: convertFileSrc(path),
  };
}

function nativePickedFile(path: string, size?: number): PickedFile {
  const name = localFileName(path);
  let loaded: Promise<File> | undefined;
  return {
    name,
    ...(size === undefined ? {} : { size }),
    localReference: localFileReference(path),
    toFile() {
      loaded ??= readFile(path).then(
        (bytes) =>
          new File([bytes], name, { type: imageMimeFromFileName(name) }),
      );
      return loaded;
    },
  };
}

function nativePickedDirectory(path: string): PickedFile {
  return {
    kind: 'directory',
    name: localFileName(path),
    mediaType: 'inode/directory',
    localReference: { path, name: localFileName(path) },
    toFile: async () => {
      throw new Error('DIRECTORY_CONTEXT_ONLY');
    },
  };
}

type NativeFileEntry = {
  path: string;
  kind: 'file' | 'directory';
  size?: number;
};

function pickedNativeEntries(
  entries: readonly NativeFileEntry[],
): PickedFile[] {
  return entries.map(({ path, kind, size }) =>
    kind === 'directory'
      ? nativePickedDirectory(path)
      : nativePickedFile(path, size),
  );
}

export async function readNativeDroppedFiles(
  paths: readonly string[],
): Promise<readonly PickedFile[]> {
  if (!paths.length) return [];
  const entries = await invoke<NativeFileEntry[]>(
    'describe_dropped_file_entries',
    { paths },
  );
  return pickedNativeEntries(entries);
}

export async function readNativeClipboardFiles(): Promise<
  readonly PickedFile[]
> {
  const entries = await invoke<NativeFileEntry[]>(
    'read_clipboard_file_entries',
  );
  return pickedNativeEntries(entries);
}

// The standard desktop dialog has separate file and directory modes.
// Give both a route without treating arbitrary text as filesystem input.
async function chooseAttachmentKind(): Promise<
  'file' | 'directory' | undefined
> {
  const buttons = { yes: 'Files', no: 'Folders', cancel: 'Cancel' };
  const choice = await message('What would you like to attach?', { buttons });
  if (choice === buttons.yes || choice === 'Yes') return 'file';
  if (choice === buttons.no || choice === 'No') return 'directory';
  return undefined;
}

export type AttachmentPicker = 'combined' | 'separate' | 'files';

async function pickFiles(
  request: PickFilesRequest,
  mixedPicker: AttachmentPicker,
): Promise<PickFilesResult> {
  try {
    if (request.kind === 'file-or-directory' && mixedPicker === 'combined') {
      const entries = await invoke<NativeFileEntry[] | null>(
        'pick_file_entries',
        {
          multiple: request.selection === 'multiple',
        },
      );
      const [first, ...rest] = pickedNativeEntries(entries ?? []);
      if (!first) return { status: 'cancelled' };
      return { status: 'selected', files: [first, ...rest] };
    }
    let kind = request.kind;
    if (kind === 'file-or-directory' && mixedPicker === 'separate') {
      kind = await chooseAttachmentKind();
      if (!kind) return { status: 'cancelled' };
    }
    const selected = await open({
      multiple: request.selection === 'multiple',
      directory: kind === 'directory',
      ...(kind !== 'directory' && request.filters?.length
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
    const picked =
      kind === 'directory' ? nativePickedDirectory : nativePickedFile;
    return {
      status: 'selected',
      files: [picked(first), ...rest.map(picked)],
    };
  } catch (error) {
    console.error('Native file selection failed', error);
    return { status: 'failed', code: 'system', retryable: true };
  }
}

/**
 * The type a save dialog offers. The dialog itself completes a name typed
 * without an ending, before it asks about replacing a file; an ending added to
 * its answer would name a file nobody agreed to replace and the app may not write.
 */
function savedFileType(
  filename: string,
): { name: string; extensions: string[] }[] {
  const extension = /\.([^.]+)$/.exec(filename)?.[1];
  return extension ? [{ name: extension, extensions: [extension] }] : [];
}

export function createNativeFileHost(
  mixedPicker: AttachmentPicker = 'files',
): Pick<ClientHost['files'], 'pickFiles' | 'save'> {
  return {
    pickFiles: (request) => pickFiles(request, mixedPicker),
    async save(data, filename) {
      try {
        const path = await save({
          defaultPath: filename,
          filters: savedFileType(filename),
        });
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
