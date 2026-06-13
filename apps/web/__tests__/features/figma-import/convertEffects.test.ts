import { describe, it, expect } from 'vitest';
import { convertEffects } from '@/features/figma-import/convertEffects';

describe('convertEffects', () => {
  it('returns empty array for undefined', () => {
    expect(convertEffects(undefined)).toEqual([]);
  });

  it('converts DROP_SHADOW', () => {
    const effects = convertEffects([
      {
        type: 'DROP_SHADOW',
        color: { r: 0, g: 0, b: 0, a: 0.25 },
        offset: { x: 0, y: 4 },
        radius: 8,
        visible: true,
        spread: 0,
      },
    ] as any);

    expect(effects).toHaveLength(1);
    expect(effects[0].type).toBe('dropShadow');
    expect(effects[0].color).toEqual({ r: 0, g: 0, b: 0, a: 0.25 });
    expect(effects[0].offset).toEqual({ x: 0, y: 4 });
    expect(effects[0].radius).toBe(8);
    expect(effects[0].spread).toBe(0);
    expect(effects[0].visible).toBe(true);
  });

  it('converts INNER_SHADOW', () => {
    const effects = convertEffects([
      {
        type: 'INNER_SHADOW',
        color: { r: 0, g: 0, b: 0, a: 0.5 },
        offset: { x: 2, y: 2 },
        radius: 4,
      },
    ] as any);

    expect(effects[0].type).toBe('innerShadow');
    expect(effects[0].visible).toBe(true);
  });

  it('converts FOREGROUND_BLUR', () => {
    const effects = convertEffects([
      { type: 'FOREGROUND_BLUR', radius: 10 },
    ] as any);

    expect(effects[0].type).toBe('blur');
    expect(effects[0].radius).toBe(10);
  });

  it('converts BACKGROUND_BLUR', () => {
    const effects = convertEffects([
      { type: 'BACKGROUND_BLUR', radius: 20 },
    ] as any);

    expect(effects[0].type).toBe('backgroundBlur');
  });

  it('skips unknown effect types', () => {
    const effects = convertEffects([
      { type: 'UNKNOWN_EFFECT', radius: 5 },
    ] as any);

    expect(effects).toHaveLength(0);
  });

  it('defaults visible to true and radius to 0', () => {
    const effects = convertEffects([
      { type: 'DROP_SHADOW' },
    ] as any);

    expect(effects[0].visible).toBe(true);
    expect(effects[0].radius).toBe(0);
  });

  it('omits color and offset when not provided', () => {
    const effects = convertEffects([
      { type: 'FOREGROUND_BLUR', radius: 5 },
    ] as any);

    expect(effects[0].color).toBeUndefined();
    expect(effects[0].offset).toBeUndefined();
  });
});
