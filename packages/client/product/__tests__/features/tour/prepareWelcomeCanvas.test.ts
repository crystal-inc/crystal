import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  prepareWelcomeCanvas,
  releaseWelcomeCanvas,
} from '@/features/tour/starter/prepareWelcomeCanvas';

const build = vi.hoisted(() => ({
  images: vi.fn<() => Promise<Record<string, Uint8Array>>>(),
}));
vi.mock('@/features/tour/starter/welcomeImages', () => ({
  loadWelcomeImages: build.images,
}));
vi.mock('@/features/tour/starter/welcomeCanvas', () => ({
  welcomeCanvasFile: () => new File(['canvas'], 'Welcome.crystal'),
}));

beforeEach(() => {
  releaseWelcomeCanvas();
  build.images.mockReset().mockResolvedValue({});
});

describe('prepareWelcomeCanvas', () => {
  it('builds the file once until it is released', async () => {
    const first = await prepareWelcomeCanvas();
    expect(await prepareWelcomeCanvas()).toBe(first);
    expect(build.images).toHaveBeenCalledOnce();

    releaseWelcomeCanvas();
    expect(await prepareWelcomeCanvas()).not.toBe(first);
    expect(build.images).toHaveBeenCalledTimes(2);
  });

  it('tries again after a failed build', async () => {
    build.images.mockRejectedValueOnce(new Error('offline'));
    await expect(prepareWelcomeCanvas()).rejects.toThrow('offline');
    await expect(prepareWelcomeCanvas()).resolves.toBeInstanceOf(File);
  });

  it('keeps a build started after a release when an older one fails late', async () => {
    let failOld!: (error: Error) => void;
    build.images.mockReturnValueOnce(
      new Promise((_, reject) => (failOld = reject)),
    );
    const old = prepareWelcomeCanvas();
    releaseWelcomeCanvas();
    const fresh = prepareWelcomeCanvas();
    failOld(new Error('offline'));
    await expect(old).rejects.toThrow('offline');
    expect(prepareWelcomeCanvas()).toBe(fresh);
  });
});
