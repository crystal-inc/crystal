import { describe, it, expect } from 'vitest';
import { migrateFill, migrateStroke, isFillLegacy, isStrokeLegacy, migrateEffect, isEffectLegacy } from '../src';

describe('isFillLegacy', () => {
  it('detects old format', () => {
    expect(isFillLegacy({ type: 'solid', color: '#D9D9D9', opacity: 1, visible: true })).toBe(true);
  });
  it('rejects new format', () => {
    expect(isFillLegacy({
      paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
      opacity: 1, visible: true,
    })).toBe(false);
  });
});

describe('isStrokeLegacy', () => {
  it('detects old format', () => {
    expect(isStrokeLegacy({ color: '#000000', width: 1, opacity: 1, position: 'center', visible: true })).toBe(true);
  });
  it('rejects new format', () => {
    expect(isStrokeLegacy({
      paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
      width: 1, opacity: 1, position: 'center', visible: true,
    })).toBe(false);
  });
});

describe('migrateFill', () => {
  it('converts old solid fill', () => {
    const old = { type: 'solid' as const, color: '#ff0000', opacity: 0.8, visible: true };
    const result = migrateFill(old);
    expect(result.paint.type).toBe('solid');
    if (result.paint.type === 'solid') {
      expect(result.paint.color.r).toBeCloseTo(1);
      expect(result.paint.color.g).toBeCloseTo(0);
      expect(result.paint.color.b).toBeCloseTo(0);
      expect(result.paint.color.a).toBe(1);
    }
    expect(result.opacity).toBe(0.8);
    expect(result.visible).toBe(true);
  });
  it('passes through new format with id unchanged', () => {
    const newFill = {
      id: 'existing_id',
      paint: { type: 'solid' as const, color: { r: 1, g: 0, b: 0, a: 1 } },
      opacity: 1, visible: true,
    };
    const result = migrateFill(newFill);
    expect(result).toBe(newFill);
    expect(result.id).toBe('existing_id');
  });

  it('adds id to new-format fill that lacks one', () => {
    const newFill = {
      paint: { type: 'solid' as const, color: { r: 1, g: 0, b: 0, a: 1 } },
      opacity: 1, visible: true,
    };
    const result = migrateFill(newFill);
    expect(typeof result.id).toBe('string');
    expect(result.id.length).toBeGreaterThan(0);
    expect(result.paint).toEqual(newFill.paint);
  });
});

describe('migrateStroke', () => {
  it('converts old stroke', () => {
    const old = { color: '#00ff00', width: 2, opacity: 0.5, position: 'inside' as const, visible: true };
    const result = migrateStroke(old);
    expect(result.paint.type).toBe('solid');
    if (result.paint.type === 'solid') {
      expect(result.paint.color.g).toBeCloseTo(1);
    }
    expect(result.width).toBe(2);
    expect(result.position).toBe('inside');
  });
});

describe('isEffectLegacy', () => {
  it('detects old hex string color', () => {
    expect(isEffectLegacy({
      type: 'dropShadow', visible: true, color: '#000000',
      offset: { x: 0, y: 4 }, radius: 4, spread: 0,
    })).toBe(true);
  });
  it('rejects new RGBA color', () => {
    expect(isEffectLegacy({
      type: 'dropShadow', visible: true, color: { r: 0, g: 0, b: 0, a: 0.25 },
      offset: { x: 0, y: 4 }, radius: 4, spread: 0,
    })).toBe(false);
  });
  it('rejects effects without color (blur)', () => {
    expect(isEffectLegacy({ type: 'blur', visible: true, radius: 4 })).toBe(false);
  });
});

describe('migrateEffect', () => {
  it('converts hex color to RGBA', () => {
    const old = {
      type: 'dropShadow' as const, visible: true, color: '#ff0000',
      offset: { x: 0, y: 4 }, radius: 4, spread: 0,
    };
    const result = migrateEffect(old);
    expect(result.color).toEqual({ r: 1, g: 0, b: 0, a: 1 });
    expect(result.type).toBe('dropShadow');
    expect(result.radius).toBe(4);
  });
  it('passes through RGBA color with id unchanged', () => {
    const effect = {
      id: 'effect_1',
      type: 'innerShadow' as const, visible: true,
      color: { r: 0, g: 0, b: 0, a: 0.5 },
      offset: { x: 0, y: 2 }, radius: 4, spread: 0,
    };
    const result = migrateEffect(effect);
    expect(result.color).toEqual({ r: 0, g: 0, b: 0, a: 0.5 });
    expect(result.id).toBe('effect_1');
  });
  it('passes through blur effects with id unchanged', () => {
    const effect = { id: 'blur_1', type: 'blur' as const, visible: true, radius: 4 };
    const result = migrateEffect(effect);
    expect(result).toBe(effect);
  });
  it('adds id to effect without one', () => {
    const effect = { type: 'blur' as const, visible: true, radius: 4 };
    const result = migrateEffect(effect);
    expect(typeof result.id).toBe('string');
    expect(result.id.length).toBeGreaterThan(0);
  });
});
