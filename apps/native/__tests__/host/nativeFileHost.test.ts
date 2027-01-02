import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNativeFileHost } from '../../src/host/nativeFileHost';

const ports = vi.hoisted(() => ({
  invoke: vi.fn(),
  message: vi.fn(),
  open: vi.fn(),
  save: vi.fn(),
  readFile: vi.fn(),
  writeFile: vi.fn(),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({
  message: ports.message,
  open: ports.open,
  save: ports.save,
}));
vi.mock('@tauri-apps/plugin-fs', () => ({
  readFile: ports.readFile,
  writeFile: ports.writeFile,
}));
vi.mock('@tauri-apps/api/core', () => ({
  convertFileSrc: (path: string) =>
    `asset://localhost/${encodeURIComponent(path)}`,
}));
vi.mock('../../src/host/invokeCommand', () => ({ invoke: ports.invoke }));

let directory: string;
beforeEach(async () => {
  vi.resetAllMocks();
  directory = await mkdtemp(join(tmpdir(), 'crystal-file-host-'));
  ports.readFile.mockImplementation(
    async (path: string) => new Uint8Array(await readFile(path)),
  );
  ports.writeFile.mockImplementation(writeFile);
});
afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe('native files without desktop automation', () => {
  it('round-trips a real .crystal archive and retains imported bytes after source removal', async () => {
    const fixture = fileURLToPath(
      new URL(
        '../../../../testing/e2e/fixtures/documents/round-trip.crystal',
        import.meta.url,
      ),
    );
    const original = new Uint8Array(await readFile(fixture));
    const source = join(directory, 'round-trip.crystal');
    const destination = join(directory, 'exported.crystal');
    await writeFile(source, original);
    ports.open.mockResolvedValue(source);
    ports.save.mockResolvedValue(destination);
    const files = createNativeFileHost();
    const picked = await files.pickFiles({ selection: 'single' });
    expect(picked.status).toBe('selected');
    if (picked.status !== 'selected') throw Error('No selected file');
    const file = await picked.files[0].toFile();
    expect(file.name).toBe('round-trip.crystal');
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(original);
    expect(await files.save(file, file.name)).toBe('saved');
    expect(new Uint8Array(await readFile(destination))).toEqual(original);
    expect(new Uint8Array(await readFile(source))).toEqual(original);

    await rm(source);
    const retained = await picked.files[0].toFile();
    expect(retained).toBe(file);
    expect(new Uint8Array(await retained.arrayBuffer())).toEqual(original);
    expect(ports.readFile).toHaveBeenCalledOnce();
  });

  it('selects directories as path context without reading bytes or providing a preview', async () => {
    ports.open.mockResolvedValue(directory);
    const result = await createNativeFileHost().pickFiles({
      kind: 'directory',
      selection: 'single',
    });
    expect(ports.open).toHaveBeenCalledWith({
      multiple: false,
      directory: true,
    });
    if (result.status !== 'selected') throw Error('No selected directory');
    expect(result.files[0]).toMatchObject({
      kind: 'directory',
      mediaType: 'inode/directory',
      localReference: { path: directory },
    });
    expect(result.files[0].localReference).not.toHaveProperty('previewUrl');
    await expect(result.files[0].toFile()).rejects.toThrow(
      'DIRECTORY_CONTEXT_ONLY',
    );
    expect(ports.readFile).not.toHaveBeenCalled();
    ports.open.mockResolvedValue(null);
    expect(
      await createNativeFileHost().pickFiles({
        kind: 'directory',
        selection: 'single',
      }),
    ).toEqual({ status: 'cancelled' });
  });

  it('keeps folder selection and cancellation in separate desktop dialogs', async () => {
    const host = createNativeFileHost('separate');
    const request = {
      kind: 'file-or-directory',
      selection: 'multiple',
    } as const;
    ports.message
      .mockResolvedValueOnce('Cancel')
      .mockResolvedValueOnce('Folders');
    expect(await host.pickFiles(request)).toEqual({ status: 'cancelled' });
    expect(ports.open).not.toHaveBeenCalled();
    ports.open.mockResolvedValue([directory]);
    const result = await host.pickFiles(request);
    expect(ports.open).toHaveBeenCalledWith({
      directory: true,
      multiple: true,
    });
    expect(result).toMatchObject({
      status: 'selected',
      files: [{ kind: 'directory', localReference: { path: directory } }],
    });
  });

  it('selects mixed files and folders and preserves picker cancellation and errors', async () => {
    ports.invoke.mockResolvedValue([
      { path: '/chosen/photo.png', kind: 'file' },
      { path: '/chosen/references.png', kind: 'directory' },
    ]);
    const host = createNativeFileHost('combined');
    const result = await host.pickFiles({
      kind: 'file-or-directory',
      selection: 'multiple',
    });
    expect(ports.invoke).toHaveBeenCalledWith('pick_file_entries', {
      multiple: true,
    });
    expect(ports.open).not.toHaveBeenCalled();
    if (result.status !== 'selected') throw Error('No selected entries');
    expect(result.files[0].localReference).toHaveProperty('previewUrl');
    expect(result.files[1]).toMatchObject({
      kind: 'directory',
      mediaType: 'inode/directory',
      localReference: { path: '/chosen/references.png' },
    });
    expect(result.files[1].localReference).not.toHaveProperty('previewUrl');
    await expect(result.files[1].toFile()).rejects.toThrow(
      'DIRECTORY_CONTEXT_ONLY',
    );
    expect(ports.readFile).not.toHaveBeenCalled();

    ports.invoke.mockClear();
    ports.invoke.mockResolvedValue(null);
    expect(
      await host.pickFiles({
        kind: 'file-or-directory',
        selection: 'multiple',
      }),
    ).toEqual({ status: 'cancelled' });
    expect(ports.invoke).toHaveBeenLastCalledWith('pick_file_entries', {
      multiple: true,
    });
    ports.invoke.mockRejectedValue(Error('picker unavailable'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(
      await host.pickFiles({ kind: 'file-or-directory', selection: 'single' }),
    ).toEqual({ status: 'failed', code: 'system', retryable: true });
    expect(ports.invoke).toHaveBeenLastCalledWith('pick_file_entries', {
      multiple: false,
    });
  });

  it('keeps file attachments available when the native platform has no mixed picker', async () => {
    const path = join(directory, 'attachment.txt');
    ports.open.mockResolvedValue([path]);
    const result = await createNativeFileHost().pickFiles({
      kind: 'file-or-directory',
      selection: 'multiple',
    });

    expect(ports.invoke).not.toHaveBeenCalled();
    expect(ports.open).toHaveBeenCalledWith({
      multiple: true,
      directory: false,
    });
    expect(result).toMatchObject({
      status: 'selected',
      files: [{ name: 'attachment.txt', localReference: { path } }],
    });
  });

  it('acknowledges export only after the actual filesystem write completes', async () => {
    const destination = join(directory, 'pending.crystal');
    const bytes = new Uint8Array([0, 255, 128, 1]);
    ports.save.mockResolvedValue(destination);
    let release!: () => void;
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    ports.writeFile.mockImplementation(
      async (path: string, data: Uint8Array) => {
        await barrier;
        await writeFile(path, data);
      },
    );
    let acknowledged = false;
    const saving = createNativeFileHost()
      .save(bytes, 'pending.crystal')
      .then((result) => {
        acknowledged = true;
        return result;
      });
    await vi.waitFor(() => expect(ports.writeFile).toHaveBeenCalledOnce());
    expect(acknowledged).toBe(false);
    await expect(readFile(destination)).rejects.toMatchObject({
      code: 'ENOENT',
    });
    release();
    expect(await saving).toBe('saved');
    expect(new Uint8Array(await readFile(destination))).toEqual(bytes);
  });

  it('gives a name typed without an ending the ending of the suggested name', async () => {
    // As the system dialog does: it completes a typed name only to a type it was told.
    ports.save.mockImplementation(
      async (options: { filters?: { extensions: string[] }[] }) => {
        const [type] = options.filters ?? [];
        const ending = type ? `.${type.extensions[0]}` : '';
        return join(directory, `Homepage v1${ending}`);
      },
    );
    const files = createNativeFileHost();

    for (const name of ['Untitled.crystal', 'tokens.crystal.json', 'notes'])
      expect(await files.save(name, name)).toBe('saved');

    expect((await readdir(directory)).sort()).toEqual([
      'Homepage v1',
      'Homepage v1.crystal',
      'Homepage v1.json',
    ]);
  });

  it('reports cancellation and write failure without reporting a file saved', async () => {
    ports.open.mockResolvedValue(null);
    ports.save.mockResolvedValue(null);
    const files = createNativeFileHost();
    expect(await files.pickFiles({ selection: 'single' })).toEqual({
      status: 'cancelled',
    });
    expect(await files.save(new Uint8Array([1]), 'cancelled.crystal')).toBe(
      'cancelled',
    );
    expect(ports.readFile).not.toHaveBeenCalled();
    expect(ports.writeFile).not.toHaveBeenCalled();

    ports.save.mockResolvedValue(join(directory, 'full.crystal'));
    ports.writeFile.mockRejectedValue(
      Object.assign(Error('disk full'), { code: 'ENOSPC' }),
    );
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await files.save(new Uint8Array([1]), 'full.crystal')).toBe(
      'failed',
    );
    expect(ports.writeFile).toHaveBeenCalledOnce();
  });

  it('retains both selected files and reports a real missing source', async () => {
    const available = join(directory, 'exists.crystal');
    const missing = join(directory, 'missing.crystal');
    await writeFile(available, 'Zażółć');
    ports.open.mockResolvedValue([available, missing]);
    const result = await createNativeFileHost().pickFiles({
      selection: 'multiple',
    });
    if (result.status !== 'selected') throw Error('No selected files');
    expect(result.files.map((file) => file.name)).toEqual([
      'exists.crystal',
      'missing.crystal',
    ]);
    expect(await (await result.files[0].toFile()).text()).toBe('Zażółć');
    await expect(result.files[1].toFile()).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });
});
