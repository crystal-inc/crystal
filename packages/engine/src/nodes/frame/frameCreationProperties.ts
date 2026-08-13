import type { CreationPropertyFieldDefinitions } from '../typeConfig/types';
import { roundExtent } from '../roundTransform';

export interface FrameCreationProperties {
  readonly width: number;
  readonly height: number;
}

export function canonicalizeFrameCreationSize(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? roundExtent(value)
    : null;
}

export const FRAME_CREATION_PROPERTY_FIELD_CONFIG = {
  width: {
    key: 'width',
    parse: canonicalizeFrameCreationSize,
    equals: Object.is,
  },
  height: {
    key: 'height',
    parse: canonicalizeFrameCreationSize,
    equals: Object.is,
  },
} satisfies CreationPropertyFieldDefinitions<FrameCreationProperties>;

export const DEFAULT_FRAME_CREATION_PROPERTIES = {
  width: 100,
  height: 100,
} as const satisfies FrameCreationProperties;
