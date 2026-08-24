/// <reference types="@figma/plugin-typings" />

/**
 * An in-memory subset of Figma's `PluginAPI` — enough surface for the figma
 * backend's op-apply / hydrate / selection paths to run end-to-end with no real
 * Figma and no network.
 *
 * It lives in `src/` and is published as `@crystal/universal-plugin/testing/figma`
 * rather than sitting beside the backend's own tests, because it is not this
 * package's fixture any more: a tool BUILT on the SDK — canvas sync's Figma
 * client is the first — can only be exercised against the real adapter if it can
 * reach the same fake host the adapter is tested against. A second copy in the
 * consuming package would be a second idea of what figma does, free to drift
 * from this one in exactly the ways a fake is supposed to pin down.
 *
 * NEVER import this module from production code. It is a fake host for tests,
 * published only so a tool built on the SDK can be tested against the same one
 * the adapter is — the same rule `@repo/engine/testing` and
 * `@repo/workspace/testing` state at the top of their own entry points.
 *
 * The localized `as unknown as` casts here are structural, not behavioural: each
 * hands a plain object to a figma-shaped slot the backend only ever calls a
 * handful of methods on. They are commented individually where they appear.
 */

// A fake that restates a spelling teaches the next reader it is theirs to
// restate, so every DEFAULT this fake sets on a fresh node comes from the shared
// figma vocabulary — blend mode and stroke alignment (CRY-168), and the
// constraint, layout mode, layout sizing and layout positioning (CRY-164).
// Everything else uppercase here is a mirrored figma type union or a different
// concept (variable types), which the duplicate guard waives with a reason.
import {
  FIGMA_BLEND_MODES,
  FIGMA_CONSTRAINTS,
  FIGMA_FLEX_CROSS_ALIGNS,
  FIGMA_FLEX_MODES,
  FIGMA_FLEX_POSITIONING,
  FIGMA_FLEX_PRIMARY_ALIGNS,
  FIGMA_FLEX_SIZINGS,
  FIGMA_STROKE_ALIGNS,
} from '../vocabulary/figma';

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
  /** `IndividualStrokesMixin.strokeTopWeight` — per-side weight on rect/frame-like nodes. */
  strokeTopWeight: number;
  /** `IndividualStrokesMixin.strokeRightWeight` — per-side weight on rect/frame-like nodes. */
  strokeRightWeight: number;
  /** `IndividualStrokesMixin.strokeBottomWeight` — per-side weight on rect/frame-like nodes. */
  strokeBottomWeight: number;
  /** `IndividualStrokesMixin.strokeLeftWeight` — per-side weight on rect/frame-like nodes. */
  strokeLeftWeight: number;
  cornerRadius: number;
  topLeftRadius: number;
  topRightRadius: number;
  bottomRightRadius: number;
  bottomLeftRadius: number;
  /** `BlendMixin.effects` — the native ambient figma `Effect[]`, on every scene node. */
  effects: Effect[];
  /** `SceneNodeMixin.isMask` — whether this node masks its siblings. */
  isMask: boolean;
  componentProperties?: Record<string, { type: string; value: string | boolean }>;
  setProperties?(values: Record<string, string | boolean>): void;
  /** `ComponentNode.variantProperties` — this variant's coordinates, by axis NAME. */
  variantProperties?: Record<string, string> | null;
  /** `ComponentNode.componentPropertyDefinitions` — the defaults instances inherit. */
  componentPropertyDefinitions?: Record<string, { type: string; defaultValue: string | boolean }>;
  /** `ComponentNode.createInstance` — present on a component and nowhere else. */
  createInstance?(): FakeNode;
  /**
   * `InstanceNode.detachInstance` — present on an instance and nowhere else.
   *
   * Modelled the way figma documents it: the instance is REPLACED by an ordinary
   * frame in the same place, and the node it was is gone. A fake that turned the
   * flag off in place would let a caller detach the same node twice and never
   * find out.
   */
  detachInstance?(): FakeNode;
  /**
   * `InstanceNode.getMainComponentAsync` — the ASYNC accessor, which is the only
   * one a dynamic-page plugin has. A fake that offered the synchronous getter
   * would let a reader pass here and fail in a real document.
   */
  getMainComponentAsync?(): Promise<FakeNode | null>;
  mainComponent?: FakeNode | null;
  /** `BaseFrameMixin.clipsContent` — ONLY frames carry it (present for FRAME nodes). */
  clipsContent?: boolean;
  /** `ConstraintMixin.constraints` — on every scene node, defaulting to MIN/MIN. */
  constraints: { horizontal: string; vertical: string };
  /** `BaseFrameMixin.layoutGrids` — ONLY frames carry it (present for FRAME nodes). */
  layoutGrids?: LayoutGrid[];
  removed: boolean;
  parent: FakeNode | FakePage | null;
  children?: FakeNode[];
  characters?: string;
  fontName?: FontName;
  layoutMode?: 'NONE' | 'HORIZONTAL' | 'VERTICAL';
  primaryAxisAlignItems?: 'MIN' | 'CENTER' | 'MAX' | 'SPACE_BETWEEN';
  counterAxisAlignItems?: 'MIN' | 'CENTER' | 'MAX' | 'BASELINE';
  paddingTop?: number;
  paddingRight?: number;
  paddingBottom?: number;
  paddingLeft?: number;
  itemSpacing?: number;
  itemReverseZIndex?: boolean;
  layoutSizingHorizontal: 'FIXED' | 'HUG' | 'FILL';
  layoutSizingVertical: 'FIXED' | 'HUG' | 'FILL';
  layoutPositioning: 'AUTO' | 'ABSOLUTE';
  layoutGrow: number;
  layoutAlign: 'INHERIT' | 'STRETCH';
  minWidth: number | null;
  maxWidth: number | null;
  minHeight: number | null;
  maxHeight: number | null;
  getRangeAllFontNames?(start: number, end: number): FontName[];
  appendChild?(node: FakeNode): void;
  insertChild?(index: number, node: FakeNode): void;
  resize(width: number, height: number): void;
  remove(): void;
  getPluginData?(key: string): string;
  setPluginData?(key: string, value: string): void;
  getSharedPluginData?(namespace: string, key: string): string;
  setSharedPluginData?(namespace: string, key: string, value: string): void;
}

