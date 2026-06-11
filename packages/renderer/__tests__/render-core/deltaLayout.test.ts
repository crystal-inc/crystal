import { describe, it, expect } from 'vitest';
import {
  DELTA_MAGIC_LE,
  DELTA_VERSION,
  HEADER_SIZE,
  RECORD_TAG_SIZE,
  UPSERT_SIZE,
  REMOVE_SIZE,
  OFFSETS,
  UPSERT_FLAGS,
} from '../../src/render-core/generated/deltaLayout';

describe('delta layout v1', () => {
  it('has stable layout constants', () => {
    // 'GLZD' as bytes [0x47,0x4C,0x5A,0x44] read little-endian as a u32:
    expect(DELTA_MAGIC_LE).toBe(0x445a4c47);
    expect(DELTA_VERSION).toBe(1);
    expect(HEADER_SIZE).toBe(12);
    expect(RECORD_TAG_SIZE).toBe(4);
    expect(UPSERT_SIZE).toBe(56);
    expect(REMOVE_SIZE).toBe(4);
    expect(OFFSETS.x).toBe(12);
    expect(OFFSETS.fillRgba).toBe(36);
    expect(OFFSETS.cornerRadius).toBe(40);
  });

  it('pins the upsert flag-mask bit layout', () => {
    expect(UPSERT_FLAGS.VISIBLE).toBe(0x01);
    expect(UPSERT_FLAGS.CLIP_CONTENT).toBe(0x02);
  });
});
