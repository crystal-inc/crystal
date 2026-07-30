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
  primary: { x: 80, y: 540 },
  secondary: { x: 240, y: 540 },
  tertiary: { x: 400, y: 540 },
  geometryClick: { x: 480, y: 540 },
  geometryDragFrom: { x: 60, y: 540 },
  geometryDragTo: { x: 220, y: 590 },
} as const satisfies Readonly<
  Record<TextPropertiesProbeSlot, TextPropertiesProbePoint>
>;