export interface FakePage {
  id: string;
  type: 'PAGE';
  name: string;
  children: FakeNode[];
  selection: FakeNode[];
  appendChild(node: FakeNode): void;
  insertChild(index: number, node: FakeNode): void;
  /** `PageNode.loadAsync` — a page other than the current one must be loaded first. */
  loadAsync(): Promise<void>;
  /** `PageNode.remove` — figma refuses on the current page and on the last one. */
  remove(): void;
  removed: boolean;
}

/**
 * The document root: figma's `figma.root`, whose children are the file's PAGES.
 *
 * Modelled because a page is CONTENT on this host — made, removed, renamed and
 * reordered like anything else — and a tool that carries pages has to be able to
 * read the list and change it. A fake with one implicit page could not tell a
 * reader that walks the file from one that quietly describes whichever page the
 * user is looking at.
 */
export interface FakeRoot {
  id: string;
  type: 'DOCUMENT';
  name: string;
  children: FakePage[];
  appendChild(page: FakePage): void;
  insertChild(index: number, page: FakePage): void;
}

/**
 * The plugin's iframe, from the outside.
 *
 * A plugin that shows UI is split across two threads by the platform, and the
 * split is load-bearing rather than incidental: the main thread can see the
 * document but cannot hold a socket, so everything it wants to SAY leaves
 * through here. A fake that stopped at the document would let a tool pass every
 * test while never posting a frame.
 */
export interface FakeUi {
  /** What the main thread posted down, oldest first. */
  readonly posted: readonly unknown[];
  /** Hand one message up, as the iframe's `parent.postMessage` does. */
  send(message: unknown): void;
}

