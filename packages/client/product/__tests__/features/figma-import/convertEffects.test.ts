import { expect, it, vi } from 'vitest';
import { convertEffects } from '@/features/figma-import/convertEffects';

it('converts an ordered effect stack with exact shadow fields and blur defaults', () => {
  const effects = convertEffects([
    {
      type: 'DROP_SHADOW',
      color: { r: 0, g: 0, b: 0, a: 0.25 },
      offset: { x: 0, y: 4 },
      radius: 8,
      visible: true,
      spread: 0,
    },
    { type: 'UNKNOWN_EFFECT', radius: 5 },
    {
      type: 'INNER_SHADOW',
      color: { r: 0, g: 0, b: 0, a: 0.5 },
      offset: { x: 2, y: 2 },
      radius: 4,
    },
    { type: 'FOREGROUND_BLUR', radius: 10 },
    { type: 'BACKGROUND_BLUR', radius: 20 },
    { type: 'DROP_SHADOW' },
    { type: 'FOREGROUND_BLUR', radius: 5 },
  ]);
  expect(effects).toEqual([
    {
      type: 'dropShadow',
      color: { r: 0, g: 0, b: 0, a: 0.25 },
      offset: { x: 0, y: 4 },
      radius: 8,
      spread: 0,
      visible: true,
    },
    {
      type: 'innerShadow',
      color: { r: 0, g: 0, b: 0, a: 0.5 },
      offset: { x: 2, y: 2 },
      radius: 4,
      visible: true,
    },
    { type: 'blur', radius: 10, visible: true },
    { type: 'backgroundBlur', radius: 20, visible: true },
    { type: 'dropShadow', radius: 0, visible: true },
    { type: 'blur', radius: 5, visible: true },
  ]);
  expect(convertEffects(undefined)).toEqual([]);
});

it('preserves composited shadows and warns for an unsupported blend', () => {
  const push = vi.fn();
  const effects = convertEffects(
    [
      { type: 'DROP_SHADOW', radius: 8, blendMode: 'LINEAR_DODGE' },
      { type: 'DROP_SHADOW', radius: 8 },
      { type: 'INNER_SHADOW', radius: 4, blendMode: 'NORMAL' },
      { type: 'DROP_SHADOW', radius: 8, blendMode: 'DISSOLVE' },
    ],
    push,
  );
  expect(effects).toHaveLength(4);
  expect(effects.map(({ blendMode }) => blendMode)).toEqual([
    'linear-dodge',
    undefined,
    undefined,
    undefined,
  ]);
  expect(push).toHaveBeenCalledExactlyOnceWith(
    'Blend mode',
    expect.stringContaining('DISSOLVE'),
  );
});
