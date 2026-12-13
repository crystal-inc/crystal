import {
  createDefaultStroke,
  equalRGBA,
  parseStrokeWeight,
  type RGBA,
  type Stroke,
  type StrokeWeight,
} from '@repo/paint';
import type { CreationPropertyFieldDefinitions } from '@repo/engine/nodes';
import { sideValueEqual, uniformValue } from '@repo/shared';
import { create } from 'zustand';
import {
  createSessionStickyPropertyStore,
  type SessionStickyPropertyStore,
} from '@/features/editor/core/creation-property-memory/createSessionStickyPropertyStore';
import { editorSessionStorage } from '@/features/editor/core/storage/editorSessionStorage';

export type DrawingTool = 'pen' | 'pencil';

/** What the Pen and Pencil inspector sets: a solid colour, opacity and weight. */
export interface DrawingStrokeProperties {
  readonly color: RGBA;
  readonly opacity: number;
  readonly weight: StrokeWeight;
}

const isUnit = (value: unknown): value is number =>
  typeof value === 'number' &&
  Number.isFinite(value) &&
  value >= 0 &&
  value <= 1;

function parseColor(value: unknown): RGBA | null {
  if (typeof value !== 'object' || value === null) return null;
  const { r, g, b, a } = value as Partial<Record<keyof RGBA, unknown>>;
  return isUnit(r) && isUnit(g) && isUnit(b) && isUnit(a)
    ? { r, g, b, a }
    : null;
}

const FIELDS = {
  color: { key: 'color', parse: parseColor, equals: equalRGBA },
  opacity: {
    key: 'opacity',
    parse: (value) => (isUnit(value) ? value : null),
    equals: Object.is,
  },
  weight: { key: 'weight', parse: parseStrokeWeight, equals: sideValueEqual },
} satisfies CreationPropertyFieldDefinitions<DrawingStrokeProperties>;

const DEFAULT_COLOR: RGBA = { r: 0, g: 0, b: 0, a: 1 };

const BASELINES: Record<DrawingTool, DrawingStrokeProperties> = {
  pen: { color: DEFAULT_COLOR, opacity: 1, weight: uniformValue(1) },
  pencil: { color: DEFAULT_COLOR, opacity: 1, weight: uniformValue(3) },
};

/**
 * Each tool's stroke lasts for the browser session, as the Frame and Text
 * tools' remembered properties do, and never enters the document.
 */
const memories: Record<
  DrawingTool,
  SessionStickyPropertyStore<DrawingStrokeProperties>
> = {
  pen: createSessionStickyPropertyStore({
    storageKey: 'drawingStroke:pen',
    baseline: BASELINES.pen,
    fields: FIELDS,
    storage: editorSessionStorage,
  }),
  pencil: createSessionStickyPropertyStore({
    storageKey: 'drawingStroke:pencil',
    baseline: BASELINES.pencil,
    fields: FIELDS,
    storage: editorSessionStorage,
  }),
};

function strokeOf({ color, opacity, weight }: DrawingStrokeProperties): Stroke {
  return {
    ...createDefaultStroke(),
    paint: { type: 'solid', color },
    opacity,
    weight,
  };
}

function remembered(): Pick<DrawingStrokeState, 'properties' | 'strokes'> {
  const properties = {
    pen: memories.pen.get(),
    pencil: memories.pencil.get(),
  };
  return {
    properties,
    strokes: {
      pen: strokeOf(properties.pen),
      pencil: strokeOf(properties.pencil),
    },
  };
}

interface DrawingStrokeState {
  readonly properties: Record<DrawingTool, DrawingStrokeProperties>;
  /** The stroke a new Pen or Pencil path takes, including the one being drawn. */
  readonly strokes: Record<DrawingTool, Stroke>;
  update(tool: DrawingTool, change: Partial<DrawingStrokeProperties>): void;
  /** Back to the built-in strokes, forgetting the remembered ones. */
  reset(): void;
}

export const useDrawingStrokeStore = create<DrawingStrokeState>((set) => ({
  ...remembered(),
  update: (tool, change) => {
    const memory = memories[tool];
    if (!memory.capture({ ...memory.get(), ...change })) return;
    const next = memory.get();
    set(({ properties, strokes }) => ({
      properties: { ...properties, [tool]: next },
      strokes: { ...strokes, [tool]: strokeOf(next) },
    }));
  },
  reset: () => {
    memories.pen.reset();
    memories.pencil.reset();
    set(remembered());
  },
}));