export interface FakeFigma {
  figma: PluginAPI;
  page: FakePage;
  /** The document root, whose children are the file's pages, in order. */
  root: FakeRoot;
  /** Add a page the user is NOT looking at. */
  makePage(id: string, name: string): FakePage;
  /** Materialize a registered, un-parented node of `type` (for seeding selection). */
  makeNode(type: string): FakeNode;
  variableCollections: FakeVariableCollection[];
  variables: FakeVariable[];
  ui: FakeUi;
  /** Everything `figma.clientStorage` is holding, so a test can seed or read it. */
  clientStorage: Map<string, unknown>;
  /**
   * Announce a batch of document changes, exactly as figma does.
   *
   * Driven by the test rather than derived from the writes above, and
   * deliberately so: figma announces a plugin's OWN writes indistinguishably
   * from the user's hand, which is the whole reason echo suppression exists. A
   * fake that only announced what a person did would make the filter it is meant
   * to exercise unfalsifiable.
   */
  announce(changes: readonly DocumentChange[]): void;
  /**
   * How many times the plugin has called `figma.commitUndo()`.
   *
   * Modelled as a COUNT rather than as a no-op because it is the only
   * observable difference between a change a designer can undo and one they
   * cannot. Figma's own documentation — "By default, plugin actions are not
   * committed to undo history" — makes every plugin write invisible to undo
   * until this is called, so a fake that swallowed the call would let a plugin
   * that never commits pass every test and leave a real user unable to take
   * back what it did.
   */
  readonly undoCommits: { count: number };
}

export interface FakeVariableCollection {
  id: string;
  name: string;
  defaultModeId: string;
  modes: Array<{ modeId: string; name: string }>;
  removed: boolean;
  remove(): void;
}

export interface FakeVariable {
  id: string;
  name: string;
  resolvedType: 'FLOAT' | 'COLOR';
  collection: FakeVariableCollection;
  valuesByMode: Record<string, number | RGBA>;
  setValueForMode(modeId: string, value: number | RGBA): void;
  remove(): void;
}

// A `Map`: the `?? type` fallback at the read site never fires on a function,
// so `makeNode('constructor')` would name the node with the `Object`
// constructor. A fake that diverges from the host it models is a test proving
// the wrong thing.
const NAME_BY_TYPE: ReadonlyMap<string, string> = new Map(Object.entries({
  RECTANGLE: 'Rectangle',
  ELLIPSE: 'Ellipse',
  FRAME: 'Frame',
  TEXT: 'Text',
  LINE: 'Line',
}));

