interface TextPropertiesProbePoint {
  readonly x: number;
  readonly y: number;
}

export type TextPropertiesProbeSlot =
  | 'primary'
  | 'secondary'
  | 'tertiary'
  | 'geometryClick'
  | 'geometryDragFrom'
  | 'geometryDragTo';

export const TEXT_PROPERTIES_PROBE_SLOTS = {
  primary: { x: 320, y: 540 },
  secondary: { x: 480, y: 540 },
  tertiary: { x: 640, y: 540 },
  geometryClick: { x: 800, y: 540 },
  geometryDragFrom: { x: 560, y: 540 },
  geometryDragTo: { x: 720, y: 590 },
} as const satisfies Readonly<
  Record<TextPropertiesProbeSlot, TextPropertiesProbePoint>
>;
