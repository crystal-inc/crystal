import { describe, it, expect } from 'vitest';
import {
  HEADER_SIZE,
  DELTA_V2_VERSION,
  RECORD_TAG_V2_SIZE,
  UPSERT_CORE_SIZE,
  CORE_OFFSETS,
  KINDS_V2,
  PAINT_TYPES,
  EFFECT_TYPES,
  BLEND_MODES,
  SECTION_BITS,
  CORE_FLAGS,
  STROKE_POSITIONS,
  ARROWHEADS,
  VERTEX_TYPES,
  FILL_RULES,
  IMAGE_FITS,
  HANDLE_FLAG_IN,
  HANDLE_FLAG_OUT,
  ZOOM_LADDER,
  LOD_SHADOWS as GENERATED_LOD_SHADOWS,
  LOD_SOLID_FILLS as GENERATED_LOD_SOLID_FILLS,
  LOD_HIDE_TEXT as GENERATED_LOD_HIDE_TEXT,
} from '../../src/render-core/generated/deltaLayoutV2';
// Local alias: the live renderer module still names its ladder LOD_LADDER —
// the drift guard compares it against the generated (Rust-symmetric) ZOOM_LADDER.
import { LOD_LADDER } from '../../src/core/lod';
import { LOD_SHADOWS, LOD_SOLID_FILLS, LOD_HIDE_TEXT } from '../../src/config';

describe('delta layout v2', () => {
  it('pins core layout constants', () => {
    expect(DELTA_V2_VERSION).toBe(2);
    expect(HEADER_SIZE).toBe(12);
    expect(RECORD_TAG_V2_SIZE).toBe(8); // op u8 + pad3 + bodyLen u32
    expect(UPSERT_CORE_SIZE).toBe(64);
    expect(CORE_OFFSETS.id).toBe(0);
    expect(CORE_OFFSETS.kind).toBe(8);
    expect(CORE_OFFSETS.blendMode).toBe(10);
    expect(CORE_OFFSETS.x).toBe(12);
    expect(CORE_OFFSETS.cornerRadius).toBe(36);
    expect(CORE_OFFSETS.cornerSmoothing).toBe(52);
    expect(CORE_OFFSETS.sectionMask).toBe(56);
    expect(KINDS_V2.section).toBe(8);
    expect(KINDS_V2.text).toBe(10);
    expect(KINDS_V2.instance).toBe(11);
    // C.7: the instance's interned activeVariantId rides in the CORE _reserved
    // u32 slot — pinned so a CORE-layout reshuffle can't silently move it.
    expect(CORE_OFFSETS._reserved).toBe(60);
    expect(PAINT_TYPES.diamond).toBe(5);
    expect(EFFECT_TYPES.backgroundBlur).toBe(4);
    expect(SECTION_BITS.fills).toBe(1);
    expect(SECTION_BITS.image).toBe(32);
    expect(CORE_FLAGS.FLIP_HORIZONTAL).toBe(4);
    expect(BLEND_MODES['pass-through']).toBe(0);
    expect(BLEND_MODES.normal).toBe(1);
  });

  it('pins the section sub-enums (schema-generated, mirrored by Rust)', () => {
    expect(STROKE_POSITIONS).toEqual({ center: 0, inside: 1, outside: 2 });
    expect(ARROWHEADS).toEqual({ none: 0, arrow: 1, circle: 2 });
    expect(VERTEX_TYPES).toEqual({ straight: 0, mirrored: 1, asymmetric: 2, disconnected: 3 });
    expect(FILL_RULES).toEqual({ nonzero: 0, evenodd: 1 });
    expect(IMAGE_FITS).toEqual({ fill: 0, contain: 1, cover: 2 });
    expect(HANDLE_FLAG_IN).toBe(0b01);
    expect(HANDLE_FLAG_OUT).toBe(0b10);
  });

  it('generated view constants match the live LOD ladder + thresholds (drift guard)', () => {
    expect([...ZOOM_LADDER]).toEqual([...LOD_LADDER]);
    expect(GENERATED_LOD_SHADOWS).toBe(LOD_SHADOWS);
    expect(GENERATED_LOD_SOLID_FILLS).toBe(LOD_SOLID_FILLS);
    expect(GENERATED_LOD_HIDE_TEXT).toBe(LOD_HIDE_TEXT);
  });
});