export function createFakeFigma(): FakeFigma {
  const byId = new Map<string, FakeNode>();
  const children: FakeNode[] = [];
  let idCounter = 0;
  const variableCollections: FakeVariableCollection[] = [];
  const variables: FakeVariable[] = [];

  const detach = (node: FakeNode): void => {
    const siblings = node.parent?.children;
    if (siblings) {
      const index = siblings.indexOf(node);
      if (index >= 0) siblings.splice(index, 1);
    }
    node.parent = null;
  };

  const place = (parent: FakeNode | FakePage, node: FakeNode, index?: number): void => {
    detach(node);
    const target = parent.children ?? [];
    target.splice(index === undefined ? target.length : Math.min(index, target.length), 0, node);
    node.parent = parent;
  };

  const make = (type: string, name: string, width: number, height: number): FakeNode => {
    const privatePluginData = new Map<string, string>();
    const sharedPluginData = new Map<string, string>();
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
      blendMode: FIGMA_BLEND_MODES.normal.figma,
      fills: [],
      strokes: [],
      strokeWeight: 1,
      strokeAlign: FIGMA_STROKE_ALIGNS.center.figma,
      strokeTopWeight: 1,
      strokeRightWeight: 1,
      strokeBottomWeight: 1,
      strokeLeftWeight: 1,
      cornerRadius: 0,
      topLeftRadius: 0,
      topRightRadius: 0,
      bottomRightRadius: 0,
      bottomLeftRadius: 0,
      effects: [],
      isMask: false,
      // figma's own default constraint on a fresh node, read from the shared
      // table rather than restated.
      constraints: {
        horizontal: FIGMA_CONSTRAINTS.min.figma,
        vertical: FIGMA_CONSTRAINTS.min.figma,
      },
      // Figma's own defaults, spelled by the shared vocabulary rather than
      // restated — a fake that restates a spelling teaches the next reader it is
      // theirs to restate.
      layoutSizingHorizontal: FIGMA_FLEX_SIZINGS.fixed.figma,
      layoutSizingVertical: FIGMA_FLEX_SIZINGS.fixed.figma,
      layoutPositioning: FIGMA_FLEX_POSITIONING.inFlow.figma,
      layoutGrow: 0,
      layoutAlign: 'INHERIT',
      minWidth: null,
      maxWidth: null,
      minHeight: null,
      maxHeight: null,
      ...(type === 'COMPONENT' || type === 'COMPONENT_SET'
        ? { componentPropertyDefinitions: {} }
        : {}),
      ...(type === 'COMPONENT'
        ? {
            variantProperties: null,
            createInstance: (): FakeNode => {
              const instance = make('INSTANCE', `${node.name} instance`, node.width, node.height);
              instance.mainComponent = node;
              return instance;
            },
          }
        : {}),
      ...(type === 'INSTANCE'
        ? {
            mainComponent: null,
            getMainComponentAsync: async (): Promise<FakeNode | null> => node.mainComponent ?? null,
            detachInstance: (): FakeNode => {
              // figma throws on any access to a node that is gone, and this is
              // the access that matters: detaching twice is what a caller that
              // retries a frame does by accident, and a fake that shrugged would
              // let it through.
              if (node.removed) throw new Error(`The node with id "${node.id}" does not exist`);
              const parent = node.parent;
              const at = parent?.children?.indexOf(node) ?? -1;
              const frame = make('FRAME', node.name, node.width, node.height);
              frame.x = node.x;
              frame.y = node.y;
              if (parent !== null && parent !== undefined) place(parent, frame, at < 0 ? undefined : at);
              node.remove();
              return frame;
            },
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
      ...(type === 'FRAME' ? {
        clipsContent: false,
        layoutGrids: [] as LayoutGrid[],
        primaryAxisAlignItems: FIGMA_FLEX_PRIMARY_ALIGNS.min.figma,
        counterAxisAlignItems: FIGMA_FLEX_CROSS_ALIGNS.min.figma,
        paddingTop: 0,
        paddingRight: 0,
        paddingBottom: 0,
        paddingLeft: 0,
        itemSpacing: 0,
        itemReverseZIndex: false,
      } : {}),
      ...(type === 'FRAME' || type === 'GROUP' || type === 'COMPONENT' || type === 'COMPONENT_SET' || type === 'INSTANCE'
        ? { children: [] }
        : {}),
      ...(type === 'TEXT'
        ? {
            characters: '',
            fontName: { family: 'Inter', style: 'Regular' },
            getRangeAllFontNames: () => [{ family: 'Inter', style: 'Regular' }],
          }
        : {}),
      removed: false,
      parent: null,
      ...(type === 'FRAME' || type === 'GROUP' || type === 'COMPONENT' || type === 'COMPONENT_SET' || type === 'INSTANCE'
        ? {
            appendChild: (child: FakeNode) => place(node, child),
            insertChild: (index: number, child: FakeNode) => place(node, child, index),
          }
        : {}),
      resize: (w, h) => {
        node.width = w;
        node.height = h;
      },
      remove: () => {
        node.removed = true;
        detach(node);
        byId.delete(node.id);
      },
      getPluginData: (key) => privatePluginData.get(key) ?? '',
      setPluginData: (key, value) => {
        if (value === '') privatePluginData.delete(key);
        else privatePluginData.set(key, value);
      },
      getSharedPluginData: (namespace, key) => sharedPluginData.get(`${namespace}\0${key}`) ?? '',
      setSharedPluginData: (namespace, key, value) => {
        const composite = `${namespace}\0${key}`;
    if (value === '') sharedPluginData.delete(composite);
        else sharedPluginData.set(composite, value);
      },
    };
    if (type === 'FRAME') {
      let layoutMode: 'NONE' | 'HORIZONTAL' | 'VERTICAL' = FIGMA_FLEX_MODES.none.figma;
      Object.defineProperty(node, 'layoutMode', {
        enumerable: true,
        configurable: true,
        get: () => layoutMode,
        set: (next: 'NONE' | 'HORIZONTAL' | 'VERTICAL') => {
          const none = FIGMA_FLEX_MODES.none.figma;
          const enablesLayout = layoutMode === none && next !== none;
          layoutMode = next;
          // Real Figma may reflow descendants as soon as auto layout is enabled.
          // Model one indirect mutation so rollback tests cannot accidentally pass
          // with a checkpoint that captures only the operation target.
          if (enablesLayout) for (const child of node.children ?? []) child.resize(child.width + 7, child.height);
        },
      });
    }
    byId.set(node.id, node);
    return node;
  };

  /**
   * The file's pages, in the order a designer sees them.
   *
   * `figma.root.children` IS that order on the real host, so nothing here sorts
   * or derives it — the array is the answer.
   */
  const pages: FakePage[] = [];
  /** Which page is current. A field, because `setCurrentPageAsync` moves it. */
  let current: FakePage;

  const placePage = (page: FakePage, index?: number): void => {
    const at = pages.indexOf(page);
    if (at >= 0) pages.splice(at, 1);
    pages.splice(index === undefined ? pages.length : Math.min(Math.max(index, 0), pages.length), 0, page);
  };

  const buildPage = (id: string, name: string): FakePage => {
    const pageChildren: FakeNode[] = [];
    const built: FakePage = {
      id,
      type: 'PAGE',
      name,
      children: pageChildren,
      selection: [],
      removed: false,
      appendChild: (node) => place(built, node),
      insertChild: (index, node) => place(built, node, index),
      loadAsync: async () => {},
      remove: () => {
        // Both refusals are figma's, not ours, and both are load-bearing: a
        // client that removed the current page — or the last one — would pass
        // here and throw in a real file.
        if (built === current) throw new Error('Cannot remove the current page');
        if (pages.length <= 1) throw new Error('Cannot remove the last page in a document');
        const at = pages.indexOf(built);
        if (at >= 0) pages.splice(at, 1);
        built.removed = true;
        byId.delete(id);
      },
    };
    byId.set(id, built as unknown as FakeNode);
    placePage(built);
    return built;
  };

  const page = buildPage('page', 'Page 1');
  // The first page starts as `children`, which the rest of this fake already
  // holds a reference to, so its identity is preserved rather than replaced.
  page.children.push(...children);
  Object.assign(page, { children });
  current = page;

  /**
   * A page the user is NOT looking at.
   *
   * A tool that watches one page while the user works on another has to keep
   * reading the page it paired with; a fake with one page could not tell a
   * correct read from one that quietly followed the user. A tool that carries
   * the whole FILE needs the list this joins.
   */
  const makePage = (id: string, name: string): FakePage => buildPage(id, name);

  const root: FakeRoot = {
    id: 'document',
    type: 'DOCUMENT',
    name: 'Fake file',
    children: pages,
    appendChild: (added) => placePage(added),
    insertChild: (index, added) => placePage(added, index),
  };

  /** The main thread's half of the iframe split — see {@link FakeUi}. */
  const posted: unknown[] = [];
  const clientStorage = new Map<string, unknown>();
  const documentChangeListeners: ((event: DocumentChangeEvent) => void)[] = [];
  const ui = {
    postMessage: (message: unknown) => {
      posted.push(message);
    },
    /**
     * Assigned BY the plugin, read by the fake. A plain field rather than a
     * subscription list because that is what the platform offers: one handler,
     * replaced by whoever assigns last.
     */
    onmessage: undefined as ((message: unknown) => void) | undefined,
  };

  const undoCommits = { count: 0 };

  const figma = {
    pluginId: 'plugin.test',
    ui,
    commitUndo: () => {
      undoCommits.count += 1;
    },
    // Recorded as a no-op: what matters to a caller is that showing UI does not
    // throw, because everything the plugin says afterwards leaves through `ui`.
    showUI: () => undefined,
    clientStorage: {
      getAsync: async (key: string) => clientStorage.get(key),
      setAsync: async (key: string, value: unknown) => {
        clientStorage.set(key, value);
      },
      deleteAsync: async (key: string) => {
        clientStorage.delete(key);
      },
    },
    /**
     * `documentchange` is unavailable under dynamic-page access until this has
     * resolved, so a reader that forgot it would hear nothing in a real file.
     */
    loadAllPagesAsync: async () => {},
    on: (event: string, handler: (payload: never) => void) => {
      // An event this fake does not model is a REFUSAL, not a shrug. A silent
      // no-op here would let a plugin subscribe to `selectionchange`, receive
      // nothing for ever, and pass — which is the exact shape of hole this file
      // exists to close.
      if (event !== 'documentchange') {
        throw new Error(`the figma fake does not model the "${event}" event yet`);
      }
      documentChangeListeners.push(handler as unknown as (event: DocumentChangeEvent) => void);
    },
    createRectangle: () => make('RECTANGLE', 'Rectangle', 100, 100),
    createEllipse: () => make('ELLIPSE', 'Ellipse', 100, 100),
    createFrame: () => make('FRAME', 'Frame', 100, 100),
    createText: () => make('TEXT', 'Text', 100, 20),
    createLine: () => make('LINE', 'Line', 100, 0),
    createComponent: () => make('COMPONENT', 'Component', 100, 100),
    /**
     * figma's own `combineAsVariants`: the set is made FROM the components, it
     * lands where they were, and each variant's coordinates are DERIVED from
     * its name — which is where figma keeps them.
     */
    combineAsVariants: (nodes: FakeNode[], parent: FakeNode | FakePage, index?: number) => {
      const set = make('COMPONENT_SET', 'Component Set', 100, 100);
      place(parent, set, index);
      for (const node of nodes) {
        place(set, node);
        // The axis names come out of the node's NAME, so they are whatever a
        // test typed — `__proto__=Large` included. Built in one call so such a
        // name stays an axis rather than becoming this object's prototype.
        const coordinates: [string, string][] = [];
        for (const segment of node.name.split(',')) {
          const at = segment.indexOf('=');
          if (at > 0) coordinates.push([segment.slice(0, at).trim(), segment.slice(at + 1).trim()]);
        }
        node.variantProperties = coordinates.length === 0 ? null : Object.fromEntries(coordinates);
      }
      return set;
    },
    group: (nodes: FakeNode[], parent: FakeNode | FakePage, index?: number) => {
      const group = make('GROUP', 'Group', 100, 100);
      place(parent, group, index);
      for (const node of nodes) place(group, node);
      return group;
    },
    ungroup: (group: FakeNode) => {
      const parent = group.parent ?? page;
      const index = parent.children?.indexOf(group) ?? 0;
      const grouped = [...(group.children ?? [])];
      detach(group);
      byId.delete(group.id);
      grouped.forEach((node, offset) => place(parent, node, index + offset));
    },
    mixed: Symbol('mixed'),
    loadFontAsync: async () => {},
    root,
    // A getter, because `setCurrentPageAsync` moves it and a plugin reads it
    // after: a snapshot taken once would make a page switch invisible.
    get currentPage(): FakePage {
      return current;
    },
    setCurrentPageAsync: async (next: FakePage) => {
      current = next;
    },
    /** figma's own: a fresh page, appended to the document. */
    createPage: () => buildPage(`page-${++idCounter}`, 'Page'),
    getNodeByIdAsync: async (id: string) => byId.get(id) ?? null,
    variables: {
      createVariableCollection: (name: string) => {
        const id = `collection-${++idCounter}`;
        const collection: FakeVariableCollection = {
          id,
          name,
          defaultModeId: `${id}:mode-1`,
          modes: [{ modeId: `${id}:mode-1`, name: 'Mode 1' }],
          removed: false,
          remove: () => {
            collection.removed = true;
            const index = variableCollections.indexOf(collection);
            if (index >= 0) variableCollections.splice(index, 1);
            for (const variable of [...variables]) if (variable.collection === collection) variable.remove();
          },
        };
        variableCollections.push(collection);
        return collection;
      },
      createVariable: (name: string, collection: FakeVariableCollection, resolvedType: 'FLOAT' | 'COLOR') => {
        const variable: FakeVariable = {
          id: `variable-${++idCounter}`,
          name,
          resolvedType,
          collection,
          valuesByMode: {},
          setValueForMode: (modeId, value) => { variable.valuesByMode[modeId] = value; },
          remove: () => {
            const index = variables.indexOf(variable);
            if (index >= 0) variables.splice(index, 1);
          },
        };
        variables.push(variable);
        return variable;
      },
    },
  };

  return {
    figma: figma as unknown as PluginAPI,
    page,
    root,
    makePage,
    makeNode: (type) => make(type, NAME_BY_TYPE.get(type) ?? type, 100, 100),
    variableCollections,
    variables,
    ui: {
      posted,
      send: (message) => ui.onmessage?.(message),
    },
    clientStorage,
    undoCommits,
    announce: (changes) => {
      const event = { documentChanges: changes } as DocumentChangeEvent;
      for (const listener of [...documentChangeListeners]) listener(event);
    },
  };
}
