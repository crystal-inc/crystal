/// <reference types="@figma/plugin-typings" />

/**
 * An in-memory subset of Figma's `PluginAPI` — enough surface for the figma
 * backend's op-apply / hydrate / selection paths to run end-to-end with no real
 * Figma and no network. Underscore-prefixed so vitest's test discovery ignores it.
 *
 * Fakes are allowed the single localized `as unknown as PluginAPI` on the factory
 * return (structural, not behavioural) — the object below only implements the
 * handful of methods the backend actually calls.
 */

/** The mutable node record the fake materializes — figma-shaped, backend-writable. */
export interface FakeNode {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  name: string;
  opacity: number;
  visible: boolean;
  locked: boolean;
  /** `MinimalBlendMixin.blendMode` — on every scene node. */
  blendMode: BlendMode;
  fills: Paint[];
  /** `MinimalStrokesMixin.strokes` — the paint array (one SOLID per neutral stroke). */
  strokes: Paint[];
  /** `MinimalStrokesMixin.strokeWeight` — ONE node-level weight shared across all paints. */
  strokeWeight: number;
  /** `MinimalStrokesMixin.strokeAlign` — ONE node-level alignment shared across all paints. */
  strokeAlign: 'CENTER' | 'INSIDE' | 'OUTSIDE';
  /** `MinimalStrokesMixin.dashPattern` — node-level, present only when the stroke is dashed. */
  dashPattern?: number[];
  /** `MinimalStrokesMixin.strokeCap` — node-level dash end cap, present only when dashed. */
  strokeCap?: StrokeCap;
  cornerRadius: number;
  topLeftRadius: number;
  topRightRadius: number;
  bottomRightRadius: number;
  bottomLeftRadius: number;
  /** `BlendMixin.effects` — the native ambient figma `Effect[]`, on every scene node. */
  effects: Effect[];
  componentProperties?: Record<string, { type: string; value: string | boolean }>;
  setProperties?(values: Record<string, string | boolean>): void;
  /** `BaseFrameMixin.clipsContent` — ONLY frames carry it (present for FRAME nodes). */
  clipsContent?: boolean;
  removed: boolean;
  resize(width: number, height: number): void;
  remove(): void;
}

export interface FakePage {
  children: FakeNode[];
  selection: FakeNode[];
  appendChild(node: FakeNode): void;
}

export interface FakeFigma {
  figma: PluginAPI;
  page: FakePage;
  /** Materialize a registered, un-parented node of `type` (for seeding selection). */
  makeNode(type: string): FakeNode;
}

const NAME_BY_TYPE: Record<string, string> = {
  RECTANGLE: 'Rectangle',
  ELLIPSE: 'Ellipse',
  FRAME: 'Frame',
  TEXT: 'Text',
  LINE: 'Line',
};

export function createFakeFigma(): FakeFigma {
  const byId = new Map<string, FakeNode>();
  const children: FakeNode[] = [];
  let idCounter = 0;

  const make = (type: string, name: string, width: number, height: number): FakeNode => {
    const node: FakeNode = {
      id: `fake-${++idCounter}`,
      type,
      x: 0,
      y: 0,
      width,
      height,
      rotation: 0,
      name,
      opacity: 1,
      visible: true,
      locked: false,
      blendMode: 'NORMAL',
      fills: [],
      strokes: [],
      strokeWeight: 1,
      strokeAlign: 'CENTER',
      cornerRadius: 0,
      topLeftRadius: 0,
      topRightRadius: 0,
      bottomRightRadius: 0,
      bottomLeftRadius: 0,
      effects: [],
      ...(type === 'INSTANCE'
        ? {
            componentProperties: { Label: { type: 'TEXT', value: 'Old' } },
            setProperties: (values: Record<string, string | boolean>) => {
              for (const [key, value] of Object.entries(values)) {
                const previous = node.componentProperties?.[key];
                (node.componentProperties ??= {})[key] = { type: previous?.type ?? 'TEXT', value };
              }
            },
          }
        : {}),
      // Only a frame carries `clipsContent` (BaseFrameMixin) — a rect/ellipse must
      // NOT have the key, so `'clipsContent' in node` is false and the adapter's
      // container guard rejects a clipContent write on it.
      ...(type === 'FRAME' ? { clipsContent: false } : {}),
      removed: false,
      resize: (w, h) => {
        node.width = w;
        node.height = h;
      },
      remove: () => {
        node.removed = true;
        const i = children.indexOf(node);
        if (i >= 0) children.splice(i, 1);
        byId.delete(node.id);
      },
    };
    byId.set(node.id, node);
    return node;
  };

  const page: FakePage = {
    children,
    selection: [],
    appendChild: (node) => {
      children.push(node);
    },
  };

  const figma = {
    createRectangle: () => make('RECTANGLE', 'Rectangle', 100, 100),
    createEllipse: () => make('ELLIPSE', 'Ellipse', 100, 100),
    createFrame: () => make('FRAME', 'Frame', 100, 100),
    createText: () => make('TEXT', 'Text', 100, 20),
    createLine: () => make('LINE', 'Line', 100, 0),
    currentPage: page,
    getNodeByIdAsync: async (id: string) => byId.get(id) ?? null,
  };

  return {
    figma: figma as unknown as PluginAPI,
    page,
    makeNode: (type) => make(type, NAME_BY_TYPE[type] ?? type, 100, 100),
  };
}
