import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNativeFileHost } from '../../src/host/nativeFileHost';

const ports = vi.hoisted(() => ({
  invoke: vi.fn(),
  open: vi.fn(),
  save: vi.fn(),
  readFile: vi.fn(),
  writeFile: vi.fn(),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({
  open: ports.open,
  save: ports.save,
}));
vi.mock('@tauri-apps/plugin-fs', () => ({
  readFile: ports.readFile,
  writeFile: ports.writeFile,
}));
vi.mock('@tauri-apps/api/core', () => ({
  invoke: ports.invoke,
  convertFileSrc: (path: string) =>
    `asset://localhost/${encodeURIComponent(path)}`,
}));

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
  it('round-trips a real .crystal archive through the native file port and disk', async () => {
    const source = fileURLToPath(
      new URL(
        '../../../../testing/e2e/fixtures/documents/round-trip.crystal',
        import.meta.url,
      ),
    );
    const original = new Uint8Array(await readFile(source));
    const destination = join(directory, 'round-trip.crystal');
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

  it('selects files and folders together without materializing folder contents', async () => {
    ports.invoke.mockResolvedValue([
      { path: '/chosen/photo.png', kind: 'file' },
      { path: '/chosen/references.png', kind: 'directory' },
    ]);
    const result = await createNativeFileHost(true).pickFiles({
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
  });

  it('preserves cancellation and errors from the mixed picker', async () => {
    const host = createNativeFileHost(true);
    ports.invoke.mockResolvedValue(null);
    expect(
      await host.pickFiles({
        kind: 'file-or-directory',
        selection: 'multiple',
      }),
    ).toEqual({ status: 'cancelled' });
    ports.invoke.mockRejectedValue(Error('picker unavailable'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(
      await host.pickFiles({ kind: 'file-or-directory', selection: 'single' }),
    ).toEqual({ status: 'failed', code: 'system', retryable: true });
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

  it('keeps an imported body stable after its source is removed', async () => {
    const source = join(directory, 'source.crystal');
    const bytes = new Uint8Array([0, 255, 3]);
    await writeFile(source, bytes);
    ports.open.mockResolvedValue(source);
    const selected = await createNativeFileHost().pickFiles({
      selection: 'single',
    });
    if (selected.status !== 'selected') throw Error('No selected file');
    const before = await selected.files[0].toFile();
    await rm(source);
    const after = await selected.files[0].toFile();
    expect(after).toBe(before);
    expect(new Uint8Array(await after.arrayBuffer())).toEqual(bytes);
    expect(ports.readFile).toHaveBeenCalledOnce();
  });

  it('does not write or report success when file selection is cancelled', async () => {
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
  });

  it('reports failed export when disk write fails', async () => {
    ports.save.mockResolvedValue(join(directory, 'full.crystal'));
    ports.writeFile.mockRejectedValue(
      Object.assign(Error('disk full'), { code: 'ENOSPC' }),
    );
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(
      await createNativeFileHost().save(new Uint8Array([1]), 'full.crystal'),
    ).toBe('failed');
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

describe('native project directories', () => {
  it('selects one directory without materializing its files', async () => {
    ports.open.mockResolvedValue(directory);
    const selected = await createNativeFileHost().pickDirectory!();
    expect(selected).toEqual({ status: 'selected', directory });
    expect(ports.open).toHaveBeenCalledWith({
      directory: true,
      multiple: false,
    });
    expect(ports.readFile).not.toHaveBeenCalled();
  });
  it('returns cancellation without a directory or file reads', async () => {
    ports.open.mockResolvedValue(null);
    expect(await createNativeFileHost().pickDirectory!()).toEqual({
      status: 'cancelled',
    });
    expect(ports.readFile).not.toHaveBeenCalled();
  });
});
