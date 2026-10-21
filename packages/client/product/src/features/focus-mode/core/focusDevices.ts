/**
 * The viewport presets Focus mode can show a frame's live twin at.
 *
 * `width` / `height` are CSS pixels; `null` means "follow the frame" — the twin
 * takes the focused frame's own size.
 */
export type FocusDeviceId =
  | 'full'
  | 'macbook-pro-14'
  | 'macbook-air-13'
  | 'desktop-1080p'
  | 'ipad-pro-11'
  | 'iphone-15-pro';

export interface FocusDevice {
  readonly id: FocusDeviceId;
  readonly label: string;
  readonly width: number | null;
  readonly height: number | null;
}

/** The v1 presets, in the order a picker lists them. */
export const FOCUS_DEVICES = [
  { id: 'full', label: 'Full frame', width: null, height: null },
  { id: 'macbook-pro-14', label: 'MacBook Pro 14"', width: 1512, height: 982 },
  { id: 'macbook-air-13', label: 'MacBook Air 13"', width: 1470, height: 956 },
  { id: 'desktop-1080p', label: 'Desktop', width: 1920, height: 1080 },
  { id: 'ipad-pro-11', label: 'iPad Pro 11"', width: 834, height: 1194 },
  { id: 'iphone-15-pro', label: 'iPhone 15 Pro', width: 393, height: 852 },
] as const satisfies readonly FocusDevice[];

const DEVICES_BY_ID: ReadonlyMap<string, FocusDevice> = new Map(
  FOCUS_DEVICES.map((device) => [device.id, device]),
);

export function isFocusDeviceId(value: unknown): value is FocusDeviceId {
  return typeof value === 'string' && DEVICES_BY_ID.has(value);
}

export function focusDevice(id: FocusDeviceId): FocusDevice {
  return DEVICES_BY_ID.get(id)!;
}
