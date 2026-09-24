import type {
  Blur,
  Fill,
  Penpot,
  Shadow,
  Stroke as PenpotStroke,
} from '@penpot/plugin-types';

/**
 * An in-memory subset of Penpot's `Penpot` global — enough surface for the penpot
 * backend's op-apply / hydrate / selection paths to run end-to-end with no real
 * Penpot and no network. Underscore-prefixed so vitest's test discovery ignores it.
 *
 * It is a PURE STORE: it never converts paints itself. `setFills` on the adapter
 * assigns whatever the real `penpotConverter` produced, so the fake just holds the
 * array — the assertions therefore verify the REAL converter, not a fake stand-in.
 *
 * The fake is allowed the single localized `as unknown as Penpot` on the factory
 * return (structural, not behavioural) — the object below only implements the
 * handful of props/methods the adapter actually touches (`x`/`y`/`resize`/
 * `rotation`/`name`/`opacity`/`hidden`/`blocked`/`fills`/`borderRadius*`/`remove`,
 * plus `currentPage.getShapeById`, `currentPage.children`, and `selection`).
 */

/** The mutable shape record the fake materializes — penpot-shaped, backend-writable. */
export interface FakeShape {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  name: string;
  opacity: number;
  /** Penpot stores visibility INVERSE of the neutral `visible` (adapter inverts). */
  hidden: boolean;
  /** Penpot stores lock as `blocked` (adapter passes through). */
  blocked: boolean;
  /** `ShapeBase.blendMode` — the neutral 16 lowercase CSS modes 1:1, on every shape. */
  blendMode: string;
  fills: Fill[];
  /** `ShapeBase.strokes` — per-stroke width/alignment, so no node-level scalar conflict (clean N:N). */
  strokes: PenpotStroke[];
  /** `ShapeBase.shadows` — penpot's shadow array (one of its TWO disjoint effect surfaces). */
  shadows: Shadow[];
  /** `ShapeBase.blur` — penpot's SINGLE blur slot (the other effect surface); absent until set. */
  blur?: Blur;
  borderRadius: number;
  borderRadiusTopLeft: number;
  borderRadiusTopRight: number;
  borderRadiusBottomRight: number;
  borderRadiusBottomLeft: number;
  /** `Board.clipContent` — ONLY a board carries it (present for board shapes). */
  clipContent?: boolean;
  removed: boolean;
  parent: FakeShape | null;
  readonly parentIndex: number;
  children?: FakeShape[];
  characters?: string;
  flex?: FakeFlexLayout;
  layoutChild?: FakeLayoutChild;
  addFlexLayout?(): FakeFlexLayout;
  appendChild?(shape: FakeShape): void;
  insertChild?(index: number, shape: FakeShape): void;
  resize(width: number, height: number): void;
  remove(): void;
  getPluginData?(key: string): string;
  setPluginData?(key: string, value: string): void;
  getSharedPluginData?(namespace: string, key: string): string;
  setSharedPluginData?(namespace: string, key: string, value: string): void;
}

export interface FakeFlexLayout {
  dir: 'row' | 'column';
  wrap: 'nowrap' | 'wrap';
  alignItems: 'start' | 'center' | 'end';
  alignContent?: 'start' | 'space-between';
  justifyContent:
    | 'start'
    | 'center'
    | 'end'
    | 'space-between'
    | 'space-around'
    | 'space-evenly';
  rowGap: number;
  columnGap: number;
  topPadding: number;
  rightPadding: number;
  bottomPadding: number;
  leftPadding: number;
  horizontalSizing: 'fix' | 'auto' | 'fill';
  verticalSizing: 'fix' | 'auto' | 'fill';
  remove(): void;
}

export interface FakeLayoutChild {
  absolute: boolean;
  horizontalSizing: 'fix' | 'auto' | 'fill';
  verticalSizing: 'fix' | 'auto' | 'fill';
  minWidth: number | null;
  maxWidth: number | null;
  minHeight: number | null;
  maxHeight: number | null;
}

