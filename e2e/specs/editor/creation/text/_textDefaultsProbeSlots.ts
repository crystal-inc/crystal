interface TextDefaultsProbePoint {
  readonly x: number;
  readonly y: number;
}

export type TextDefaultsProbeSlot =
  | 'primary'
  | 'secondary'
  | 'tertiary'
  | 'geometryClick'
  | 'geometryDragFrom'
  | 'geometryDragTo';

export const TEXT_DEFAULTS_PROBE_SLOTS = {
  primary: { x: 80, y: 560 },
  secondary: { x: 280, y: 560 },
  tertiary: { x: 480, y: 560 },
  geometryClick: { x: 80, y: 590 },
  geometryDragFrom: { x: 360, y: 540 },
  geometryDragTo: { x: 540, y: 590 },
} as const satisfies Readonly<
  Record<TextDefaultsProbeSlot, TextDefaultsProbePoint>
>;
