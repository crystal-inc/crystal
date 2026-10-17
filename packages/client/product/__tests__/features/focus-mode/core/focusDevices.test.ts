import { describe, expect, it } from 'vitest';
import {
  FOCUS_DEVICES,
  focusDevice,
  isFocusDeviceId,
} from '@/features/focus-mode/core/focusDevices';

describe('focus devices', () => {
  it('lists the v1 presets in order with their exact sizes', () => {
    expect(FOCUS_DEVICES.map((d) => [d.id, d.label, d.width, d.height])).toEqual([
      ['full', 'Full frame', null, null],
      ['macbook-pro-14', 'MacBook Pro 14"', 1512, 982],
      ['macbook-air-13', 'MacBook Air 13"', 1470, 956],
      ['desktop-1080p', 'Desktop', 1920, 1080],
      ['ipad-pro-11', 'iPad Pro 11"', 834, 1194],
      ['iphone-15-pro', 'iPhone 15 Pro', 393, 852],
    ]);
    expect(isFocusDeviceId('ipad-pro-11')).toBe(true);
    expect(isFocusDeviceId('watch')).toBe(false);
    expect(isFocusDeviceId(7)).toBe(false);
  });

  it('looks a preset up by id', () => {
    expect(focusDevice('iphone-15-pro')).toMatchObject({ width: 393, height: 852 });
    expect(focusDevice('full')).toMatchObject({ width: null, height: null });
  });
});