export interface FakePage {
  children: FakeShape[];
  root: FakeShape;
  getShapeById(id: string): FakeShape | null;
}

export interface FakePenpot {
  penpot: Penpot;
  page: FakePage;
  /** The live `penpot.selection` array (typed as `FakeShape[]` for seeding). */
  selection: FakeShape[];
  /** Materialize a registered, un-parented shape of `type` (for seeding selection). */
  makeShape(type: string): FakeShape;
  tokenSets: FakeTokenSet[];
}

export interface FakeToken {
  id: string;
  type: 'number' | 'color';
  name: string;
  value: string;
}

export interface FakeTokenSet {
  id: string;
  name: string;
  tokens: FakeToken[];
  addToken(input: {
    type: 'number' | 'color';
    name: string;
    value: string;
  }): FakeToken;
  remove(): void;
}

const NAME_BY_TYPE: Record<string, string> = {
  rectangle: 'Rectangle',
  ellipse: 'Ellipse',
  board: 'Board',
  text: 'Text',
};

export function createFakePenpot(): FakePenpot {
  const byId = new Map<string, FakeShape>();
  const selection: FakeShape[] = [];
  let idCounter = 0;
  const tokenSets: FakeTokenSet[] = [];

  const detach = (shape: FakeShape): void => {
    const siblings = shape.parent?.children;
    if (siblings) {
      const index = siblings.indexOf(shape);
      if (index >= 0) siblings.splice(index, 1);
    }
    shape.parent = null;
  };

  const place = (parent: FakeShape, shape: FakeShape, index?: number): void => {
    detach(shape);
    const target = parent.children ?? [];
    target.splice(
      index === undefined ? target.length : Math.min(index, target.length),
      0,
      shape,
    );
    shape.parent = parent;
    if (parent.flex && !shape.layoutChild) {
      shape.layoutChild = {
        absolute: false,
        horizontalSizing: 'fix',
        verticalSizing: 'fix',
        minWidth: null,
        maxWidth: null,
        minHeight: null,
        maxHeight: null,
      };
    }
  };

  const make = (
    type: string,
    name: string,
    width: number,
    height: number,
  ): FakeShape => {
    const privatePluginData = new Map<string, string>();
    const sharedPluginData = new Map<string, string>();
    const shape: FakeShape = {
      id: `fake-${++idCounter}`,
      type,
      x: 0,
      y: 0,
      width,
      height,
      rotation: 0,
      name,
      opacity: 1,
      hidden: false,
      blocked: false,
      blendMode: 'normal',
      fills: [],
      strokes: [],
      shadows: [],
      borderRadius: 0,
      borderRadiusTopLeft: 0,
      borderRadiusTopRight: 0,
      borderRadiusBottomRight: 0,
      borderRadiusBottomLeft: 0,
      // Only a board carries `clipContent` — a rect/ellipse/text must NOT have the
      // key, so the adapter's board guard rejects a clipContent write on it.
      ...(type === 'board'
        ? {
            clipContent: false,
            addFlexLayout: () => {
              const flex: FakeFlexLayout = {
                dir: 'row',
                wrap: 'nowrap',
                alignItems: 'start',
                justifyContent: 'start',
                rowGap: 0,
                columnGap: 0,
                topPadding: 0,
                rightPadding: 0,
                bottomPadding: 0,
                leftPadding: 0,
                horizontalSizing: 'fix',
                verticalSizing: 'fix',
                remove: () => {
                  shape.flex = undefined;
                  for (const child of shape.children ?? [])
                    child.layoutChild = undefined;
                },
              };
              shape.flex = flex;
              for (const child of shape.children ?? []) {
                child.layoutChild ??= {
                  absolute: false,
                  horizontalSizing: 'fix',
                  verticalSizing: 'fix',
                  minWidth: null,
                  maxWidth: null,
                  minHeight: null,
                  maxHeight: null,
                };
              }
              return flex;
            },
          }
        : {}),
      ...(type === 'board' || type === 'group' ? { children: [] } : {}),
      ...(type === 'text' ? { characters: '' } : {}),
      removed: false,
      parent: null,
      get parentIndex() {
        return shape.parent?.children?.indexOf(shape) ?? -1;
      },
      ...(type === 'board' || type === 'group'
        ? {
            appendChild: (child: FakeShape) => place(shape, child),
            insertChild: (index: number, child: FakeShape) =>
              place(shape, child, index),
          }
        : {}),
      resize: (w, h) => {
        shape.width = w;
        shape.height = h;
      },
      remove: () => {
        shape.removed = true;
        detach(shape);
        byId.delete(shape.id);
      },
      getPluginData: (key) => privatePluginData.get(key) ?? '',
      setPluginData: (key, value) => {
        if (value === '') privatePluginData.delete(key);
        else privatePluginData.set(key, value);
      },
      getSharedPluginData: (namespace, key) =>
        sharedPluginData.get(`${namespace}\0${key}`) ?? '',
      setSharedPluginData: (namespace, key, value) => {
        const composite = `${namespace}\0${key}`;
        if (value === '') sharedPluginData.delete(composite);
        else sharedPluginData.set(composite, value);
      },
    };
    byId.set(shape.id, shape);
    return shape;
  };

  // Penpot auto-places a freshly created shape on the current page, so the create
  // factories APPEND; the seed helper (`makeShape`) registers but does NOT parent.
  const create = (
    type: string,
    name: string,
    width: number,
    height: number,
  ): FakeShape => {
    const shape = make(type, name, width, height);
    place(root, shape);
    return shape;
  };

  const root = make('group', 'Root', 0, 0);
  const rootChildren = root.children!;

  const page: FakePage = {
    children: rootChildren,
    root,
    getShapeById: (id) => byId.get(id) ?? null,
  };

  const penpot = {
    createRectangle: () => create('rectangle', 'Rectangle', 100, 100),
    createEllipse: () => create('ellipse', 'Ellipse', 100, 100),
    createBoard: () => create('board', 'Board', 100, 100),
    // Real penpot's createText(chars) MAY return null (e.g. empty layout); this
    // fake always returns a shape so the happy path runs — the null case is out
    // of scope for this in-memory store.
    createText: (_chars: string) => create('text', 'Text', 100, 20),
    group: (shapes: FakeShape[]) => {
      if (shapes.length === 0) return null;
      const parent = shapes[0]!.parent ?? root;
      const index = Math.max(0, shapes[0]!.parentIndex);
      const group = make('group', 'Group', 100, 100);
      place(parent, group, index);
      for (const shape of shapes) place(group, shape);
      return group;
    },
    ungroup: (group: FakeShape) => {
      const parent = group.parent ?? root;
      const index = Math.max(0, group.parentIndex);
      const grouped = [...(group.children ?? [])];
      detach(group);
      byId.delete(group.id);
      grouped.forEach((shape, offset) => place(parent, shape, index + offset));
    },
    currentPage: page,
    selection,
    library: {
      local: {
        tokens: {
          sets: tokenSets,
          addSet: ({ name }: { name: string }) => {
            const set: FakeTokenSet = {
              id: `token-set-${++idCounter}`,
              name,
              tokens: [],
              addToken: (input) => {
                const token = { id: `token-${++idCounter}`, ...input };
                set.tokens.push(token);
                return token;
              },
              remove: () => {
                const index = tokenSets.indexOf(set);
                if (index >= 0) tokenSets.splice(index, 1);
              },
            };
            tokenSets.push(set);
            return set;
          },
        },
      },
    },
  };

  return {
    penpot: penpot as unknown as Penpot,
    page,
    selection,
    makeShape: (type) => make(type, NAME_BY_TYPE[type] ?? type, 100, 100),
    tokenSets,
  };
}
