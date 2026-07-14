import { describe, it, expect } from 'vitest';
import { createImage } from '../../../src/frontends/runtime/image';
import { makeFakeImageRegistryPort } from './_fakeSideChannels';

describe('createImage (R5 neutral capability)', () => {
  it('create(bytes) registers via the port and returns a hashed handle', async () => {
    const port = makeFakeImageRegistryPort();
    const image = createImage(port);
    const bytes = new Uint8Array([1, 2, 3, 4]);

    const handle = await image.create(bytes);

    expect(typeof handle.hash).toBe('string');
    expect(port.store.get(handle.hash)).toBe(bytes);
  });

  it('create → getBytesAsync round-trips the bytes', async () => {
    const port = makeFakeImageRegistryPort();
    const image = createImage(port);
    const bytes = new Uint8Array([9, 8, 7]);

    const handle = await image.create(bytes);

    expect(await handle.getBytesAsync()).toEqual(bytes);
  });

  it('getByHash returns a lazy handle whose getBytesAsync resolves the stored bytes', async () => {
    const port = makeFakeImageRegistryPort();
    const image = createImage(port);
    const bytes = new Uint8Array([5, 5, 5]);
    const { hash } = await image.create(bytes);

    const handle = image.getByHash(hash);

    expect(handle).not.toBeNull();
    expect(handle!.hash).toBe(hash);
    expect(await handle!.getBytesAsync()).toEqual(bytes);
  });

  it('getByHash for an unknown hash resolves null bytes (never throws)', async () => {
    const port = makeFakeImageRegistryPort();
    const image = createImage(port);

    const handle = image.getByHash('sha-does-not-exist');

    expect(await handle!.getBytesAsync()).toBeNull();
  });
});
