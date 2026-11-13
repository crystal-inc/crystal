import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  canEncodeMp4,
  evenVideoSize,
  MP4_CODEC_CANDIDATES,
  padRgbaToEven,
  selectEncoderConfig,
  videoBitrate,
} from '@/features/editor/core/operations/export/video/encodeMp4';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('evenVideoSize', () => {
  it('rounds each side up to even', () => {
    expect(evenVideoSize(391, 845)).toEqual({ width: 392, height: 846 });
    expect(evenVideoSize(2, 4)).toEqual({ width: 2, height: 4 });
    expect(evenVideoSize(1, 1)).toEqual({ width: 2, height: 2 });
  });
});

describe('padRgbaToEven', () => {
  it('returns an even frame unchanged', () => {
    const rgba = new Uint8Array(2 * 2 * 4).fill(9);
    expect(padRgbaToEven(rgba, 2, 2)).toBe(rgba);
  });

  it('copies rows into an even buffer and leaves the pad transparent', () => {
    // 3 × 1: pixels R=1,2,3.
    const rgba = new Uint8Array([1, 0, 0, 255, 2, 0, 0, 255, 3, 0, 0, 255]);
    const padded = padRgbaToEven(rgba, 3, 1);
    expect(padded.length).toBe(4 * 2 * 4);
    expect([...padded.subarray(0, 12)]).toEqual([...rgba]);
    expect([...padded.subarray(12)]).toEqual(new Array(4 + 16).fill(0));
  });

  it('refuses a buffer that is not width·height·4 bytes', () => {
    expect(() => padRgbaToEven(new Uint8Array(5), 3, 1)).toThrow();
  });
});

describe('videoBitrate', () => {
  it('is w·h·fps·0.12 clamped to 2–40 Mbps', () => {
    expect(videoBitrate(1920, 1080, 30)).toBe(
      Math.round(1920 * 1080 * 30 * 0.12),
    );
    expect(videoBitrate(100, 100, 24)).toBe(2_000_000);
    expect(videoBitrate(3840, 3840, 60)).toBe(40_000_000);
  });
});

describe('selectEncoderConfig / canEncodeMp4', () => {
  it('is false when the host has no VideoEncoder', async () => {
    vi.stubGlobal('VideoEncoder', undefined);
    expect(await canEncodeMp4(100, 100, 30)).toBe(false);
    expect(await selectEncoderConfig(100, 100, 30)).toBeNull();
  });

  it('takes the first codec the host accepts, in order', async () => {
    const asked: string[] = [];
    vi.stubGlobal('VideoEncoder', {
      isConfigSupported: async (config: VideoEncoderConfig) => {
        asked.push(config.codec);
        return { supported: config.codec === MP4_CODEC_CANDIDATES[1] };
      },
    });
    const config = await selectEncoderConfig(392, 846, 30);
    expect(asked).toEqual([MP4_CODEC_CANDIDATES[0], MP4_CODEC_CANDIDATES[1]]);
    expect(config).toMatchObject({
      codec: 'avc1.4d0033',
      width: 392,
      height: 846,
      framerate: 30,
      bitrate: videoBitrate(392, 846, 30),
      avc: { format: 'avc' },
    });
    expect(await canEncodeMp4(392, 846, 30)).toBe(true);
  });

  it('is false when no config is accepted, or the check throws', async () => {
    vi.stubGlobal('VideoEncoder', {
      isConfigSupported: async () => ({ supported: false }),
    });
    expect(await canEncodeMp4(100, 100, 30)).toBe(false);
    vi.stubGlobal('VideoEncoder', {
      isConfigSupported: async () => {
        throw new TypeError('bad');
      },
    });
    expect(await canEncodeMp4(100, 100, 30)).toBe(false);
  });
});
